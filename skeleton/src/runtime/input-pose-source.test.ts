import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { INPUT_FULL_SCALE, INPUT_MAX_SPEED, InputPoseSource, pointerToAngles, stepToward } from "./input-pose-source.js";
import { DEFAULT_CONFIG } from "../pose/types.js";

describe("input pose source", () => {
  it("property: stepToward never moves more than the step and never overshoots", () => {
    const n = fc.double({ min: -200, max: 200, noNaN: true });
    fc.assert(
      fc.property(n, n, fc.double({ min: 0, max: 50, noNaN: true }), (cur, target, step) => {
        const out = stepToward(cur, target, step);
        expect(Math.abs(out - cur)).toBeLessThanOrEqual(step + 1e-9);
        expect(Math.abs(out - target)).toBeLessThanOrEqual(Math.abs(cur - target) + 1e-9);
      }),
    );
  });

  it("property: pointer angles stay within the full scale for any pointer position", () => {
    fc.assert(
      fc.property(fc.double({ min: -5, max: 6, noNaN: true }), fc.double({ min: -5, max: 6, noNaN: true }), (x, y) => {
        const a = pointerToAngles(x, y);
        expect(Math.abs(a.yaw)).toBeLessThanOrEqual(INPUT_FULL_SCALE.yaw);
        expect(Math.abs(a.pitch)).toBeLessThanOrEqual(INPUT_FULL_SCALE.pitch);
        expect(a.roll).toBe(0);
      }),
    );
  });

  it("property: the virtual head never exceeds its speed limit, whatever the target does", () => {
    const move = fc.record({ dt: fc.integer({ min: 0, max: 400 }), yaw: fc.double({ min: -90, max: 90, noNaN: true }), pitch: fc.double({ min: -90, max: 90, noNaN: true }) });
    fc.assert(
      fc.property(fc.array(move, { minLength: 1, maxLength: 60 }), (moves) => {
        const clock = { t: 0, now() { return this.t; } };
        const src = new InputPoseSource(clock);
        src.step(0);
        let prev = src.latest()!.angles;
        for (const m of moves) {
          clock.t += m.dt;
          src.aimAt({ yaw: m.yaw, pitch: m.pitch, roll: 0 });
          src.step(clock.t);
          const cur = src.latest()!.angles;
          const dt = Math.min(0.1, m.dt / 1000);
          expect(Math.abs(cur.yaw - prev.yaw)).toBeLessThanOrEqual(INPUT_MAX_SPEED * dt + 1e-9);
          expect(Math.abs(cur.pitch - prev.pitch)).toBeLessThanOrEqual(INPUT_MAX_SPEED * dt + 1e-9);
          prev = cur;
        }
      }),
    );
  });

  it("its top speed is under the engine's jerk ceiling", () => {
    expect(INPUT_MAX_SPEED).toBeLessThan(DEFAULT_CONFIG.jerk.velocityDegPerSec);
  });
});
