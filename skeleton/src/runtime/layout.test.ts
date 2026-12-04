import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { clampToSafeRange, type SafeRange } from "../angles.js";
import { angleToTarget, placeTarget } from "../pose/targeting.js";
import {
  BOARD_LIMIT,
  MIN_TARGET_DEG,
  MIN_USABLE_EDGE_DEG,
  anchorsFor,
  focusLevel,
  focusOf,
  rangeFitsRecipe,
  TARGET_FRACTION,
  anglesToBoard,
  prescriptionMax,
  rangeEdge,
  targetsForQuestion,
  usedSides,
  whisperLevel,
  zoneRadiusFor,
  RANGE_HEADROOM,
} from "./layout.js";
import { recipeArb } from "./recipe-generators.js";

const side = (max: number) => fc.double({ min: 0, max, noNaN: true });
const rangeArb: fc.Arbitrary<SafeRange> = fc
  .tuple(side(60), side(60), side(40), side(40), side(30), side(30))
  .map(([a, b, c, d, e, f]) => ({ minYaw: -a, maxYaw: b, minPitch: -c, maxPitch: d, minRoll: -e, maxRoll: f }));

describe("layout", () => {
  it("a 30 degree prescription gives a 30 degree target when the range has room, and 25 gives 25 once the warm-up range has the headroom", () => {
    const wide = { minYaw: -45, maxYaw: 45, minPitch: -30, maxPitch: 30, minRoll: -20, maxRoll: 20 };
    const mk = (deg: number) => ({ schemaVersion: 1 as const, title: "t", theme: { variant: "classic" as const }, dwellSeconds: 1, movements: [{ id: "m", axis: "yaw" as const, angleDeg: deg, reps: 5 }], questions: [{ id: "q", prompt: { text: "p" }, options: [{ id: "a", text: "a", movement: "m", direction: "positive" as const }, { id: "b", text: "b", movement: "m", direction: "negative" as const }], answer: "a" }] });
    const r30 = mk(30);
    expect(targetsForQuestion(r30.questions[0]!, r30, wide, 0.125).placed[0]!.angles.yaw).toBeCloseTo(30, 5);
    const r25 = mk(25);
    const tight = { ...wide, minYaw: -25 * RANGE_HEADROOM, maxYaw: 25 * RANGE_HEADROOM };
    expect(targetsForQuestion(r25.questions[0]!, r25, tight, 0.125).placed[0]!.angles.yaw).toBeCloseTo(25, 5);
  });

  it("property: every placed target is inside the range, at most 80 percent of the edge, never covers neutral, and matches the engine", () => {
    fc.assert(
      fc.property(recipeArb, rangeArb, fc.constantFrom(0, 0.125), (recipe, range, margin) => {
        const byId = new Map(recipe.movements.map((m) => [m.id, m]));
        for (const q of recipe.questions) {
          const t = targetsForQuestion(q, recipe, range, margin);
          expect(t.placed.length + t.unusable.length).toBe(q.options.length);
          for (const [i, p] of t.placed.entries()) {
            expect(clampToSafeRange(p.angles, range)).toEqual(p.angles);
            // The engine's own placement of the spec gives the same target.
            expect(placeTarget(t.specs[i]!, range, margin)).toEqual(p);
            const opt = q.options.find((o) => o.id === p.id)!;
            const mv = byId.get(opt.movement)!;
            const mag = Math.abs(p.angles[mv.axis]);
            expect(mag).toBeGreaterThanOrEqual(MIN_TARGET_DEG);
            expect(mag).toBeLessThanOrEqual(mv.angleDeg + 1e-9);
            const sideEdge = rangeEdge(range, mv.axis, opt.direction);
            if (margin === 0) expect(mag).toBeLessThanOrEqual(TARGET_FRACTION * sideEdge + 1e-9);
            else expect(mag).toBeLessThanOrEqual(sideEdge + 1e-9);
            expect(Math.sign(p.angles[mv.axis])).toBe(opt.direction === "positive" ? 1 : -1);
            expect(p.zoneRadiusDeg).toBeLessThan(mag);
            // Every angle the zone accepts is inside the range.
            const edge = rangeEdge(range, mv.axis, opt.direction);
            expect(mag + p.zoneRadiusDeg).toBeLessThanOrEqual(edge + 1e-9);
          }
          expect(angleToTarget({ yaw: 0, pitch: 0, roll: 0 }, t.placed)).toBeNull();
          for (const o of t.unusable) {
            const mv = byId.get(o.movement)!;
            const edge = rangeEdge(range, mv.axis, o.direction);
            if (edge >= MIN_USABLE_EDGE_DEG) {
              const c = placeTarget({ id: o.id, angles: { yaw: 0, pitch: 0, roll: 0, [mv.axis]: (o.direction === "positive" ? 1 : -1) * Math.min(mv.angleDeg, margin > 0 ? edge : TARGET_FRACTION * edge) } as never, zoneRadiusDeg: 0 }, range, margin);
              expect(Math.abs(c.angles[mv.axis])).toBeLessThan(MIN_TARGET_DEG);
            }
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it("a lopsided range does not put a target next to neutral", () => {
    const recipe = {
      schemaVersion: 1 as const,
      title: "t",
      theme: { variant: "classic" as const },
      dwellSeconds: 1,
      movements: [{ id: "m", axis: "yaw" as const, angleDeg: 30, reps: 1 }],
      questions: [
        {
          id: "q",
          prompt: { text: "x" },
          options: [
            { id: "a", text: "A", movement: "m", direction: "negative" as const },
            { id: "b", text: "B", movement: "m", direction: "positive" as const },
          ],
          answer: "a",
        },
      ],
    };
    const range = { minYaw: -40, maxYaw: 12, minPitch: -10, maxPitch: 10, minRoll: -10, maxRoll: 10 };
    const t = targetsForQuestion(recipe.questions[0]!, recipe, range, 0.2);
    expect(t.unusable.map((o) => o.id)).toEqual(["b"]);
    expect(rangeFitsRecipe(recipe, range, 0.2)).toBe(false);
  });

  it("property: board positions stay inside the board for any head angle", () => {
    const angle = fc.double({ min: -90, max: 90, noNaN: true });
    fc.assert(
      fc.property(fc.record({ yaw: angle, pitch: angle, roll: angle }), rangeArb, (a, range) => {
        const p = anglesToBoard(a, range);
        expect(Math.abs(p.x)).toBeLessThanOrEqual(BOARD_LIMIT);
        expect(Math.abs(p.y)).toBeLessThanOrEqual(BOARD_LIMIT);
      }),
    );
  });

  it("property: the planchette is drawn on an answer spot exactly when the head is on that target", () => {
    fc.assert(
      fc.property(recipeArb, rangeArb, (recipe, range) => {
        for (const q of recipe.questions) {
          const t = targetsForQuestion(q, recipe, range, 0.2);
          const anchors = anchorsFor(t.placed, range);
          for (const p of t.placed) {
            const b = anglesToBoard(p.angles, range, anchors);
            const axis = (["yaw", "pitch", "roll"] as const).find((a) => p.angles[a] !== 0)!;
            if (axis === "yaw") expect(b).toEqual({ x: Math.sign(p.angles.yaw), y: 0 });
            if (axis === "pitch") expect(b).toEqual({ x: 0, y: -Math.sign(p.angles.pitch) });
            if (axis === "roll") expect(Math.hypot(b.x, b.y)).toBeCloseTo(1, 9);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it("neutral is the board centre", () => {
    const range: SafeRange = { minYaw: -20, maxYaw: 20, minPitch: -10, maxPitch: 10, minRoll: -5, maxRoll: 5 };
    expect(anglesToBoard({ yaw: 0, pitch: 0, roll: 0 }, range)).toEqual({ x: 0, y: 0 });
  });

  it("zone radius leaves neutral outside for every allowed target magnitude", () => {
    fc.assert(
      fc.property(fc.double({ min: 0.8 * MIN_USABLE_EDGE_DEG, max: 60, noNaN: true }), (mag) => {
        expect(zoneRadiusFor(mag)).toBeLessThan(mag / 2);
      }),
    );
  });

  it("property: whisper level is within 0..1 and never rises with distance", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 90, noNaN: true }), fc.double({ min: 0, max: 90, noNaN: true }), fc.double({ min: 4, max: 8, noNaN: true }), (a, b, zone) => {
        const [near, far] = a <= b ? [a, b] : [b, a];
        const ln = whisperLevel(near, zone);
        const lf = whisperLevel(far, zone);
        expect(ln).toBeGreaterThanOrEqual(0);
        expect(ln).toBeLessThanOrEqual(1);
        expect(lf).toBeLessThanOrEqual(ln + 1e-12);
      }),
    );
    expect(whisperLevel(40, 5)).toBe(0);
    expect(whisperLevel(3, 5)).toBe(1);
  });

  it("prescription max is 0 for axes with no movement, and used sides are unique", () => {
    fc.assert(
      fc.property(recipeArb, (recipe) => {
        const max = prescriptionMax(recipe);
        for (const axis of ["yaw", "pitch", "roll"] as const) {
          const mine = recipe.movements.filter((m) => m.axis === axis);
          expect(max[axis]).toBe(mine.length === 0 ? 0 : Math.max(...mine.map((m) => m.angleDeg)));
        }
        const sides = usedSides(recipe).map((s) => `${s.axis}:${s.direction}`);
        expect(new Set(sides).size).toBe(sides.length);
      }),
    );
  });

  it("property: focus is never lit at the middle, is full on a target, and grows toward it", () => {
    fc.assert(
      fc.property(recipeArb, rangeArb, fc.double({ min: 0, max: 1, noNaN: true }), (recipe, range, f) => {
        for (const q of recipe.questions) {
          const t = targetsForQuestion(q, recipe, range, 0.2);
          expect(focusOf({ yaw: 0, pitch: 0, roll: 0 }, t.placed)).toBeNull();
          for (const p of t.placed) {
            expect(focusOf(p.angles, t.placed)).toEqual({ id: p.id, level: 1 });
            const part = { yaw: p.angles.yaw * f, pitch: p.angles.pitch * f, roll: p.angles.roll * f };
            const more = { yaw: p.angles.yaw * Math.min(1, f + 0.1), pitch: p.angles.pitch * Math.min(1, f + 0.1), roll: p.angles.roll * Math.min(1, f + 0.1) };
            expect(focusLevel(more, p)).toBeGreaterThanOrEqual(focusLevel(part, p) - 1e-12);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
