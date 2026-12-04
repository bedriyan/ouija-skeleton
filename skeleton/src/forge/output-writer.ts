import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
import type { ForgeOutput } from "./orchestrator.js";
import { DISCLAIMER } from "./core/defaults.js";
import { serializeRecipe } from "./recipe-format.js";

/** Write a game folder. recipe.json goes last so a partial write never looks finished. */
export function writeGameFolder(outDir: string, out: ForgeOutput, options: { force?: boolean; appName?: string } = {}): void {
  const root = resolve(outDir);
  if (existsSync(root) && readdirSync(root).length > 0 && !options.force) {
    throw new Error(`output folder is not empty: ${outDir} (use --force to overwrite)`);
  }
  const write = (rel: string, data: string | Uint8Array) => {
    const target = resolve(root, rel);
    if (!target.startsWith(root + sep)) throw new Error(`refusing to write outside the game folder: ${rel}`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  };
  mkdirSync(root, { recursive: true });
  for (const [rel, data] of out.files) write(rel, data);
  write("forge-log.json", JSON.stringify(out.log, null, 2) + "\n");
  write("DISCLAIMER.md", `# Disclaimer\n\n${DISCLAIMER}\n`);
  // Small config: which app this is, and where the skeleton (engine and player) lives.
  write("app.config.json", JSON.stringify({ app: options.appName ?? basename(root), skeleton: "../../skeleton", recipe: "recipe.json" }, null, 2) + "\n");
  write("recipe.json", serializeRecipe(out.recipe));
}
