import { describe, expect, it } from "vitest";
import { loadRecipe, recipeSimInput } from "./recipe.js";
import { checkReach } from "./simulate.js";

describe("recipe loader (current runtime format)", () => {
  it("loads the demo game and the forge's neck-quiz with the runtime schema", () => {
    for (const p of ["skeleton/player/public/games/demo/recipe.json", "apps/neck-quiz/recipe.json"]) {
      const sim = recipeSimInput(loadRecipe(p));
      expect(sim.targets.length).toBeGreaterThan(0);
      expect(sim.unusable).toEqual([]);
      const rep = checkReach({ safeRange: sim.safeRange, targets: sim.targets });
      expect(rep.outOfReach).toEqual([]);
    }
  });

  it("rejects the old recipe shape with the schema's own messages", () => {
    expect(() => loadRecipe("tools/ouija-lab/package.json")).toThrow(/not a valid recipe/);
  });
});
