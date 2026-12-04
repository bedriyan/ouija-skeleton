#!/usr/bin/env node
/**
 * Validate a generated game's recipe.json and check that every asset
 * it mentions exists on disk. Used by the "validate-recipe-on-save"
 * hook; also runnable by hand:
 *
 *   node tools/hooks/validate-recipe.mjs apps/neck-quiz/recipe.json
 *
 * The path comes from argv[2], or from the hook event JSON on STDIN
 * (`file_path`). Dependency-free on purpose. Only file existence is
 * checked for assets; images are never opened or decoded.
 *
 * Exit 0 = valid. Exit 1 = problems (listed on STDERR for the agent).
 *
 * Safety rules enforced here (see .kiro/steering/safety.md):
 *   - the safe range includes neutral (0°) on every axis
 *   - every target lies inside the safe range (apps never widen it)
 *   - hold times are positive
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

const ASSET_EXT = /\.(png|jpe?g|gif|webp|svg|avif|ico|mp3|ogg|wav|m4a|woff2?|ttf|otf|json|css)$/i;
const AXES = ["Yaw", "Pitch", "Roll"];

async function readStdin() {
  if (process.stdin.isTTY) return "";
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

async function resolveInputPath() {
  if (process.argv[2]) return process.argv[2];
  const raw = (await readStdin()).trim();
  if (!raw) return null;
  try {
    const evt = JSON.parse(raw);
    return evt.file_path ?? evt.filePath ?? evt.tool_input?.path ?? evt.tool_input?.file_path ?? null;
  } catch {
    return null;
  }
}

function collectAssetRefs(node, path, out) {
  if (typeof node === "string") {
    const underAssets = path.some((p) => /assets?$/i.test(String(p)));
    if (underAssets || (ASSET_EXT.test(node) && /[\\/]/.test(node))) {
      if (!/^https?:\/\//i.test(node) && !/^data:/i.test(node)) out.push({ at: path.join("."), ref: node });
    }
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => collectAssetRefs(v, [...path, i], out));
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) collectAssetRefs(v, [...path, k], out);
  }
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function validate(recipe) {
  const problems = [];
  if (typeof recipe !== "object" || recipe === null || Array.isArray(recipe)) {
    return ["recipe must be a JSON object"];
  }
  if (typeof recipe.name !== "string" || !recipe.name.trim()) problems.push("`name` must be a non-empty string");

  const r = recipe.safeRange;
  if (r !== undefined) {
    if (typeof r !== "object" || r === null) problems.push("`safeRange` must be an object");
    else {
      for (const A of AXES) {
        const lo = r[`min${A}`];
        const hi = r[`max${A}`];
        if (!isNum(lo) || !isNum(hi)) problems.push(`safeRange.min${A}/max${A} must be finite numbers (degrees)`);
        else {
          if (lo > hi) problems.push(`safeRange ${A.toLowerCase()}: min ${lo} is above max ${hi}`);
          if (lo > 0 || hi < 0) problems.push(`safeRange ${A.toLowerCase()}: neutral (0°) must stay reachable, got [${lo}, ${hi}]`);
          if (lo < -90 || hi > 90) problems.push(`safeRange ${A.toLowerCase()}: [${lo}, ${hi}] is outside the ±90° head-angle bounds`);
        }
      }
    }
  }

  if (!Array.isArray(recipe.targets) || recipe.targets.length === 0) {
    problems.push("`targets` must be a non-empty array");
  } else {
    const seen = new Set();
    recipe.targets.forEach((t, i) => {
      const label = `targets[${i}]${t && typeof t.id === "string" ? ` (${t.id})` : ""}`;
      if (!t || typeof t.id !== "string" || !t.id) return problems.push(`${label}: needs a non-empty string id`);
      if (seen.has(t.id)) problems.push(`${label}: duplicate id`);
      seen.add(t.id);
      const a = t.angles;
      if (!a || !isNum(a.yaw) || !isNum(a.pitch) || !isNum(a.roll)) {
        return problems.push(`${label}: angles must be {yaw, pitch, roll} in degrees`);
      }
      if (t.zoneRadiusDeg !== undefined && (!isNum(t.zoneRadiusDeg) || t.zoneRadiusDeg <= 0)) {
        problems.push(`${label}: zoneRadiusDeg must be a positive number`);
      }
      if (r && typeof r === "object") {
        for (const A of AXES) {
          const v = a[A.toLowerCase()];
          const lo = r[`min${A}`];
          const hi = r[`max${A}`];
          if (isNum(lo) && isNum(hi) && (v < lo || v > hi)) {
            problems.push(`${label}: ${A.toLowerCase()} ${v}° is outside the safe range [${lo}, ${hi}] (targets must never exceed it)`);
          }
        }
      }
    });
  }

  if (recipe.holdSeconds !== undefined && (!isNum(recipe.holdSeconds) || recipe.holdSeconds <= 0)) {
    problems.push("`holdSeconds` must be a positive number");
  }
  return problems;
}

const input = await resolveInputPath();
if (!input) {
  console.error("validate-recipe: no recipe path given (argv[2] or hook event file_path).");
  process.exit(1);
}
const file = resolve(input);
if (!existsSync(file)) {
  console.error(`validate-recipe: ${input} does not exist.`);
  process.exit(1);
}

let recipe;
try {
  recipe = JSON.parse(readFileSync(file, "utf8"));
} catch (e) {
  console.error(`validate-recipe: ${input} is not valid JSON: ${e.message}`);
  process.exit(1);
}

const problems = validate(recipe);

const refs = [];
collectAssetRefs(recipe, [], refs);
const recipeDir = dirname(file);
const repoRoot = process.cwd();
for (const { at, ref } of refs) {
  const candidates = isAbsolute(ref)
    ? [ref]
    : [resolve(recipeDir, ref), resolve(repoRoot, ref), resolve(recipeDir, "public", ref), resolve(recipeDir, "src", ref)];
  const hit = candidates.find((c) => existsSync(c) && statSync(c).isFile());
  if (!hit) problems.push(`asset missing: ${at} -> ${ref} (looked relative to the recipe, the repo root, public/ and src/)`);
}

if (problems.length > 0) {
  console.error(`validate-recipe: ${input} has ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  console.error("Fix the recipe (or regenerate the game with the forge) and save again.");
  process.exit(1);
}
console.log(`validate-recipe: ${input} is valid; ${refs.length} asset reference(s) all exist.`);
