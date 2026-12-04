/**
 * Board layout (pure). Turns prescribed movements into answer targets in
 * head-angle degrees, and head angles into normalized board positions.
 *
 * Safety: every target goes through the engine's `placeTarget` /
 * `clampToSafeRange`, so no target lies beyond the calibrated range. On
 * top of that the runtime places targets at TARGET_FRACTION of the range
 * edge, so a prescribed hold never happens at the extreme.
 *
 * Board positions: 0 is the centre, 1 is an answer spot (+x right, +y down,
 * i.e. towards the player). Pixels are a rendering detail of the player.
 */

import type { HeadAngles, SafeRange } from "../angles.js";
import { placeTarget, type PlacedTarget, type TargetSpec } from "../pose/targeting.js";
import type { AnswerOption, Direction, Movement, Question, Recipe, RecipeAxis } from "./recipe.js";

/** Targets sit at most this fraction of the way to the range edge. */
export const TARGET_FRACTION = 0.8;
/**
 * How far past the prescribed angle the warm-up may measure the player's
 * comfortable range, so the prescribed angle can be a target with the edge
 * margin still left inside it. Targets themselves never exceed the
 * prescription; a player who stops sooner gets a smaller target.
 */
export const RANGE_HEADROOM = 4 / 3;
/** A side of the range smaller than this cannot host a target. */
export const MIN_USABLE_EDGE_DEG = 12;
/** A placed target closer to neutral than this is not used (the player could select it while resting). */
export const MIN_TARGET_DEG = 8;
/** Zones never reach more than this fraction of the way from the target to neutral. */
export const ZONE_TO_NEUTRAL_MAX = 0.45;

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

/** The planchette may be drawn a little past an answer spot, never further. */
export const BOARD_LIMIT = 1.3;

/**
 * Head angle (degrees, magnitude) at which the planchette reaches the answer
 * spot on each side of each axis. A side with an answer uses that answer's
 * target angle, so the planchette sits on the answer exactly when the head
 * is on target. Other sides use TARGET_FRACTION of the range edge.
 */
export interface SideAnchors {
  readonly yaw: { readonly negative: number; readonly positive: number };
  readonly pitch: { readonly negative: number; readonly positive: number };
  readonly roll: { readonly negative: number; readonly positive: number };
}

export function defaultAnchors(range: SafeRange): SideAnchors {
  const side = (axis: RecipeAxis): { negative: number; positive: number } => ({
    negative: TARGET_FRACTION * Math.max(0, rangeEdge(range, axis, "negative")),
    positive: TARGET_FRACTION * Math.max(0, rangeEdge(range, axis, "positive")),
  });
  return { yaw: side("yaw"), pitch: side("pitch"), roll: side("roll") };
}

/** Anchors for a set of single-axis targets (as built by `targetsForQuestion`). */
export function anchorsFor(targets: ReadonlyArray<PlacedTarget>, range: SafeRange): SideAnchors {
  const a = defaultAnchors(range);
  const out = {
    yaw: { ...a.yaw },
    pitch: { ...a.pitch },
    roll: { ...a.roll },
  };
  for (const t of targets) {
    for (const axis of ["yaw", "pitch", "roll"] as const) {
      const v = t.angles[axis];
      if (Math.abs(v) >= 1) out[axis][v < 0 ? "negative" : "positive"] = Math.abs(v);
    }
  }
  return out;
}

function norm(value: number, anchor: { negative: number; positive: number }): number {
  const a = value < 0 ? anchor.negative : anchor.positive;
  if (a < 1) return 0;
  return Math.max(-BOARD_LIMIT, Math.min(BOARD_LIMIT, value / a));
}

/**
 * Where a head pose sits on the board, in board units: 0 is the centre and
 * 1 is the answer spot on that side. yaw goes left/right, pitch up/down
 * (chin up = towards the far side of the board), roll along the diagonal.
 * Clamped to BOARD_LIMIT. Drawing only: scoring never uses this.
 */
export function anglesToBoard(a: HeadAngles, range: SafeRange, anchors: SideAnchors = defaultAnchors(range)): BoardPoint {
  const yaw = norm(a.yaw, anchors.yaw);
  const pitch = norm(a.pitch, anchors.pitch);
  const roll = norm(a.roll, anchors.roll);
  const d = Math.SQRT1_2;
  const clampB = (v: number): number => Math.max(-BOARD_LIMIT, Math.min(BOARD_LIMIT, v)) + 0;
  return { x: clampB(yaw + roll * d), y: clampB(-pitch - roll * d) };
}

/** Activation zone radius (degrees): well below half the target angle, so neutral is never inside. */
export function zoneRadiusFor(magnitudeDeg: number): number {
  return Math.min(8, Math.max(4, 0.3 * magnitudeDeg));
}

/** Target angles for one option, or null if the calibrated side is too small to use safely. */
export function optionAngles(movement: Movement, direction: Direction, range: SafeRange, marginFraction = 0): HeadAngles | null {
  const edge = rangeEdge(range, movement.axis, direction);
  if (edge < MIN_USABLE_EDGE_DEG) return null;
  // With a margin, `placeTarget` pulls the target inside the range (once, not
  // twice). Without one, keep the old fixed fraction so nothing sits at the edge.
  const magnitude = Math.min(movement.angleDeg, marginFraction > 0 ? edge : TARGET_FRACTION * edge);
  const signed = direction === "positive" ? magnitude : -magnitude;
  return { yaw: 0, pitch: 0, roll: 0, [movement.axis]: signed } as unknown as HeadAngles;
}

export interface QuestionTargets {
  readonly specs: readonly TargetSpec[];
  readonly placed: readonly PlacedTarget[];
  /** Options that could not be placed safely (calibrated side too small). */
  readonly unusable: readonly AnswerOption[];
}

/**
 * Targets for a question, ids = option ids, placed exactly as the engine
 * places them: `placeTarget` with the engine's margin (pass
 * `2 * edgeBandFraction`, as HeadMotionEngine.setTargets does). The specs are
 * already placed, so the engine's own placement leaves them unchanged.
 *
 * An option is unusable when its calibrated side is under
 * MIN_USABLE_EDGE_DEG or its placed target ends up under MIN_TARGET_DEG.
 * Each zone radius is at most ZONE_TO_NEUTRAL_MAX of the target angle, so
 * neutral is never inside a zone.
 */
export function targetsForQuestion(q: Question, recipe: Recipe, range: SafeRange, marginFraction = 0): QuestionTargets {
  const byId = new Map(recipe.movements.map((m) => [m.id, m] as const));
  const specs: TargetSpec[] = [];
  const unusable: AnswerOption[] = [];
  for (const o of q.options) {
    const mv = byId.get(o.movement);
    const wanted = mv ? optionAngles(mv, o.direction, range, marginFraction) : null;
    if (!mv || !wanted) {
      unusable.push(o);
      continue;
    }
    const centre = placeTarget({ id: o.id, angles: wanted, zoneRadiusDeg: 0 }, range, marginFraction).angles;
    const mag = Math.abs(centre[mv.axis]);
    if (mag < MIN_TARGET_DEG || Math.sign(centre[mv.axis]) !== (o.direction === "positive" ? 1 : -1)) {
      unusable.push(o);
      continue;
    }
    specs.push({ id: o.id, angles: centre, zoneRadiusDeg: Math.min(zoneRadiusFor(mag), ZONE_TO_NEUTRAL_MAX * mag) });
  }
  const placed = specs.map((s) => placeTarget(s, range, marginFraction));
  return { specs, placed, unusable };
}

/** True when every option of every question can be placed safely in this range. */
export function rangeFitsRecipe(recipe: Recipe, range: SafeRange, marginFraction = 0): boolean {
  return recipe.questions.every((q) => targetsForQuestion(q, recipe, range, marginFraction).unusable.length === 0);
}

/** Largest per-axis prescription from the movements; axes without a movement get 0 (no movement allowed). */
export function prescriptionMax(recipe: Recipe): { yaw: number; pitch: number; roll: number } {
  const out = { yaw: 0, pitch: 0, roll: 0 };
  for (const m of recipe.movements) out[m.axis] = Math.max(out[m.axis], m.angleDeg);
  return out;
}

/** Per-axis limit for the warm-up: the prescription plus the headroom (never past the ±90° head bounds). */
export function calibrationMax(recipe: Recipe): { yaw: number; pitch: number; roll: number } {
  const p = prescriptionMax(recipe);
  const up = (v: number): number => Math.min(90, v * RANGE_HEADROOM);
  return { yaw: up(p.yaw), pitch: up(p.pitch), roll: up(p.roll) };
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

/** Below this progress toward an answer, nothing is lit. */
export const FOCUS_THRESHOLD = 1 / 3;

/**
 * How far the head has come from the middle toward each target, 0..1, in
 * degrees: 1 minus the (Chebyshev) distance to the target divided by the
 * target's own distance from neutral. 0 at the middle and anywhere at least
 * as far from the target as the middle is; 1 inside its zone.
 */
export function focusLevel(a: HeadAngles, t: PlacedTarget): number {
  const d = Math.max(Math.abs(a.yaw - t.angles.yaw), Math.abs(a.pitch - t.angles.pitch), Math.abs(a.roll - t.angles.roll));
  if (d <= t.zoneRadiusDeg) return 1;
  const reach = Math.max(Math.abs(t.angles.yaw), Math.abs(t.angles.pitch), Math.abs(t.angles.roll));
  if (!(reach > t.zoneRadiusDeg)) return 0;
  return Math.max(0, Math.min(1, 1 - (d - t.zoneRadiusDeg) / (reach - t.zoneRadiusDeg)));
}

/** The answer the head is heading toward, if past FOCUS_THRESHOLD, with its level rescaled to 0..1. */
export function focusOf(a: HeadAngles, targets: ReadonlyArray<PlacedTarget>): { id: string; level: number } | null {
  let best: { id: string; raw: number } | null = null;
  for (const t of targets) {
    const raw = focusLevel(a, t);
    if (best === null || raw > best.raw) best = { id: t.id, raw };
  }
  if (!best || best.raw <= FOCUS_THRESHOLD) return null;
  return { id: best.id, level: (best.raw - FOCUS_THRESHOLD) / (1 - FOCUS_THRESHOLD) };
}
