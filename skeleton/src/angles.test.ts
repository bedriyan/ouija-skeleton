import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { clampToSafeRange, type HeadAngles, type SafeRange } from "./angles.js";

const safeRangeArb: fc.Arbitrary<SafeRange> = fc
  .record({
    minYaw: fc.integer({ min: -90, max: 0 }),
    maxYaw: fc.integer({ min: 0, max: 90 }),
    minPitch: fc.integer({ min: -90, max: 0 }),
    maxPitch: fc.integer({ min: 0, max: 90 }),
    minRoll: fc.integer({ min: -90, max: 0 }),
    maxRoll: fc.integer({ min: 0, max: 90 }),
  })
  .filter((r) => r.minYaw <= 0 && r.maxYaw >= 0);

const anglesArb: fc.Arbitrary<HeadAngles> = fc.record({
  yaw: fc.integer({ min: -180, max: 180 }),
  pitch: fc.integer({ min: -180, max: 180 }),
  roll: fc.integer({ min: -180, max: 180 }),
});

describe("clampToSafeRange", () => {
  it("always returns angles within the calibrated range", () => {
    fc.assert(
      fc.property(anglesArb, safeRangeArb, (angles, range) => {
        const clamped = clampToSafeRange(angles, range);
        expect(clamped.yaw).toBeGreaterThanOrEqual(range.minYaw);
        expect(clamped.yaw).toBeLessThanOrEqual(range.maxYaw);
        expect(clamped.pitch).toBeGreaterThanOrEqual(range.minPitch);
        expect(clamped.pitch).toBeLessThanOrEqual(range.maxPitch);
        expect(clamped.roll).toBeGreaterThanOrEqual(range.minRoll);
        expect(clamped.roll).toBeLessThanOrEqual(range.maxRoll);
      }),
    );
  });

  it("is the identity for angles already inside the range", () => {
    fc.assert(
      fc.property(safeRangeArb, (range) => {
        const inside: HeadAngles = {
          yaw: Math.round((range.minYaw + range.maxYaw) / 2),
          pitch: Math.round((range.minPitch + range.maxPitch) / 2),
          roll: Math.round((range.minRoll + range.maxRoll) / 2),
        };
        expect(clampToSafeRange(inside, range)).toEqual(inside);
      }),
    );
  });
});
