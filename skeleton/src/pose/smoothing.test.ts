// Feature: head-motion, Property 3: the smoothed output never leaves the range of the raw input

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSmoothing, smooth } from "./smoothing.js";
import { angleArb, sampleStreamArb } from "./generators.js";
import type { HeadAngles } from "../angles.js";

const WINDOW_MS = 250;
const CFG = { windowMs: WINDOW_MS, oneEuro: { minCutoff: 1.0, beta: 0.1 } };

describe("smoothing envelope (Property 3)", () => {
  it("every smoothed axis lies within the raw window min/max, including the current sample", () => {
    fc.assert(
      fc.property(sampleStreamArb, (stream) => {
        const st = createSmoothing(CFG);
        const history: { t: number; angles: HeadAngles }[] = [];
        for (const s of stream) {
          const out = smooth(st, s);
          history.push({ t: s.t, angles: s.angles });
          // Oracle: raw window bounds per axis over the trailing window.
          const inWindow = history.filter((h) => h.t >= s.t - WINDOW_MS);
          for (const axis of ["yaw", "pitch", "roll"] as const) {
            const vals = inWindow.map((h) => h.angles[axis]);
            const min = Math.min(...vals);
            const max = Math.max(...vals);
            expect(out[axis]).toBeGreaterThanOrEqual(min - 1e-9);
            expect(out[axis]).toBeLessThanOrEqual(max + 1e-9);
          }
        }
      }),
      { numRuns: 150 },
    );
  });

  it("a constant input stream yields the constant (filter is a no-op at steady state)", () => {
    fc.assert(
      fc.property(angleArb, angleArb, angleArb, (a, b, c) => {
        const st = createSmoothing(CFG);
        let t = 0;
        let out: HeadAngles | null = null;
        for (let i = 0; i < 50; i++) {
          t += 33;
          out = smooth(st, { t, angles: { yaw: a, pitch: b, roll: c }, faceSpread: 0.1, reliable: true });
        }
        expect(out).toEqual({ yaw: a, pitch: b, roll: c });
      }),
      { numRuns: 100 },
    );
  });
});
