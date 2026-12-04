// Feature: head-motion, Property 1: clamped targets never exceed the calibrated range
// Feature: head-motion, Property 2: angle-to-target mapping is invariant under distance

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";
import { angleToTarget, canvasScaleForDistance, placeTarget, insideActivationZone } from "./targeting.js";
import { anglesArb, safeRangeArb, targetSpecArb } from "./generators.js";

describe("target placement (Property 1)", () => {
  it("placed targets never exceed the calibrated range, and clamping is idempotent", () => {
    fc.assert(
      fc.property(targetSpecArb, safeRangeArb, (spec, range) => {
        const placed = placeTarget(spec, range);
        expect(placed.angles.yaw).toBeGreaterThanOrEqual(range.minYaw);
        expect(placed.angles.yaw).toBeLessThanOrEqual(range.maxYaw);
        expect(placed.angles.pitch).toBeGreaterThanOrEqual(range.minPitch);
        expect(placed.angles.pitch).toBeLessThanOrEqual(range.maxPitch);
        expect(placed.angles.roll).toBeGreaterThanOrEqual(range.minRoll);
        expect(placed.angles.roll).toBeLessThanOrEqual(range.maxRoll);
        // Idempotent: clamping twice equals clamping once.
        const again = clampToSafeRange(placed.angles, range);
        expect(again).toEqual(placed.angles);
        // And the placement is the closest point in the range:
        // inside specs stay untouched, outside specs clamp to the boundary.
        const clamped = clampToSafeRange(spec.angles, range);
        expect(placed.angles).toEqual(clamped);
      }),
      { numRuns: 200 },
    );
  });
});

describe("distance invariance (Property 2)", () => {
  it("the same angles select the same target regardless of distance data attached to targets", () => {
    fc.assert(
      fc.property(
        anglesArb,
        fc.array(targetSpecArb, { minLength: 0, maxLength: 5 }),
        fc.double({ min: 0.2, max: 3, noNaN: true }),
        fc.double({ min: 0.2, max: 3, noNaN: true }),
        safeRangeArb,
        (angles, specs, d1, d2, range) => {
          const placed = specs.map((s) => placeTarget(s, range));
          // Attach arbitrary per-target distance payloads (rendering data).
          const withD1 = placed.map((t) => ({ ...t, distance: d1 * t.zoneRadiusDeg }));
          const withD2 = placed.map((t) => ({ ...t, distance: d2 + 1 }));
          const a = angleToTarget(angles, withD1);
          const b = angleToTarget(angles, withD2);
          expect(a?.id ?? null).toEqual(b?.id ?? null);
          if (a && b) {
            expect(insideActivationZone(angles, a)).toBe(true);
          }
          // Determinism: same inputs, same output.
          expect(angleToTarget(angles, placed)?.id ?? null).toEqual(angleToTarget(angles, placed)?.id ?? null);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("canvasScaleForDistance only scales rendering, never selection", () => {
    for (const d of [0.2, 0.6, 3, NaN]) {
      const scale = canvasScaleForDistance(d, 0.6);
      expect(scale).toBeGreaterThanOrEqual(0.5);
      expect(scale).toBeLessThanOrEqual(2.5);
    }
  });
});
