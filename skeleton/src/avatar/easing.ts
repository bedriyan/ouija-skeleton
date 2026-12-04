/**
 * Pure smoothing helpers for the head avatar. Angles are degrees; sign
 * conventions are the ones in ../angles.ts.
 */

import type { HeadAngles, SafeRange } from "../angles.js";

/** Largest time step the avatar integrates in one frame (seconds). A stalled tab never makes it jump. */
export const MAX_STEP_SEC = 0.1;

/**
 * Frame-rate independent exponential easing. After `halfLifeSec` the
 * remaining distance to `target` is halved, whatever the frame rate. It
 * never overshoots. Non-finite input leaves `current` unchanged.
 */
export function easeToward(current: number, target: number, dtSec: number, halfLifeSec: number): number {
  if (!Number.isFinite(current)) return Number.isFinite(target) ? target : 0;
  if (!Number.isFinite(target) || !Number.isFinite(dtSec) || dtSec <= 0) return current;
  if (!(halfLifeSec > 0)) return target;
  const dt = Math.min(dtSec, MAX_STEP_SEC);
  const keep = Math.pow(0.5, dt / halfLifeSec);
  return target + (current - target) * keep;
}

export function easeAngles(current: HeadAngles, target: HeadAngles, dtSec: number, halfLifeSec: number): HeadAngles {
  return {
    yaw: easeToward(current.yaw, target.yaw, dtSec, halfLifeSec),
    pitch: easeToward(current.pitch, target.pitch, dtSec, halfLifeSec),
    roll: easeToward(current.roll, target.roll, dtSec, halfLifeSec),
  };
}

/** Largest per-axis distance between two poses, in degrees. */
export function maxAngleGap(a: HeadAngles, b: HeadAngles): number {
  return Math.max(Math.abs(a.yaw - b.yaw), Math.abs(a.pitch - b.pitch), Math.abs(a.roll - b.roll));
}

/** Clamp to the ±90 degrees the angle convention allows; non-finite values become `fallback`. */
export function sanitizeAngle(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(90, Math.max(-90, value));
}

/** Fraction of the range (0..1) at which the avatar starts to warm up. Well before the limit. */
export const WARM_START = 0.6;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * How near one angle is to its limit, 0 (comfortably inside) to 1 (at or
 * past the limit). Measured on the side the angle is on, so a range of
 * [-20, 40] warms at 24 degrees on the right and at -12 on the left.
 * A side with no room (limit 0 or wrong sign) counts as at the limit only
 * once the angle leaves neutral.
 */
export function edgeProximity(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0;
  const limit = value >= 0 ? max : min;
  if (value === 0) return 0;
  if (Math.sign(limit) !== Math.sign(value)) return 1;
  return smoothstep(WARM_START, 1, Math.abs(value) / Math.abs(limit));
}

/** Warmth 0..1 for a pose: the nearest edge over the three axes. */
export function poseWarmth(angles: HeadAngles, range: SafeRange): number {
  return Math.max(
    edgeProximity(angles.yaw, range.minYaw, range.maxYaw),
    edgeProximity(angles.pitch, range.minPitch, range.maxPitch),
    edgeProximity(angles.roll, range.minRoll, range.maxRoll),
  );
}

/**
 * Canvas angle (radians, clockwise from +x, y down) of an axis value on the
 * faint range arcs: roll arcs over the top, yaw under the chin, pitch on
 * the right. One degree of head angle is one degree of arc, and every
 * direction matches the way the bust moves on screen.
 */
export function arcAngle(axis: "yaw" | "pitch" | "roll", degrees: number): number {
  const rad = (degrees * Math.PI) / 180;
  switch (axis) {
    case "roll":
      return -Math.PI / 2 + rad;
    case "yaw":
      return Math.PI / 2 - rad;
    case "pitch":
      return -rad;
  }
}
