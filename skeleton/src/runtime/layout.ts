/**
 * Board layout (pure). Turns prescribed movements into answer targets in
 * head-angle degrees, and head angles into normalized board positions.
 *
 * Safety: every target goes through the engine's `placeTarget` /
 * `clampToSafeRange`, so no target lies beyond the calibrated range. On
 * top of that the runtime places targets at TARGET_FRACTION of the range
 * edge, so a prescribed hold never happens at the extreme.
 *
 * Positions are normalized (-1..1, +x right, +y down). Pixels are a
 * rendering detail of the player.
 */

import type { HeadAngles, SafeRange } from "../angles.js";
import { placeTarget, type PlacedTarget, type TargetSpec } from "../pose/targeting.js";
import type { AnswerOption, Direction, Movement, Question, Recipe, RecipeAxis } from "./recipe.js";

/** Targets sit at most this fraction of the way to the range edge. */
export const TARGET_FRACTION = 0.8;
/** A side of the range smaller than this cannot host a target. */
export const MIN_USABLE_EDGE_DEG = 12;

export interface BoardPoint {
  readonly x: number;
  readonly y: number;
}

export function rangeEdge(range: SafeRange, axis: RecipeAxis, dir: Direction): number {
  switch (axis) {
    case "yaw":
      return dir === "positive" ? range.maxYaw : -range.minYaw;
    case "pitch":
      return dir === "positive" ? range.maxPitch : -range.minPitch;
    case "roll":
      return dir === "positive" ? range.maxRoll : -range.minRoll;
  }
}

/** Normalize an angle by the range edge on its own side; unusable sides give 0. */
function norm(value: number, pos: number, neg: number): number {
  const edge = value >= 0 ? pos : neg;
  if (edge < 1) return 0;
  return Math.max(-1, Math.min(1, value / edge));
}

/**
 * Where a head pose sits on the board. yaw goes left/right, pitch up/down,
 * roll along the diagonal. 1 means "at the range edge".
 */
export function anglesToBoard(a: HeadAngles, range: SafeRange): BoardPoint {
  const yaw = norm(a.yaw, range.maxYaw, -range.minYaw);
  const pitch = norm(a.pitch, range.maxPitch, -range.minPitch);
  const roll = norm(a.roll, range.maxRoll, -range.minRoll);
  const d = Math.SQRT1_2;
  return {
    x: Math.max(-1, Math.min(1, yaw + roll * d)),
    y: Math.max(-1, Math.min(1, -pitch - roll * d)),
  };
}

/** Activation zone radius (degrees): well below half the target angle, so neutral is never inside. */
export function zoneRadiusFor(magnitudeDeg: number): number {
  return Math.min(8, Math.max(4, 0.3 * magnitudeDeg));
}

/** Target angles for one option, or null if the calibrated side is too small to use safely. */
export function optionAngles(movement: Movement, direction: Direction, range: SafeRange): HeadAngles | null {
  const edge = rangeEdge(range, movement.axis, direction);
  if (edge < MIN_USABLE_EDGE_DEG) return null;
  const magnitude = Math.min(movement.angleDeg, TARGET_FRACTION * edge);
  const signed = direction === "positive" ? magnitude : -magnitude;
  return { yaw: 0, pitch: 0, roll: 0, [movement.axis]: signed } as unknown as HeadAngles;
}

export interface QuestionTargets {
  readonly specs: readonly TargetSpec[];
  readonly placed: readonly PlacedTarget[];
  /** Options that could not be placed (calibrated side too small). */
  readonly unusable: readonly AnswerOption[];
}

/** Targets for a question, ids = option ids, clamped inside the range. */
export function targetsForQuestion(q: Question, recipe: Recipe, range: SafeRange): QuestionTargets {
  const byId = new Map(recipe.movements.map((m) => [m.id, m] as const));
  const specs: TargetSpec[] = [];
  const unusable: AnswerOption[] = [];
  for (const o of q.options) {
    const mv = byId.get(o.movement);
    const angles = mv ? optionAngles(mv, o.direction, range) : null;
    if (!mv || !angles) {
      unusable.push(o);
      continue;
    }
    const mag = Math.abs(angles[mv.axis]);
    specs.push({ id: o.id, angles, zoneRadiusDeg: zoneRadiusFor(mag) });
  }
  const placed = specs.map((s) => placeTarget(s, range));
  return { specs, placed, unusable };
}

/** Largest per-axis prescription from the movements; axes without a movement get 0 (no movement allowed). */
export function prescriptionMax(recipe: Recipe): { yaw: number; pitch: number; roll: number } {
  const out = { yaw: 0, pitch: 0, roll: 0 };
  for (const m of recipe.movements) out[m.axis] = Math.max(out[m.axis], m.angleDeg);
  return out;
}

/** Axis/direction pairs the recipe actually asks for, in a stable order (drives calibration steps). */
export function usedSides(recipe: Recipe): Array<{ axis: RecipeAxis; direction: Direction }> {
  const byId = new Map(recipe.movements.map((m) => [m.id, m] as const));
  const seen = new Set<string>();
  const out: Array<{ axis: RecipeAxis; direction: Direction }> = [];
  for (const q of recipe.questions) {
    for (const o of q.options) {
      const mv = byId.get(o.movement);
      if (!mv) continue;
      const key = `${mv.axis}:${o.direction}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ axis: mv.axis, direction: o.direction });
    }
  }
  const order: RecipeAxis[] = ["yaw", "pitch", "roll"];
  return out.sort(
    (a, b) => order.indexOf(a.axis) - order.indexOf(b.axis) || (a.direction === b.direction ? 0 : a.direction === "negative" ? -1 : 1),
  );
}

/** Degrees from the pose to the nearest target, per the engine's Chebyshev measure; null with no targets. */
export function distanceToNearest(a: HeadAngles, targets: ReadonlyArray<PlacedTarget>): { id: string; deg: number } | null {
  let best: { id: string; deg: number } | null = null;
  for (const t of targets) {
    const d = Math.max(Math.abs(a.yaw - t.angles.yaw), Math.abs(a.pitch - t.angles.pitch), Math.abs(a.roll - t.angles.roll));
    if (best === null || d < best.deg) best = { id: t.id, deg: d };
  }
  return best;
}

/**
 * Whisper loudness 0..1 from the distance to the nearest zone: silent
 * beyond `farDeg`, rising smoothly to a gentle maximum inside the zone.
 */
export function whisperLevel(deg: number, zoneRadiusDeg: number, farDeg = 22): number {
  if (deg <= zoneRadiusDeg) return 1;
  if (deg >= farDeg) return 0;
  const t = 1 - (deg - zoneRadiusDeg) / (farDeg - zoneRadiusDeg);
  return t * t * (3 - 2 * t);
}
