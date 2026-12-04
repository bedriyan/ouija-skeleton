/**
 * Edge warning (pure).
 *
 * The outer `fraction` of the calibrated range on each side of each
 * axis is a warning band. Entering a band emits ONE gentle,
 * non-startling cue (planchette glow + ghost asking the player to
 * come back toward the middle); it latches until the band is left,
 * and nothing is emitted while paused.
 */

import type { HeadAngles, SafeRange } from "../angles.js";
import type { Axis } from "./types.js";

export interface EdgeBands {
  readonly minYaw: number;
  readonly maxYaw: number;
  readonly minPitch: number;
  readonly maxPitch: number;
  readonly minRoll: number;
  readonly maxRoll: number;
}

/** The low band of an axis is [min, min + f*span]; the high band [max - f*span, max]. */
export function edgeBands(range: SafeRange, fraction = 0.1): EdgeBands {
  const band = (min: number, max: number): { lo: number; hi: number } => {
    const span = max - min;
    return { lo: min + fraction * span, hi: max - fraction * span };
  };
  const yaw = band(range.minYaw, range.maxYaw);
  const pitch = band(range.minPitch, range.maxPitch);
  const roll = band(range.minRoll, range.maxRoll);
  return {
    minYaw: yaw.lo,
    maxYaw: yaw.hi,
    minPitch: pitch.lo,
    maxPitch: pitch.hi,
    minRoll: roll.lo,
    maxRoll: roll.hi,
  };
}

/**
 * Which axis (if any) is currently inside an edge band. A value is in
 * the low band when v <= band.lo, in the high band when v >= band.hi.
 */
export function inEdgeBand(angles: HeadAngles, bands: EdgeBands): Axis | null {
  if (angles.yaw <= bands.minYaw || angles.yaw >= bands.maxYaw) return "yaw";
  if (angles.pitch <= bands.minPitch || angles.pitch >= bands.maxPitch) return "pitch";
  if (angles.roll <= bands.minRoll || angles.roll >= bands.maxRoll) return "roll";
  return null;
}

export interface EdgeEventCandidate {
  readonly axis: Axis;
  readonly glow: true;
  readonly ghostCue: string;
}

const GHOST_CUES: Record<Axis, string> = {
  yaw: "Come back toward the middle, friend… gently, gently…",
  pitch: "Drift back to the middle, sweet spirit… no need to rush…",
  roll: "Ease back to the middle… the middle is cozy…",
};

/**
 * Decide whether an edge-warning event should be emitted this tick.
 * At most one event per continuous band occupancy (latched via
 * prev/current), suppressed entirely while paused.
 */
export function nextEdgeEvent(
  prev: Axis | null,
  current: Axis | null,
  paused: boolean,
): EdgeEventCandidate | null {
  if (paused) return null;
  if (current === null) return null;
  if (current === prev) return null; // still in the same occupancy
  return { axis: current, glow: true, ghostCue: GHOST_CUES[current] };
}
