import { mkdtempSync, readFileSync, existsSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeProvider } from "./gemini/fake-client.js";
import { runForge } from "./orchestrator.js";
import { writeGameFolder } from "./output-writer.js";
import { collectAssetRefs, parseRecipe } from "./recipe-format.js";

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("writeGameFolder", () => {
  it("writes recipe, log, disclaimer, and every file the recipe points to", async () => {
    const out = await runForge("x", new FakeProvider(), { questionCount: 2, ownArt: ["board"] });
    if ("error" in out) throw new Error(out.error);
    const dir = join(mkdtempSync(join(tmpdir(), "forge-")), "game");
    dirs.push(dir);
    writeGameFolder(dir, out);

    const parsed = parseRecipe(readFileSync(join(dir, "recipe.json"), "utf8"));
    if (!parsed.ok) throw new Error("recipe.json invalid");
    const recipe = parsed.recipe;
    expect(JSON.parse(readFileSync(join(dir, "forge-log.json"), "utf8")).version).toBe(1);
    expect(JSON.parse(readFileSync(join(dir, "app.config.json"), "utf8"))).toEqual({ app: "game", skeleton: "../../skeleton", recipe: "recipe.json" });
    expect(readFileSync(join(dir, "DISCLAIMER.md"), "utf8")).toContain("not a medical device");
    const refs = collectAssetRefs(recipe);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(existsSync(join(dir, r))).toBe(true);
  });

  it("refuses a non-empty folder unless forced", async () => {
    const out = await runForge("x", new FakeProvider(), { questionCount: 1 });
    if ("error" in out) throw new Error(out.error);
    const dir = mkdtempSync(join(tmpdir(), "forge-"));
    dirs.push(dir);
    writeGameFolder(dir, out);
    expect(readdirSync(dir).length).toBeGreaterThan(0);
    expect(() => writeGameFolder(dir, out)).toThrow(/not empty/);
    expect(() => writeGameFolder(dir, out, { force: true })).not.toThrow();
  });
});
