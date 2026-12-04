import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { AXES } from "./core/types.js";
import { FakeGeminiClient, GOOD_EXTRACTION } from "./gemini/fake-client.js";
import { runForge } from "./orchestrator.js";
import { collectAssetRefs, parseRecipe, serializeRecipe, validateRecipe } from "./recipe-format.js";

const movementArb = fc.record({
  axis: fc.constantFrom(...AXES),
  amplitudeDeg: fc.integer({ min: 12, max: 45 }),
  reps: fc.integer({ min: 1, max: 30 }),
  dwellSeconds: fc.integer({ min: 1, max: 10 }),
});

describe("forged recipes match the runtime's recipe schema", () => {
  it("are valid, round-trip, and use distinct head directions per question", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(movementArb, { minLength: 1, maxLength: 4 }), fc.integer({ min: 1, max: 6 }), async (movements, n) => {
        const out = await runForge("x", new FakeGeminiClient({ extraction: { ...GOOD_EXTRACTION, movements } }), { questionCount: n });
        if ("error" in out) throw new Error(out.error);
        const { recipe } = out;
        expect(validateRecipe(recipe).ok).toBe(true);

        const again = parseRecipe(serializeRecipe(recipe));
        expect(again.ok && again.recipe).toEqual(recipe);

        // One movement per axis; target angle never above the prescription.
        const prescribed = new Map<string, number>();
        for (const m of movements) prescribed.set(m.axis, Math.min(prescribed.get(m.axis) ?? 99, m.amplitudeDeg));
        expect(recipe.movements.map((m) => m.axis).sort()).toEqual([...prescribed.keys()].sort());
        for (const m of recipe.movements) expect(m.angleDeg).toBeLessThanOrEqual(prescribed.get(m.axis) as number);

        for (const q of recipe.questions) {
          expect(q.options.length).toBeGreaterThanOrEqual(2);
          expect(q.options.length).toBeLessThanOrEqual(Math.min(4, recipe.movements.length * 2));
          expect(q.options.filter((o) => o.id === q.answer)).toHaveLength(1);
        }
        for (const ref of collectAssetRefs(recipe)) expect(out.files.has(ref)).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it("rotates the correct answer through the available head directions", async () => {
    const out = await runForge("x", new FakeGeminiClient(), { questionCount: 4 });
    if ("error" in out) throw new Error(out.error);
    const dirs = out.recipe.questions.map((q) => q.options.find((o) => o.id === q.answer)?.direction);
    expect(new Set(dirs).size).toBe(2);
  });

  it("refuses an angle below the runtime minimum instead of widening it", async () => {
    const r = await runForge("x", new FakeGeminiClient({ extraction: { ...GOOD_EXTRACTION, movements: [{ axis: "yaw", amplitudeDeg: 8, reps: 5 }] } }));
    expect(r).toHaveProperty("error");
  });
});
