/**
 * Rest-pose centring. A camera estimate of a relaxed, straight-ahead head is
 * often a few degrees off zero (face shape, camera height). The engine treats
 * 0 degrees as neutral: the player rests there, and a safety pause resumes
 * only near it. So at the start of the warm-up the runtime measures the
 * player's rest pose and subtracts it.
 *
 * Safety:
 * - The offset is limited to MAX_OFFSET_DEG per axis. A larger reading means
 *   the player is not facing the screen; the runtime asks them to, instead
 *   of accepting it.
 * - The offset is blended in at no more than BLEND_DEG_PER_SEC, well below
 *   the engine's jerk ceiling, so the correction can never look like a jerk.
 * - Samples pass through otherwise untouched (same time, same reliability).
 */

import type { HeadAngles } from "../angles.js";
import type { MonotonicClock } from "../pose/clock.js";
import type { PoseSource } from "../pose/pose-source.js";
import type { PoseSample } from "../pose/types.js";

export const MAX_OFFSET_DEG = 12;
export const BLEND_DEG_PER_SEC = 10;
/** Head must stay within this spread (degrees per axis) while the rest pose is measured. */
export const STILL_SPREAD_DEG = 6;

const ZERO: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };

/** Average of the samples, or null if they are too few, too spread out, or too far off-centre. */
export function restPose(samples: ReadonlyArray<HeadAngles>, minSamples = 10): HeadAngles | null {
  if (samples.length < minSamples) return null;
  const out = { yaw: 0, pitch: 0, roll: 0 };
  for (const axis of ["yaw", "pitch", "roll"] as const) {
    const vs = samples.map((s) => s[axis]);
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    if (hi - lo > STILL_SPREAD_DEG) return null;
    const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
    if (Math.abs(mean) > MAX_OFFSET_DEG) return null;
    out[axis] = mean;
  }
  return out;
}

export class CenteredPoseSource implements PoseSource {
  private target: HeadAngles = ZERO;
  private current: HeadAngles = ZERO;
  private lastT: number | null = null;
  private lastOut: PoseSample | null = null;
  private lastIn: PoseSample | null = null;

  constructor(
    private readonly inner: PoseSource,
    private readonly clock: MonotonicClock,
  ) {}

  start(): Promise<void> {
    return this.inner.start();
  }

  stop(): void {
    this.inner.stop();
  }

  /** The raw (uncentred) latest sample, for measuring the rest pose. */
  rawLatest(): PoseSample | null {
    return this.inner.latest();
  }

  /** Start blending towards a new rest-pose offset. Limited to MAX_OFFSET_DEG per axis. */
  setOffset(offset: HeadAngles): void {
    const lim = (v: number): number => Math.max(-MAX_OFFSET_DEG, Math.min(MAX_OFFSET_DEG, v));
    this.target = { yaw: lim(offset.yaw), pitch: lim(offset.pitch), roll: lim(offset.roll) };
  }

  get offset(): HeadAngles {
    return this.current;
  }

  latest(): PoseSample | null {
    const s = this.inner.latest();
    if (s === null) return null;
    if (s === this.lastIn && this.lastOut) return this.lastOut;
    this.advance(this.clock.now());
    this.lastIn = s;
    this.lastOut = this.apply(s);
    return this.lastOut;
  }

  onSample(cb: (s: PoseSample) => void): () => void {
    return this.inner.onSample((s) => cb(this.apply(s)));
  }

  private advance(now: number): void {
    const dt = this.lastT === null ? 0 : Math.max(0, (now - this.lastT) / 1000);
    this.lastT = now;
    const step = BLEND_DEG_PER_SEC * dt;
    const move = (c: number, t: number): number => (Math.abs(t - c) <= step ? t : c + Math.sign(t - c) * step);
    this.current = {
      yaw: move(this.current.yaw, this.target.yaw),
      pitch: move(this.current.pitch, this.target.pitch),
      roll: move(this.current.roll, this.target.roll),
    };
  }

  private apply(s: PoseSample): PoseSample {
    const o = this.current;
    return {
      ...s,
      angles: { yaw: s.angles.yaw - o.yaw, pitch: s.angles.pitch - o.pitch, roll: s.angles.roll - o.roll },
    };
  }
}
