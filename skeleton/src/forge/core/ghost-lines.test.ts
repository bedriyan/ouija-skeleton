import { describe, expect, it } from "vitest";
import { LIMITS } from "../recipe-format.js";
import { ghostLines } from "./ghost-lines.js";

describe("ghost lines", () => {
  for (const audience of ["child", "adult", "senior"] as const) {
    it(`${audience}: fit the recipe limits, say what to do next, and never scare or blame`, () => {
      const l = ghostLines(audience);
      for (const text of Object.values(l)) {
        expect(text.length).toBeGreaterThan(10);
        expect(text.length).toBeLessThanOrEqual(LIMITS.lineTextMax);
        expect(text).not.toMatch(/\b(dead|death|die|kill|blood|scary|afraid|hurry up|failed|wrong|too fast|danger)\b/i);
        expect(text).not.toMatch(/treat|cure|therapy|rehab|medical/i);
      }
      expect(l.edgeWarning).toMatch(/come back toward the middle/i);
      expect(l.intro).toMatch(/turn(ing)? your head/i);
    });
  }
});
