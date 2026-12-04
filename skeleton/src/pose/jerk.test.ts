// Feature: head-motion, Property 5: the jerk detector never misses a step change above the threshold

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createJerk, feedJerk, type JerkState } from "./jerk.js";
import type { HeadAngles } from "../angles.js";
import type { SmoothedSample } from "./types.js";

const CFG = { velocityDegPerSec: 120, jerkDegPerSec2: 5000, neutralDeg: 5, resumeMs: 1000 };

function sample(t: number, angles: HeadAngles): SmoothedSample {
  return { t, angles, distanceEstimate: 0.6 };
}

describe("jerk detector (Property 5)", () => {
  it("a step change above the velocity threshold always pauses; one below never does", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.001, max: 0.5, noNaN: true }),
        fc.double({ min: 0, max: 90, noNaN: true }),
        fc.double({ min: 0, max: 90, noNaN: true }),
        fc.boolean(),
        (dtSec, base, delta, positive) => {
          const step = delta;
          const above = step > CFG.velocityDegPerSec * dtSec;
          const a: HeadAngles = { yaw: base, pitch: base, roll: 0 };
          const b: HeadAngles = {
            yaw: positive ? base + step : base - step,
            pitch: base,
            roll: 0,
          };
          const st = createJerk(CFG);
          feedJerk(st, sample(0, a));
          const out = feedJerk(st, sample(dtSec * 1000, b));
          expect(out.pause).toBe(above);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("streams with all deltas below the threshold raise no spurious pause", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: -45, max: 45, noNaN: true }), { minLength: 3, maxLength: 40 }),
        (deltas) => {
          const st = createJerk(CFG);
          let angles: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
          let t = 0;
          feedJerk(st, sample(t, angles));
          for (const d of deltas) {
            t += 40; // 25 Hz, dt = 40 ms
            // Cap delta so velocity stays well under threshold.
            const capped = Math.max(-0.5 * CFG.velocityDegPerSec * 0.04, Math.min(0.5 * CFG.velocityDegPerSec * 0.04, d));
            angles = { yaw: angles.yaw + capped, pitch: 0, roll: 0 };
            const out = feedJerk(st, sample(t, angles));
            expect(out.pause).toBe(false);
          }
        },
      ),
      { numRuns: 150 },
    );
  });

  it("resume becomes eligible only near neutral after a continuous slow second", () => {
    fc.assert(
      fc.property(fc.double({ min: 5.01, max: 40, noNaN: true }), (offAxis) => {
        // Away from neutral, slow: never eligible, even after a long slow run.
        const stA = createJerk(CFG);
        feedJerk(stA, sample(0, { yaw: offAxis, pitch: 0, roll: 0 }));
        for (let t = 40; t <= 2000; t += 40) {
          const out = feedJerk(stA, sample(t, { yaw: offAxis, pitch: 0, roll: 0 }));
          expect(out.resumeEligible).toBe(false);
        }
        // Near neutral, slow: eligible exactly from resumeMs onward.
        const stB = createJerk(CFG);
        feedJerk(stB, sample(0, { yaw: 0, pitch: 0, roll: 0 }));
        let firstEligible: number | null = null;
        for (let t = 40; t <= 2000; t += 40) {
          const out = feedJerk(stB, sample(t, { yaw: 1, pitch: 0, roll: 0 }));
          if (out.resumeEligible && firstEligible === null) firstEligible = t;
        }
        expect(firstEligible).toBe(1000); // first tick at which slowForMs >= 1000
      }),
      { numRuns: 30 },
    );
  });
});
