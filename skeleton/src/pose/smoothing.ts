/**
 * Envelope-preserving smoothing.
 *
 * A one-euro filter per axis (low latency, tuned for head tracking:
 * cutoff = minCutoff + beta * |dx|, alpha = 1 / (1 + tau/te) with
 * tau = 1 / (2*pi*cutoff) and te the sample interval in seconds),
 * whose output is then clamped into [min, max] of the raw values seen
 * over the trailing `windowMs` window, including the current sample.
 *
 * The envelope clamp makes Property 3 (the smoothed output never
 * leaves the range of the raw input) hold by construction, whatever
 * the filter tuning. It also lets a raw step change reach the output
 * immediately, which is what the jerk detector relies on.
 */

import type { HeadAngles } from "../angles.js";
import type { PoseSample } from "./types.js";

interface AxisFilter {
  /** Last filtered value; null before the first sample. */
  value: number | null;
  /** Timestamp of the last accepted sample. */
  lastT: number | null;
}

interface WindowPoint {
  t: number;
  v: number;
}

interface AxisState {
  filter: AxisFilter;
  /** Ring buffer of raw values inside the trailing smoothing window buffer. */
  buf: WindowPoint[];
  min: number;
  max: number;
}

export interface SmoothingState {
  readonly windowMs: number;
  readonly minCutoff: number;
  readonly beta: number;
  readonly axes: { yaw: AxisState; pitch: AxisState; roll: AxisState };
}

function makeAxis(): AxisState {
  return { filter: { value: null, lastT: null }, buf: [], min: 0, max: 0 };
}

export function createSmoothing(cfg: { windowMs: number; oneEuro: { minCutoff: number; beta: number } }): SmoothingState {
  return {
    windowMs: cfg.windowMs,
    minCutoff: cfg.oneEuro.minCutoff,
    beta: cfg.oneEuro.beta,
    axes: { yaw: makeAxis(), pitch: makeAxis(), roll: makeAxis() },
  };
}

export function resetSmoothing(s: SmoothingState): void {
  s.axes.yaw = makeAxis();
  s.axes.pitch = makeAxis();
  s.axes.roll = makeAxis();
}

/** One-euro alpha for a sample interval and a movement magnitude. */
function alpha(s: SmoothingState, dtSec: number, dx: number): number {
  const cutoff = s.minCutoff + s.beta * Math.abs(dx);
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtSec);
}

function stepAxis(s: SmoothingState, axis: AxisState, t: number, raw: number): number {
  // The engine ticks faster than some cameras deliver frames, so the same
  // sample can arrive twice. A repeated (or older) sample carries no new
  // information: return the previous output instead of resetting the filter
  // to the raw value, which made the smoothed angle jump and tripped the
  // jerk detector on gentle movement.
  if (axis.filter.value !== null && axis.filter.lastT !== null && t <= axis.filter.lastT) {
    return Math.min(axis.max, Math.max(axis.min, axis.filter.value));
  }
  // Maintain the trailing raw window (inclusive of the current sample).
  const cutoff = t - s.windowMs;
  axis.buf.push({ t, v: raw });
  while (axis.buf.length > 0 && axis.buf[0]!.t < cutoff) {
    axis.buf.shift();
  }
  axis.min = axis.buf[0]!.v;
  axis.max = axis.buf[0]!.v;
  for (const p of axis.buf) {
    if (p.v < axis.min) axis.min = p.v;
    if (p.v > axis.max) axis.max = p.v;
  }

  // One-euro filter step.
  let filtered: number;
  const dtSec = axis.filter.lastT === null ? 0 : (t - axis.filter.lastT) / 1000;
  if (axis.filter.value === null || dtSec <= 0) {
    filtered = raw;
  } else {
    const dx = raw - axis.filter.value;
    const a = alpha(s, dtSec, dx);
    filtered = axis.filter.value + a * dx;
  }
  axis.filter.value = filtered;
  axis.filter.lastT = t;

  // Envelope clamp: never outside the raw window bounds.
  return Math.min(axis.max, Math.max(axis.min, filtered));
}

export function smooth(s: SmoothingState, raw: PoseSample): HeadAngles {
  return {
    yaw: stepAxis(s, s.axes.yaw, raw.t, raw.angles.yaw),
    pitch: stepAxis(s, s.axes.pitch, raw.t, raw.angles.pitch),
    roll: stepAxis(s, s.axes.roll, raw.t, raw.angles.roll),
  };
}

/** Expose the raw window bounds (for tests / diagnostics). */
export function rawWindowBounds(s: SmoothingState, axis: "yaw" | "pitch" | "roll"): { min: number; max: number } {
  return { min: s.axes[axis].min, max: s.axes[axis].max };
}
