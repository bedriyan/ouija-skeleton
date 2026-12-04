/**
 * Validate a generated game's recipe.json with the runtime's own schema
 * (skeleton/src/runtime/recipe.ts) and check that every asset it names exists
 * in the game folder. Also checks that every answer can be placed safely in
 * the range a player reaches in the warm-up (skeleton/src/runtime/layout.ts).
 *
 *   node tools/hooks/validate-recipe.mjs apps/neck-quiz/recipe.json
 *
 * The path comes from argv[2], or from the hook event JSON on STDIN
 * (`file_path`). Exit 0 = valid. Exit 1 = problems, listed on STDERR.
 * Run through vite-node by the .mjs launcher next to this file.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { missingAssets, parseRecipe } from "../../skeleton/src/runtime/recipe.js";
import { calibrationMax, targetsForQuestion } from "../../skeleton/src/runtime/layout.js";
import { DEFAULT_CONFIG } from "../../skeleton/src/pose/types.js";
import { targetMarginFraction } from "../../skeleton/src/pose/targeting.js";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function resolveInputPath(): Promise<string | null> {
  const arg = process.argv.slice(2).find((a) => !a.startsWith("-"));
  if (arg) return arg;
  const raw = (await readStdin()).trim();
  if (!raw) return null;
  try {
    const evt = JSON.parse(raw) as Record<string, unknown> & { tool_input?: Record<string, unknown> };
    const v = evt.file_path ?? evt.filePath ?? evt.tool_input?.path ?? evt.tool_input?.file_path;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

const input = await resolveInputPath();
if (!input) {
  console.error("validate-recipe: no recipe path given (argv[2] or hook event file_path).");
  process.exit(1);
}
const file = resolve(process.env.INIT_CWD ?? process.cwd(), input);
if (!existsSync(file)) {
  console.error(`validate-recipe: ${input} does not exist.`);
  process.exit(1);
}

const res = parseRecipe(readFileSync(file, "utf8"));
const problems: string[] = [];
let assetCount = 0;
if (!res.ok) {
  for (const e of res.errors) problems.push(`${e.path || "(root)"}: ${e.message}`);
} else {
  const recipe = res.recipe;
  const dir = dirname(file);
  const missing = missingAssets(recipe, (p) => {
    const f = resolve(dir, p);
    return existsSync(f) && statSync(f).isFile();
  });
  for (const m of missing) problems.push(`asset missing: ${m}`);
  assetCount = new Set([...recipe.questions.flatMap((q) => [q.prompt.audio, q.hint?.audio, q.onCorrect?.audio, q.onWrong?.audio]), ...Object.values(recipe.images ?? {})]).size;
  const cal = calibrationMax(recipe);
  const range = { minYaw: -cal.yaw, maxYaw: cal.yaw, minPitch: -cal.pitch, maxPitch: cal.pitch, minRoll: -cal.roll, maxRoll: cal.roll };
  const margin = targetMarginFraction(DEFAULT_CONFIG.edgeBandFraction);
  for (const q of recipe.questions) {
    for (const o of targetsForQuestion(q, recipe, range, margin).unusable) {
      problems.push(`questions ${q.id}, option ${o.id}: cannot be placed safely in the warm-up range (prescribed angle too small or its movement is missing)`);
    }
  }
}

if (problems.length > 0) {
  console.error(`validate-recipe: ${input} has ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error("Fix the recipe (or regenerate the game with the forge) and save again.");
  process.exit(1);
}
console.log(`validate-recipe: ${input} is valid (runtime schema); every referenced asset exists (${assetCount} checked).`);
