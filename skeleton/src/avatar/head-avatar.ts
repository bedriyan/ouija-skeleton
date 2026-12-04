/**
 * HeadAvatar: a small bust of glowing dots that turns, nods and tilts with
 * the player's head. It draws on a plain 2D canvas and needs no 3D library.
 *
 * It shows a silhouette, never the player's face or camera image. It takes
 * only head angles in degrees (the values the head-motion module produces)
 * and eases toward them. It never decides anything about safety: the
 * optional range arcs and the warm-up near the edge only display the range
 * it is given. Missing data is shown as "no data" (a dim, still bust), not
 * guessed.
 *
 *   const avatar = new HeadAvatar(container, { size: 190, range });
 *   avatar.start();
 *   pose.onSample((s) => (s.reliable ? avatar.setPose(s.angles) : avatar.setTracking(false)));
 *
 * Cost: about 400 sprite blits per frame, no allocation per frame, and no
 * drawing at all while the bust is at rest.
 */

import type { HeadAngles, SafeRange } from "../angles.js";
import { BUST } from "./bust-model.js";
import { arcAngle, easeAngles, easeToward, maxAngleGap, poseWarmth, sanitizeAngle } from "./easing.js";
import { dotStyle, projectBust, STRIDE } from "./projection.js";

export interface HeadAvatarOptions {
  /** Canvas side in CSS pixels. Default 190; sensible between 160 and 220. */
  size?: number;
  /** When given, draws the faint range arcs and warms the dots near an edge. */
  range?: SafeRange | null;
  /** "auto" follows the system setting. Reduced motion removes the easing lag. */
  reducedMotion?: boolean | "auto";
}

type RGB = readonly [number, number, number];
/** Warm candle amber, and the slightly deeper, redder amber used near the edge. */
const AMBER: RGB = [255, 172, 72];
const WARM: RGB = [255, 128, 62];

const FOLLOW_HALF_LIFE = 0.09;
const REDUCED_FOLLOW_HALF_LIFE = 0.03;
const WARMTH_HALF_LIFE = 0.4;
const REDUCED_WARMTH_HALF_LIFE = 0.15;
const DIM_HALF_LIFE = 0.3;
const DIMMED_LEVEL = 0.35;
const WARMTH_STEPS = 12;
const SPRITE_PX = 48;
/** Below this the bust counts as at rest and nothing is redrawn. */
const REST_DEG = 0.02;
const REST_LEVEL = 0.004;

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function makeSprite(color: RGB): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = SPRITE_PX;
  const g = c.getContext("2d");
  if (g) {
    const [r, gg, b] = color.map(Math.round) as [number, number, number];
    const half = SPRITE_PX / 2;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, `rgba(${r},${gg},${b},1)`);
    grad.addColorStop(0.22, `rgba(${r},${gg},${b},0.85)`);
    grad.addColorStop(0.45, `rgba(${r},${gg},${b},0.22)`);
    grad.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, SPRITE_PX, SPRITE_PX);
  }
  return c;
}

export class HeadAvatar {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly projected = new Float32Array(BUST.count * STRIDE);
  private readonly sprites: Array<HTMLCanvasElement | undefined> = new Array(WARMTH_STEPS + 1).fill(undefined);
  private size: number;
  private range: SafeRange | null;
  private reducedOption: boolean | "auto";
  private motionQuery: MediaQueryList | null = null;
  private reduced = false;

  private current: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  private target: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  private warmth = 0;
  private level = 1;
  private tracking = true;
  private dirty = true;
  private raf = 0;
  private lastMs = 0;

  constructor(parent: HTMLElement, options: HeadAvatarOptions = {}) {
    this.size = clampSize(options.size ?? 190);
    this.range = options.range ?? null;
    this.reducedOption = options.reducedMotion ?? "auto";
    this.canvas = document.createElement("canvas");
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", "Head position guide: a dotted head that turns as your head turns");
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("HeadAvatar needs a 2D canvas");
    this.ctx = ctx;
    this.applySize();
    this.bindReducedMotion();
    parent.appendChild(this.canvas);
  }

  /** The head angles to follow, in degrees. Non-finite values are ignored. */
  setPose(angles: HeadAngles): void {
    this.target = {
      yaw: sanitizeAngle(angles.yaw, this.target.yaw),
      pitch: sanitizeAngle(angles.pitch, this.target.pitch),
      roll: sanitizeAngle(angles.roll, this.target.roll),
    };
    this.tracking = true;
  }

  /** False while there is no reliable pose: the bust holds still and dims instead of guessing. */
  setTracking(on: boolean): void {
    this.tracking = on;
  }

  /** The comfortable range to show as faint arcs and to warm up against; null hides both. */
  setRange(range: SafeRange | null): void {
    this.range = range;
    this.dirty = true;
  }

  setSize(px: number): void {
    this.size = clampSize(px);
    this.applySize();
  }

  setReducedMotion(value: boolean | "auto"): void {
    this.reducedOption = value;
    this.bindReducedMotion();
  }

  /** Start the animation loop. Idle frames cost almost nothing. */
  start(): void {
    if (this.raf) return;
    this.lastMs = 0;
    const tick = (now: number): void => {
      this.step(this.lastMs === 0 ? 0 : (now - this.lastMs) / 1000);
      this.lastMs = now;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  dispose(): void {
    this.stop();
    this.motionQuery?.removeEventListener("change", this.onMotionChange);
    this.canvas.remove();
  }

  /** Advance by `dtSec` seconds and draw if anything changed. Called by the loop; callable directly. */
  step(dtSec: number): void {
    const follow = this.reduced ? REDUCED_FOLLOW_HALF_LIFE : FOLLOW_HALF_LIFE;
    const warmHalf = this.reduced ? REDUCED_WARMTH_HALF_LIFE : WARMTH_HALF_LIFE;
    const before = this.current;
    this.current = easeAngles(this.current, this.target, dtSec, follow);
    if (maxAngleGap(this.current, this.target) < REST_DEG) this.current = this.target;

    const wantWarm = this.range && this.tracking ? poseWarmth(this.current, this.range) : 0;
    const warmBefore = this.warmth;
    this.warmth = easeToward(this.warmth, wantWarm, dtSec, warmHalf);
    if (Math.abs(this.warmth - wantWarm) < REST_LEVEL) this.warmth = wantWarm;

    const wantLevel = this.tracking ? 1 : DIMMED_LEVEL;
    const levelBefore = this.level;
    this.level = easeToward(this.level, wantLevel, dtSec, DIM_HALF_LIFE);
    if (Math.abs(this.level - wantLevel) < REST_LEVEL) this.level = wantLevel;

    const moved = maxAngleGap(before, this.current) > 0 || this.warmth !== warmBefore || this.level !== levelBefore;
    if (moved || this.dirty) {
      this.dirty = false;
      this.draw();
    }
  }

  private draw(): void {
    const { ctx, size } = this;
    ctx.clearRect(0, 0, size, size);
    const warmStep = Math.round(this.warmth * WARMTH_STEPS);
    const sprite = this.sprite(warmStep);
    if (this.range) this.drawArcs(this.range);

    projectBust(BUST, this.current, { size }, this.projected);
    ctx.globalCompositeOperation = "lighter";
    const p = this.projected;
    for (let i = 0, o = 0; i < BUST.count; i++, o += STRIDE) {
      const style = dotStyle(p[o + 2]!, p[o + 3]!, size);
      ctx.globalAlpha = style.alpha * this.level;
      const d = style.radius * 4;
      ctx.drawImage(sprite, p[o]! - d / 2, p[o + 1]! - d / 2, d, d);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }

  private drawArcs(range: SafeRange): void {
    const { ctx, size } = this;
    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.465;
    const [r, g, b] = mix(AMBER, WARM, this.warmth).map(Math.round) as [number, number, number];
    const arcs = [
      { axis: "roll", lo: range.minRoll, hi: range.maxRoll, now: this.current.roll },
      { axis: "yaw", lo: range.minYaw, hi: range.maxYaw, now: this.current.yaw },
      { axis: "pitch", lo: range.minPitch, hi: range.maxPitch, now: this.current.pitch },
    ] as const;
    ctx.lineCap = "round";
    ctx.lineWidth = Math.max(1, size / 130);
    for (const arc of arcs) {
      const a0 = arcAngle(arc.axis, arc.lo);
      const a1 = arcAngle(arc.axis, arc.hi);
      ctx.strokeStyle = `rgba(${r},${g},${b},${0.16 * this.level})`;
      ctx.beginPath();
      // Yaw and pitch run against the canvas direction, so draw from the smaller angle.
      ctx.arc(cx, cy, radius, Math.min(a0, a1), Math.max(a0, a1));
      ctx.stroke();
      const m = arcAngle(arc.axis, Math.min(arc.hi, Math.max(arc.lo, arc.now)));
      ctx.fillStyle = `rgba(${r},${g},${b},${0.55 * this.level})`;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(m) * radius, cy + Math.sin(m) * radius, Math.max(1.5, size / 95), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private sprite(step: number): HTMLCanvasElement {
    const s = Math.min(WARMTH_STEPS, Math.max(0, step));
    let sprite = this.sprites[s];
    if (!sprite) {
      sprite = makeSprite(mix(AMBER, WARM, s / WARMTH_STEPS));
      this.sprites[s] = sprite;
    }
    return sprite;
  }

  private applySize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.size * dpr);
    this.canvas.height = Math.round(this.size * dpr);
    this.canvas.style.width = `${this.size}px`;
    this.canvas.style.height = `${this.size}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
  }

  private readonly onMotionChange = (): void => {
    this.reduced = this.motionQuery?.matches ?? false;
  };

  private bindReducedMotion(): void {
    this.motionQuery?.removeEventListener("change", this.onMotionChange);
    this.motionQuery = null;
    if (typeof this.reducedOption === "boolean") {
      this.reduced = this.reducedOption;
      return;
    }
    this.motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    this.reduced = this.motionQuery?.matches ?? false;
    this.motionQuery?.addEventListener("change", this.onMotionChange);
  }
}

function clampSize(px: number): number {
  return Number.isFinite(px) ? Math.min(400, Math.max(80, Math.round(px))) : 190;
}
