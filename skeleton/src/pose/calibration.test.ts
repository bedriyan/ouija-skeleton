// Feature: head-motion, Property 6: calibration produces a conservative, neutral-inclusive range

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { feedCalibration, finishCalibration, startCalibration } from "./calibration.js";
import { FALLBACK_MAX } from "./types.js";
import type { Axis, PerAxisMax } from "./types.js";
import { sampleStreamArb } from "./generators.js";

const fallback = (axis: Axis): { min: number; max: number } => ({
  min: -FALLBACK_MAX[axis],
  max: FALLBACK_MAX[axis],
});

describe("calibration (Property 6)", () => {
  it("result is neutral-inclusive, normalized, conservative, and falls back per axis", () => {
    fc.assert(
      fc.property(
        sampleStreamArb,
        fc.option(fc.record<PerAxisMax>({ yaw: fc.double({ min: 1, max: 90, noNaN: true }), pitch: fc.double({ min: 1, max: 90, noNaN: true }), roll: fc.double({ min: 1, max: 90, noNaN: true }) }), { nil: undefined }),
        fc.boolean(),
        (stream, prescription, degenerate) => {
          const kept = degenerate ? [] : stream;

          let st = startCalibration(prescription);
          for (const s of kept) st = feedCalibration(st, s);
          const res = finishCalibration(st);
          const r = res.range;

          for (const axis of ["yaw", "pitch", "roll"] as const) {
            const min = r[`min${axis[0]!.toUpperCase()}${axis.slice(1)}` as "minYaw"] as number;
            const max = r[`max${axis[0]!.toUpperCase()}${axis.slice(1)}` as "maxYaw"] as number;
            // 1. Neutral always reachable; 2. normalized.
            expect(min).toBeLessThanOrEqual(0);
            expect(max).toBeGreaterThanOrEqual(0);
            expect(min).toBeLessThanOrEqual(max);
            // 3. Conservative vs prescription.
            const p = prescription?.[axis];
            if (p !== undefined) {
              expect(min).toBeGreaterThanOrEqual(-p);
              expect(max).toBeLessThanOrEqual(p);
            }
            if (degenerate) {
              expect(res.fallbackAxes).toContain(axis);
              if (prescription?.[axis] === undefined) {
                expect(min).toBe(fallback(axis).min);
                expect(max).toBe(fallback(axis).max);
              } else {
                // Capped fallback: at most the prescription magnitude.
                expect(min).toBeGreaterThanOrEqual(-FALLBACK_MAX[axis]);
                expect(max).toBeLessThanOrEqual(FALLBACK_MAX[axis]);
              }
            }
          }

          if (!degenerate && prescription === undefined) {
            // Without a prescription the measured envelope (plus neutral)
            // is fully contained in the result.
            for (const axis of ["yaw", "pitch", "roll"] as const) {
              const vals = kept.map((s) => (s.angles as unknown as Record<Axis, number>)[axis]);
              const lo = Math.min(0, ...vals);
              const hi = Math.max(0, ...vals);
              const min = (r as unknown as Record<string, number>)[`min${axis[0]!.toUpperCase()}${axis.slice(1)}`];
              const max = (r as unknown as Record<string, number>)[`max${axis[0]!.toUpperCase()}${axis.slice(1)}`];
              expect(min).toBeLessThanOrEqual(lo);
              expect(max).toBeGreaterThanOrEqual(hi);
            }
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("unreliable samples are ignored, so a fully unreliable stream falls back", () => {
    fc.assert(
      fc.property(sampleStreamArb, (stream) => {
        let st = startCalibration();
        for (const s of stream) st = feedCalibration(st, { ...s, reliable: false });
        const res = finishCalibration(st);
        expect(res.fallbackAxes).toEqual(["yaw", "pitch", "roll"]);
        expect(res.range).toEqual({
          minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10,
        });
      }),
      { numRuns: 50 },
    );
  });
});
