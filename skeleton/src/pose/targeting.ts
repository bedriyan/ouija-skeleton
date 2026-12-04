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

/** Place a target inside the calibrated safe range. Never exceeds it. */
export function placeTarget(spec: TargetSpec, range: SafeRange): PlacedTarget {
  return {
    id: spec.id,
    angles: clampToSafeRange(spec.angles, range),
    zoneRadiusDeg: spec.zoneRadiusDeg,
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
