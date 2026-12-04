import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GameLoadError, describeLoadError, httpGameSource, loadGame, memoryGameSource } from "./game-folder.js";
import { recipeArb } from "./recipe-generators.js";
import { collectAssetRefs, serializeRecipe } from "./recipe.js";

describe("loadGame", () => {
  it("property: loads iff no referenced asset is missing, and reports exactly the missing ones", async () => {
    await fc.assert(
      fc.asyncProperty(recipeArb, fc.infiniteStream(fc.boolean()), async (recipe, coin) => {
        const refs = collectAssetRefs(recipe);
        const it = coin[Symbol.iterator]();
        const present = refs.filter(() => it.next().value === true);
        const files: Record<string, string> = { "recipe.json": serializeRecipe(recipe), "unrelated/extra.png": "x" };
        for (const p of present) files[p] = "x";
        const missing = refs.filter((p) => !present.includes(p));

        const result = await loadGame(memoryGameSource(files)).then(
          (g) => ({ ok: true as const, g }),
          (e: unknown) => ({ ok: false as const, e }),
        );
        if (missing.length === 0) {
          expect(result.ok).toBe(true);
        } else {
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.e).toBeInstanceOf(GameLoadError);
            const err = result.e as GameLoadError;
            expect(err.kind).toBe("missing-assets");
            expect([...err.missing].sort()).toEqual([...missing].sort());
          }
        }
      }),
      { numRuns: 150 },
    );
  });

  it("a line without audio is not a missing asset", async () => {
    const recipe = {
      schemaVersion: 1,
      title: "T",
      theme: { variant: "classic" },
      dwellSeconds: 1,
      movements: [{ id: "m", axis: "yaw", angleDeg: 20, reps: 1 }],
      questions: [
        {
          id: "q",
          prompt: { text: "Hi" },
          options: [
            { id: "a", text: "A", movement: "m", direction: "negative" },
            { id: "b", text: "B", movement: "m", direction: "positive" },
          ],
          answer: "a",
        },
      ],
    };
    const game = await loadGame(memoryGameSource({ "recipe.json": JSON.stringify(recipe) }));
    expect(game.recipe.title).toBe("T");
  });

  it("fails clearly when recipe.json is absent or invalid", async () => {
    await expect(loadGame(memoryGameSource({}))).rejects.toMatchObject({ kind: "no-recipe" });
    const bad = loadGame(memoryGameSource({ "recipe.json": "{}" }));
    await expect(bad).rejects.toMatchObject({ kind: "invalid-recipe" });
    const err = await bad.catch((e: unknown) => e);
    expect(describeLoadError(err)).toMatch(/choose another game|Ask whoever/);
  });

  it("every load-error message says what to do next", () => {
    const errs = [
      new GameLoadError("no-recipe", "x"),
      new GameLoadError("invalid-recipe", "x", [{ path: "title", message: "must be a string" }]),
      new GameLoadError("missing-assets", "x", [], ["a.png"]),
      new Error("boom"),
    ];
    for (const e of errs) expect(describeLoadError(e)).toMatch(/choose another|Reload|Put those files|fix those/i);
  });
});

describe("httpGameSource", () => {
  const res = (status: number, type = "image/png") => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => (n.toLowerCase() === "content-type" ? type : null) },
    text: async () => "",
  });

  it("treats an HTML fallback page as a missing file", async () => {
    const src = httpGameSource("games/x", async () => res(200, "text/html; charset=utf-8"));
    expect(await src.exists("images/a.png")).toBe(false);
  });

  it("falls back to GET when HEAD is not allowed", async () => {
    const methods: string[] = [];
    const src = httpGameSource("games/x/", async (_u, init) => {
      methods.push(init?.method ?? "GET");
      return init?.method === "HEAD" ? res(405) : res(200);
    });
    expect(await src.exists("a.png")).toBe(true);
    expect(methods).toEqual(["HEAD", "GET"]);
    expect(src.url("a.png")).toBe("games/x/a.png");
  });
});
