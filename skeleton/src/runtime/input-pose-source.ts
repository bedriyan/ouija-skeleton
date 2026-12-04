/**
 * InputPoseSource: a PoseSource driven by mouse or arrow keys, so the game
 * can be played without a camera. It only produces derived head angles (in
 * degrees), exactly like the camera adapter, so the engine's safety logic
 * (jerk pause, edge warning, clamping) applies unchanged.
 *
 * The virtual head moves toward its target at a limited speed, so a fast
 * mouse flick can never look like a jerky head movement.
 *
 * Controls: move the mouse over the scene, or use the arrow keys (turn / nod)
 * and Q / E (tilt). Clicking an answer calls `aimAt` to glide there. The
 * pointer maps to the `region` (the scene), and moves over UI the player is
 * reaching for (the answer sheet, the buttons) are ignored, so going to click
 * an answer never steers the head toward another one.
 */

import type { HeadAngles } from "../angles.js";
import type { MonotonicClock } from "../pose/clock.js";
import { systemClock } from "../pose/clock.js";
import type { PoseSource } from "../pose/pose-source.js";
import type { PoseSample } from "../pose/types.js";

/** Pointer at the screen edge maps to this much head angle. */
export const INPUT_FULL_SCALE: HeadAngles = { yaw: 40, pitch: 30, roll: 25 };
/** Virtual head top speed in degrees per second (well under the jerk ceiling). */
export const INPUT_MAX_SPEED = 45;
/** Keyboard target speed in degrees per second. */
const KEY_SPEED = 40;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Move `current` toward `target` by at most `maxStep` (pure). */
export function stepToward(current: number, target: number, maxStep: number): number {
  const d = target - current;
  if (Math.abs(d) <= maxStep) return target;
  return current + Math.sign(d) * maxStep;
}

/** Map a pointer position (0..1 in each axis, y down) to head angles. */
export function pointerToAngles(nx: number, ny: number, full: HeadAngles = INPUT_FULL_SCALE): HeadAngles {
  return {
    yaw: clamp((nx - 0.5) * 2, -1, 1) * full.yaw,
    pitch: -clamp((ny - 0.5) * 2, -1, 1) * full.pitch,
    roll: 0,
  };
}

export interface InputPoseOptions {
  /** Rectangle the pointer maps onto (centre = neutral); the window when absent. */
  readonly region?: () => { left: number; top: number; width: number; height: number } | null;
  /** Pointer moves to ignore, e.g. over the answer sheet and buttons. */
  readonly ignore?: (e: MouseEvent) => boolean;
}

export class InputPoseSource implements PoseSource {
  private current: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  private target: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  private sample: PoseSample | null = null;
  private readonly listeners = new Set<(s: PoseSample) => void>();
  private readonly keys = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastT = 0;
  private cleanup: Array<() => void> = [];
  private locked = false;

  constructor(
    private readonly clock: MonotonicClock = systemClock,
    private readonly opts: InputPoseOptions = {},
  ) {}

  async start(): Promise<void> {
    if (this.timer !== null) return;
    this.lastT = this.clock.now();
    const onMove = (e: MouseEvent): void => {
      if (this.locked || this.opts.ignore?.(e)) return;
      this.keys.clear();
      const r = this.opts.region?.() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
      this.target = pointerToAngles((e.clientX - r.left) / Math.max(1, r.width), (e.clientY - r.top) / Math.max(1, r.height));
    };
    const onDown = (e: KeyboardEvent): void => {
      if (this.locked) return;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "q", "Q", "e", "E"].includes(e.key)) {
        this.keys.add(e.key.toLowerCase());
        e.preventDefault();
      }
    };
    const onUp = (e: KeyboardEvent): void => {
      this.keys.delete(e.key.toLowerCase());
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    this.cleanup = [
      () => window.removeEventListener("mousemove", onMove),
      () => window.removeEventListener("keydown", onDown),
      () => window.removeEventListener("keyup", onUp),
    ];
    this.timer = setInterval(() => this.step(), 16);
    this.step();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const c of this.cleanup) c();
    this.cleanup = [];
  }

  latest(): PoseSample | null {
    return this.sample;
  }

  onSample(cb: (s: PoseSample) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Glide the virtual head to these angles (used when an answer is clicked). Ignored while guided. */
  aimAt(angles: HeadAngles): void {
    if (this.locked) return;
    this.keys.clear();
    this.target = { ...angles };
  }

  /**
   * Take over the virtual head (the warm-up shows each movement by itself):
   * glide to `angles` and ignore the mouse and keys. `null` hands control back,
   * leaving the head where it is until the player moves.
   */
  guide(angles: HeadAngles | null): void {
    if (angles === null) {
      this.locked = false;
      return;
    }
    this.locked = true;
    this.keys.clear();
    this.target = { ...angles };
  }

  /** Advance the virtual head by the elapsed time and publish a sample. Public for tests. */
  step(now = this.clock.now()): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.lastT) / 1000));
    this.lastT = now;

    if (this.keys.size > 0) {
      const t = { ...this.target };
      const k = KEY_SPEED * Math.max(dt, 0.001);
      if (this.keys.has("arrowleft")) t.yaw -= k;
      if (this.keys.has("arrowright")) t.yaw += k;
      if (this.keys.has("arrowup")) t.pitch += k;
      if (this.keys.has("arrowdown")) t.pitch -= k;
      if (this.keys.has("q")) t.roll -= k;
      if (this.keys.has("e")) t.roll += k;
      this.target = {
        yaw: clamp(t.yaw, -INPUT_FULL_SCALE.yaw, INPUT_FULL_SCALE.yaw),
        pitch: clamp(t.pitch, -INPUT_FULL_SCALE.pitch, INPUT_FULL_SCALE.pitch),
        roll: clamp(t.roll, -INPUT_FULL_SCALE.roll, INPUT_FULL_SCALE.roll),
      };
    }

    const maxStep = INPUT_MAX_SPEED * dt;
    this.current = {
      yaw: stepToward(this.current.yaw, this.target.yaw, maxStep),
      pitch: stepToward(this.current.pitch, this.target.pitch, maxStep),
      roll: stepToward(this.current.roll, this.target.roll, maxStep),
    };
    const s: PoseSample = { t: now, angles: this.current, faceSpread: 0.1, reliable: true };
    this.sample = s;
    for (const l of [...this.listeners]) l(s);
  }
}
