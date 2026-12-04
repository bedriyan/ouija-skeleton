import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const skeleton = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repo = resolve(skeleton, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === "node_modules" || name === "dist") return [];
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx|js|mjs|html)$/.test(name) ? [p] : [];
  });
}

describe("the live site never depends on the forge", () => {
  it("no code outside skeleton/src/forge imports the forge or mentions an API key", () => {
    const offenders = [...sourceFiles(join(skeleton, "src")), ...(existsSync(join(skeleton, "player")) ? sourceFiles(join(skeleton, "player")) : [])]
      .filter((f) => !f.includes(join("src", "forge")))
      .filter((f) => /forge\/|GEMINI|llm-gen|voice-gen|flux-gen/.test(readFileSync(f, "utf8")))
      .map((f) => relative(repo, f));
    expect(offenders).toEqual([]);
  });

  it("there is no deployable function, and any Vercel config only serves the player", () => {
    for (const p of ["skeleton/server", "skeleton/api", "api"]) expect(existsSync(join(repo, p)), p).toBe(false);
    for (const p of ["vercel.json", "skeleton/vercel.json"]) {
      if (!existsSync(join(repo, p))) continue;
      const config = JSON.parse(readFileSync(join(repo, p), "utf8")) as Record<string, unknown>;
      expect(config.functions, `${p} functions`).toBeUndefined();
      expect(JSON.stringify(config.rewrites ?? [])).not.toContain("/api");
    }
  });
});
