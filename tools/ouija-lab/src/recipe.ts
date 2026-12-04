/**
 * Recipe loading for Ouija Lab.
 *
 * A recipe.json is the generated-game manifest the forge writes and the player
 * loads (skeleton/src/runtime/recipe.ts is the schema, documented in
 * skeleton/src/runtime/RECIPE.md). The lab validates with that same schema
 * and derives targets with the runtime's own layout code, so what Kiro
 * simulates is what a player gets. Nothing is copied from the runtime.
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { HeadAngles, SafeRange } from "../../../skeleton/src/angles.js";
import { DEFAULT_CONFIG, type PerAxisMax } from "../../../skeleton/src/pose/types.js";
import { targetMarginFraction } from "../../../skeleton/src/pose/targeting.js";
import { calibrationMax, prescriptionMax, targetsForQuestion } from "../../../skeleton/src/runtime/layout.js";
import { parseRecipe, type Recipe } from "../../../skeleton/src/runtime/recipe.js";
import type { SimTarget, TracePoint } from "./simulate.js";

const here = () => dirname(fileURLToPath(import.meta.url));
export const repoRoot = () => resolve(here(), "..", "..", "..");

export function resolveRecipePath(p: string): string {
  return resolve(repoRoot(), p);
}

/** Read and validate a game's recipe.json with the runtime's schema. Throws with every problem listed. */
export function loadRecipe(p: string): Recipe {
  const file = resolveRecipePath(p);
  const res = parseRecipe(readFileSync(file, "utf8"));
  if (!res.ok) {
    throw new Error(`${p} is not a valid recipe:\n` + res.errors.map((e) => `  - ${e.path || "(root)"}: ${e.message}`).join("\n"));
  }
  return res.recipe;
}

export interface RecipeSimInput {
  readonly recipe: Recipe;
  /** The range the targets were placed in: the caller's, or the one a player who reaches the warm-up goal would have. */
  readonly safeRange: SafeRange;
  /** Per-axis prescription (with the warm-up headroom), as the player passes it to the engine. */
  readonly prescription: Partial<PerAxisMax>;
  readonly targets: ReadonlyArray<SimTarget>;
  /** Options the layout could not place safely in this range (id = question/option). */
  readonly unusable: ReadonlyArray<string>;
  readonly note: string;
}

/**
 * Targets for every option of every question (or one question), placed by the
 * runtime's `targetsForQuestion` with the engine's margin. Target ids are
 * `<questionId>/<optionId>`.
 */
export function recipeSimInput(recipe: Recipe, opts: { safeRange?: SafeRange; questionId?: string } = {}): RecipeSimInput {
  const cal = calibrationMax(recipe);
  const range: SafeRange = opts.safeRange ?? {
    minYaw: -cal.yaw,
    maxYaw: cal.yaw,
    minPitch: -cal.pitch,
    maxPitch: cal.pitch,
    minRoll: -cal.roll,
    maxRoll: cal.roll,
  };
  const questions = opts.questionId ? recipe.questions.filter((q) => q.id === opts.questionId) : recipe.questions;
  if (questions.length === 0) throw new Error(`no question with id "${opts.questionId}" in the recipe`);
  const margin = targetMarginFraction(DEFAULT_CONFIG.edgeBandFraction);
  const targets: SimTarget[] = [];
  const unusable: string[] = [];
  for (const q of questions) {
    const t = targetsForQuestion(q, recipe, range, margin);
    for (const p of t.placed) targets.push({ id: `${q.id}/${p.id}`, angles: p.angles as HeadAngles, zoneRadiusDeg: p.zoneRadiusDeg });
    for (const o of t.unusable) unusable.push(`${q.id}/${o.id}`);
  }
  return {
    recipe,
    safeRange: range,
    prescription: cal,
    targets,
    unusable,
    note: opts.safeRange
      ? "safeRange given by the caller"
      : `safeRange assumed: the player reaches the warm-up goal (prescription ${JSON.stringify(prescriptionMax(recipe))} plus headroom)`,
  };
}

/** Gentle 30 Hz trace helpers so callers can describe movement compactly. */

export function rampTrace(
  moves: ReadonlyArray<{ to: Partial<HeadAngles>; holdMs: number; stepMs?: number }>,
): TracePoint[] {
  const out: TracePoint[] = [];
  let t = 0;
  let cur: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  const push = (angles: HeadAngles) => {
    out.push({ t, yaw: angles.yaw, pitch: angles.pitch, roll: angles.roll, reliable: true });
  };
  push(cur);
  for (const m of moves) {
    const stepMs = m.stepMs ?? 100; // 100 ms per step keeps speeds gentle
    const dx = (m.to.yaw ?? cur.yaw) - cur.yaw;
    const dp = (m.to.pitch ?? cur.pitch) - cur.pitch;
    const dr = (m.to.roll ?? cur.roll) - cur.roll;
    const dist = Math.max(Math.abs(dx), Math.abs(dp), Math.abs(dr));
    const steps = Math.max(1, Math.ceil(dist / 5)); // ≤5° per step
    const start = cur;
    for (let i = 1; i <= steps; i++) {
      t += stepMs;
      cur = {
        yaw: start.yaw + (dx * i) / steps,
        pitch: start.pitch + (dp * i) / steps,
        roll: start.roll + (dr * i) / steps,
      };
      push(cur);
    }
    const holds = Math.max(1, Math.round(m.holdMs / 100));
    for (let i = 0; i < holds; i++) {
      t += 100;
      push(cur);
    }
  }
  return out;
}
