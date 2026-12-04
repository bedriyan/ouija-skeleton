/**
 * The angle readout shown during play and in the summary (pure).
 *
 * Per movement: where the head is right now, the target of the current
 * question on that axis, the best angle reached this session in each
 * direction, and reps against the prescription. Everything in degrees,
 * from angles already clamped to the calibrated safe range. It is a
 * progress indicator, not a clinical measurement.
 */

import type { HeadAngles, SafeRange } from "../angles.js";
import type { PlacedTarget } from "../pose/targeting.js";
import { axisLabel, directionWord, formatAngle } from "./ghost-lines.js";
import { rangeEdge } from "./layout.js";
import type { Direction, Movement, RecipeAxis } from "./recipe.js";

export interface SidePair {
  readonly negative: number;
  readonly positive: number;
}

export interface HudRow {
  readonly movementId: string;
  readonly axis: RecipeAxis;
  /** "Turn", "Nod", "Tilt". */
  readonly label: string;
  /** Signed degrees, clamped to the safe range; null when unknown (paused, no data). */
  readonly current: number | null;
  /** "12° right", or "—". */
  readonly currentText: string;
  /** Target magnitudes of the current question on this axis (absent sides have none). */
  readonly targets: Partial<SidePair>;
  readonly targetText: string;
  readonly best: SidePair;
  readonly bestText: string;
  /** Calibrated range edge per side (degrees); 0 before calibration is known. */
  readonly edge: SidePair;
  readonly prescribedAngle: number;
  readonly reps: number;
  readonly prescribedReps: number;
}

export interface HudModel {
  readonly rows: readonly HudRow[];
  /** "Warm-up", "Question 2 of 3", ... */
  readonly stage: string;
}

export interface HudInput {
  readonly movements: readonly Movement[];
  readonly angles: HeadAngles | null;
  readonly range: SafeRange | null;
  readonly targets: ReadonlyArray<PlacedTarget>;
  readonly best: (axis: RecipeAxis, dir: Direction) => number;
  readonly repsFor: (movementId: string) => number;
  readonly stage: string;
}

const deg = (v: number): string => `${Math.round(v)}\u00B0`;

export function bestText(axis: RecipeAxis, best: SidePair): string {
  return `${directionWord(axis, "negative")} ${deg(best.negative)} \u00B7 ${directionWord(axis, "positive")} ${deg(best.positive)}`;
}

export function hudModel(input: HudInput): HudModel {
  // One row per axis: two movements on the same axis share the live angle.
  const seen = new Set<RecipeAxis>();
  const rows: HudRow[] = [];
  for (const m of input.movements) {
    if (seen.has(m.axis)) continue;
    seen.add(m.axis);
    const sameAxis = input.movements.filter((x) => x.axis === m.axis);
    const current = input.angles ? input.angles[m.axis] : null;
    const targets: { negative?: number; positive?: number } = {};
    for (const t of input.targets) {
      const v = t.angles[m.axis];
      if (Math.abs(v) < 1) continue;
      const side: Direction = v < 0 ? "negative" : "positive";
      targets[side] = Math.max(targets[side] ?? 0, Math.abs(v));
    }
    const parts: string[] = [];
    if (targets.negative !== undefined) parts.push(`${deg(targets.negative)} ${directionWord(m.axis, "negative")}`);
    if (targets.positive !== undefined) parts.push(`${deg(targets.positive)} ${directionWord(m.axis, "positive")}`);
    const best = { negative: input.best(m.axis, "negative"), positive: input.best(m.axis, "positive") };
    rows.push({
      movementId: m.id,
      axis: m.axis,
      label: axisLabel(m.axis),
      current,
      currentText: current === null ? "\u2014" : formatAngle(m.axis, current),
      targets,
      targetText: parts.length > 0 ? parts.join(" / ") : `up to ${deg(Math.max(...sameAxis.map((x) => x.angleDeg)))}`,
      best,
      bestText: bestText(m.axis, best),
      edge: input.range
        ? { negative: Math.max(0, rangeEdge(input.range, m.axis, "negative")), positive: Math.max(0, rangeEdge(input.range, m.axis, "positive")) }
        : { negative: 0, positive: 0 },
      prescribedAngle: Math.max(...sameAxis.map((x) => x.angleDeg)),
      reps: sameAxis.reduce((n, x) => n + input.repsFor(x.id), 0),
      prescribedReps: sameAxis.reduce((n, x) => n + x.reps, 0),
    });
  }
  return { rows, stage: input.stage };
}
