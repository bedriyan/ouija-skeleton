/**
 * How the runtime tunes the head-motion engine's speed safety, and the gentle
 * "slower" hint that sits below it (pure).
 *
 * Two tiers, both in degrees per second:
 *
 * 1. Hint (no stop). The head's speed is measured over a short window
 *    (HINT_WINDOW_MS), which ignores single-frame camera noise. Above
 *    HINT_DEG_PER_SEC the player sees a small "A little slower" hint and,
 *    at most every HINT_VOICE_EVERY_MS, hears the slow-down line. Play goes on.
 *
 * 2. Pause (the engine's safety rule). Only a genuinely sudden jerk pauses:
 *    the engine's instantaneous ceiling is raised to PAUSE_DEG_PER_SEC, and its
 *    acceleration check is set high enough that the velocity ceiling decides.
 *    Ordinary and slightly quick movement (up to about 120 degrees per second
 *    at its peak), with realistic camera noise and uneven frame timing, never
 *    reaches it; a snap (30 degrees in one frame, or 25 degrees in 60 ms)
 *    always does. In simulation every ceiling from 170 to 210 met both; 190 is
 *    the middle of that band (motion-tuning.test.ts). Resume rules are unchanged:
 *    back near the middle and moving gently for a second.
 *
 * The engine's defaults (120 deg/s, 5000 deg/s²) paused on brisk but normal
 * movement once real camera timing was involved: frames are processed on a
 * 16.7 ms animation grid while the camera delivers about 30 per second, so a
 * degree or two of landmark noise over 16 ms already reads as 60 to 120 deg/s.
 */

import type { HeadAngles } from "../angles.js";
import type { HeadMotionConfig } from "../pose/types.js";

export const PAUSE_DEG_PER_SEC = 190;
export const PAUSE_JERK_DEG_PER_SEC2 = 40_000;
export const HINT_DEG_PER_SEC = 75;
export const HINT_WINDOW_MS = 250;
export const HINT_SHOW_MS = 2500;
export const HINT_VOICE_EVERY_MS = 15_000;

/** Engine config overrides the runtime passes to HeadMotionEngine. */
export const ENGINE_MOTION: Pick<HeadMotionConfig, "jerk"> = {
  jerk: { velocityDegPerSec: PAUSE_DEG_PER_SEC, jerkDegPerSec2: PAUSE_JERK_DEG_PER_SEC2, neutralDeg: 5, resumeMs: 1000 },
};

/**
 * Head speed over a trailing window: the largest per-axis change between the
 * oldest and newest sample in the window, divided by their time apart.
 * Single noisy frames barely move it; a sustained quick movement does.
 */
export class SpeedMonitor {
  private readonly buf: Array<{ t: number; a: HeadAngles }> = [];

  constructor(private readonly windowMs = HINT_WINDOW_MS) {}

  /** Add a sample (degrees, clamped to the safe range) and return the windowed speed in deg/s. */
  push(t: number, a: HeadAngles): number {
    const last = this.buf[this.buf.length - 1];
    if (last && t <= last.t) return this.speed();
    this.buf.push({ t, a });
    while (this.buf.length > 2 && this.buf[1]!.t <= t - this.windowMs) this.buf.shift();
    return this.speed();
  }

  /** Forget the history (after a pause or a gap in the data). */
  reset(): void {
    this.buf.length = 0;
  }

  speed(): number {
    const first = this.buf[0];
    const last = this.buf[this.buf.length - 1];
    if (!first || !last || last.t - first.t < this.windowMs / 2) return 0;
    const dt = (last.t - first.t) / 1000;
    const d = Math.max(Math.abs(last.a.yaw - first.a.yaw), Math.abs(last.a.pitch - first.a.pitch), Math.abs(last.a.roll - first.a.roll));
    return d / dt;
  }
}
