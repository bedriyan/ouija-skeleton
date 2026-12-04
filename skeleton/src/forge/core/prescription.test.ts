import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_AMPLITUDE_DEG, MAX_REPS } from "./defaults.js";
import { hasParseableMovement, resolveAmbiguity, validateGeminiExtraction } from "./prescription.js";
import { clampTargetAmplitude, deriveSafeRange } from "./safe-range.js";
import { AXES } from "./types.js";

const axis = fc.constantFrom(...AXES);
const bounds = { min: 12, max: 45, fallback: 15 };

describe("validateGeminiExtraction", () => {
  it("never throws and returns an error or a parse for any JSON", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (v) => {
        const r = validateGeminiExtraction(v);
        expect("error" in r || hasParseableMovement(r)).toBe(true);
      }),
    );
  });

  it("every accepted movement is inside the hard limits", () => {
    const mv = fc.record({
      axis: fc.oneof(axis, fc.string()),
      amplitudeDeg: fc.oneof(fc.double({ noNaN: false }), fc.array(fc.double(), { maxLength: 3 }), fc.constant(null)),
      reps: fc.oneof(fc.double(), fc.array(fc.integer(), { maxLength: 3 }), fc.constant(null)),
      dwellSeconds: fc.oneof(fc.double(), fc.constant(null)),
    });
    fc.assert(
      fc.property(fc.array(mv, { maxLength: 6 }), (movements) => {
        const r = validateGeminiExtraction({ movements });
        if ("error" in r) return;
        expect(r.movements.length).toBeLessThanOrEqual(3);
        expect(new Set(r.movements.map((m) => m.axis)).size).toBe(r.movements.length);
        for (const m of r.movements) {
          expect(m.amplitudeDeg).toBeGreaterThanOrEqual(12);
          expect(m.amplitudeDeg).toBeLessThanOrEqual(MAX_AMPLITUDE_DEG);
          expect(Number.isInteger(m.reps) && m.reps >= 1 && m.reps <= MAX_REPS).toBe(true);
          expect(m.dwellSeconds).toBeGreaterThanOrEqual(0.5);
          expect(m.dwellSeconds).toBeLessThanOrEqual(10);
        }
      }),
    );
  });

  it("rejects extraction with no usable movement", () => {
    expect(validateGeminiExtraction({ movements: [{ axis: "spin" }] })).toHaveProperty("error");
    expect(validateGeminiExtraction({ movements: [] })).toHaveProperty("error");
    expect(validateGeminiExtraction("nope")).toHaveProperty("error");
  });

  it("leaves out an angle below the game's minimum instead of widening it", () => {
    const r = validateGeminiExtraction({ movements: [{ axis: "yaw", amplitudeDeg: 8 }, { axis: "pitch", amplitudeDeg: 20 }] });
    if ("error" in r) throw new Error(r.error);
    expect(r.movements.map((m) => m.axis)).toEqual(["pitch"]);
    expect(r.ambiguities.some((a) => a.reason.includes("not widened"))).toBe(true);
    expect(validateGeminiExtraction({ movements: [{ axis: "yaw", amplitudeDeg: 8 }] })).toHaveProperty("error");
  });

  it("accepts theme motifs as a string or a list", () => {
    const base = { movements: [{ axis: "yaw", amplitudeDeg: 20, reps: 5 }] };
    const a = validateGeminiExtraction({ ...base, theme: { visualMotifs: ["world map", "compass"] } });
    const b = validateGeminiExtraction({ ...base, theme: { visualMotifs: "globes" } });
    const c = validateGeminiExtraction({ ...base, theme: { visualMotifs: 5 } });
    if ("error" in a || "error" in b || "error" in c) throw new Error("unexpected");
    expect(a.theme.visualMotifs).toBe("world map, compass");
    expect(b.theme.visualMotifs).toBe("globes");
    expect(c.theme.visualMotifs).toBe("gentle candlelit antique motifs");
  });

  it("merges two entries on the same axis conservatively", () => {
    const r = validateGeminiExtraction({ movements: [{ axis: "yaw", amplitudeDeg: 30, reps: 5, dwellSeconds: 4 }, { axis: "yaw", amplitudeDeg: 20, reps: 5, dwellSeconds: 2 }] });
    if ("error" in r) throw new Error(r.error);
    expect(r.movements).toEqual([{ axis: "yaw", amplitudeDeg: 20, reps: 10, dwellSeconds: 2 }]);
  });

  it("uses conservative defaults and says so when fields are missing", () => {
    const r = validateGeminiExtraction({ movements: [{ axis: "yaw" }] });
    if ("error" in r) throw new Error(r.error);
    expect(r.movements[0]).toEqual({ axis: "yaw", amplitudeDeg: 15, reps: 5, dwellSeconds: 3 });
    expect(r.ambiguities.map((n) => n.field)).toEqual(
      expect.arrayContaining(["movements[0].amplitudeDeg", "movements[0].reps", "movements[0].dwellSeconds"]),
    );
  });
});

describe("resolveAmbiguity", () => {
  it("never exceeds the smallest candidate, and notes multiple candidates", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 12, max: 45 }), { minLength: 2, maxLength: 5 }), (c) => {
        const r = resolveAmbiguity("amplitude", c, bounds);
        expect(r.value).toBeLessThanOrEqual(Math.min(...c));
        expect(r.note).not.toBeNull();
      }),
    );
  });
  it("falls back to the default when nothing usable is given", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(fc.string(), fc.constant(null), fc.integer({ max: 0 })), { maxLength: 4 }), (c) => {
        const r = resolveAmbiguity("x", c, bounds);
        expect(r.value).toBe(15);
        expect(r.note).not.toBeNull();
      }),
    );
  });
});

describe("safe range", () => {
  it("contains neutral and bounds clamped targets by the prescribed amplitude", () => {
    const movement = fc.record({
      axis,
      amplitudeDeg: fc.integer({ min: 12, max: 45 }),
      reps: fc.integer({ min: 1, max: 30 }),
      dwellSeconds: fc.integer({ min: 1, max: 10 }),
    });
    fc.assert(
      fc.property(fc.array(movement, { minLength: 1, maxLength: 3 }), fc.double({ min: -500, max: 500, noNaN: true }), axis, (ms, target, ax) => {
        const range = deriveSafeRange(ms);
        for (const [lo, hi] of [[range.minYaw, range.maxYaw], [range.minPitch, range.maxPitch], [range.minRoll, range.maxRoll]] as const) {
          expect(lo).toBeLessThanOrEqual(0);
          expect(hi).toBeGreaterThanOrEqual(0);
        }
        const prescribed = Math.max(0, ...ms.filter((m) => m.axis === ax).map((m) => m.amplitudeDeg));
        expect(Math.abs(clampTargetAmplitude(target, ax, range))).toBeLessThanOrEqual(prescribed);
      }),
    );
  });
});
