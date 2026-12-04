/**
 * Targeting: placement, activation zones, and the angle→target
 * mapping. Everything here is expressed in head angles in degrees.
 *
 * `angleToTarget` is a function of `HeadAngles` and the target list
 * ONLY. Distance is deliberately not a parameter: the same head angle
 * always reaches the same target at any estimated distance
 * (Property 2, by construction). Distance feeds rendering scale only,
 * via `canvasScaleForDistance`, which never appears in the selection
 * path.
 */

import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";

export interface TargetSpec {
  readonly id: string;
  /** Prescribed angles in degrees. May lie outside the range; clamped. */
  readonly angles: HeadAngles;
  /** Activation zone radius in degrees (Chebyshev, per axis). */
  readonly zoneRadiusDeg: number;
}

export interface PlacedTarget {
  readonly id: string;
  readonly angles: HeadAngles;
  readonly zoneRadiusDeg: number;
}

/**
 * `range` pulled in by `fraction` of its span on each side, never past
 * neutral: 0 stays inside, so the player can always rest there.
 */
function insetRange(range: SafeRange, fraction: number): SafeRange {
  if (!(fraction > 0)) return range;
  const lo = (min: number, max: number): number => Math.min(0, min + fraction * (max - min));
  const hi = (min: number, max: number): number => Math.max(0, max - fraction * (max - min));
  return {
    minYaw: lo(range.minYaw, range.maxYaw),
    maxYaw: hi(range.minYaw, range.maxYaw),
    minPitch: lo(range.minPitch, range.maxPitch),
    maxPitch: hi(range.minPitch, range.maxPitch),
    minRoll: lo(range.minRoll, range.maxRoll),
    maxRoll: hi(range.minRoll, range.maxRoll),
  };
}

/**
 * Margin used for holds: 1.25 band-widths in from the edge, so the centre sits
 * just inside the edge-warning band and a prescribed angle stays close to
 * itself when the range allows it. The engine and the runtime must agree.
 */
export function targetMarginFraction(edgeBandFraction: number): number {
  return 1.25 * edgeBandFraction;
}

/**
 * Place a target inside the calibrated safe range. Never exceeds it.
 *
 * The activation zone is part of the target: its radius is capped so that
 * every head angle that selects the target is itself inside the range
 * (a zone must not reward moving past the limit).
 *
 * `marginFraction` (default 0) keeps holds away from the extreme: the
 * centre is clamped into the range pulled in by that fraction of its span
 * per side, and the zone is capped by the range pulled in by half of it.
 * The engine passes twice the edge-band fraction, so the centre sits one
 * band-width inside the warning band and the whole zone stays inside the
 * band's inner edge.
 */
export function placeTarget(spec: TargetSpec, range: SafeRange, marginFraction = 0): PlacedTarget {
  const centre = clampToSafeRange(spec.angles, insetRange(range, marginFraction));
  const zone = insetRange(range, marginFraction / 2);
  const headroom = Math.min(
    centre.yaw - zone.minYaw,
    zone.maxYaw - centre.yaw,
    centre.pitch - zone.minPitch,
    zone.maxPitch - centre.pitch,
    centre.roll - zone.minRoll,
    zone.maxRoll - centre.roll,
  );
  return {
    id: spec.id,
    angles: centre,
    // A NaN radius selects nothing; make that explicit as an empty zone.
    zoneRadiusDeg: Number.isNaN(spec.zoneRadiusDeg) ? 0 : Math.max(0, Math.min(spec.zoneRadiusDeg, headroom)),
  };
}

/** Chebyshev-style zone test: every per-axis delta within the radius. */
export function insideActivationZone(angles: HeadAngles, target: PlacedTarget): boolean {
  const d = maxAxisDelta(angles, target);
  return d <= target.zoneRadiusDeg;
}

function maxAxisDelta(angles: HeadAngles, target: PlacedTarget): number {
  return Math.max(
    Math.abs(angles.yaw - target.angles.yaw),
    Math.abs(angles.pitch - target.angles.pitch),
    Math.abs(angles.roll - target.angles.roll),
  );
}

/**
 * Select the target the given angles fall into. Returns the in-zone
 * target with the smallest max-axis delta, or null. Depends only on
 * the angles and the targets — never on distance.
 */
export function angleToTarget(angles: HeadAngles, targets: ReadonlyArray<PlacedTarget>): PlacedTarget | null {
  let best: PlacedTarget | null = null;
  let bestDelta = Infinity;
  for (const t of targets) {
    if (!insideActivationZone(angles, t)) continue;
    const d = maxAxisDelta(angles, t);
    if (d < bestDelta) {
      best = t;
      bestDelta = d;
    }
  }
  return best;
}

/**
 * Rendering-scale helper: how much to magnify the drawn board at the
 * estimated distance, so targets are neither crammed when the player
 * sits close nor absurdly far apart when they sit back. Pure; used by
 * the game's renderer only. Clamped to [0.5, 2.5] to stay sensible.
 */
export function canvasScaleForDistance(distanceEstimateM: number, nominalDistanceM: number): number {
  if (!Number.isFinite(distanceEstimateM) || distanceEstimateM <= 0) return 1;
  return Math.min(2.5, Math.max(0.5, nominalDistanceM / distanceEstimateM));
}
