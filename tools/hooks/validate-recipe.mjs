#!/usr/bin/env node
/**
 * Launcher for the validate-recipe-on-save hook. The checks live in
 * validate-recipe.ts so they can import the runtime's schema directly.
 *
 *   node tools/hooks/validate-recipe.mjs apps/neck-quiz/recipe.json
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const bin = resolve(root, "node_modules", ".bin", "vite-node");
const r = spawnSync(bin, [resolve(here, "validate-recipe.ts"), "--", ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, INIT_CWD: process.cwd() },
});
process.exit(r.status ?? 1);
