import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SafeRange } from "../angles.js";
import { arcAngle, easeAngles, easeToward, edgeProximity, MAX_STEP_SEC, poseWarmth, sanitizeAngle } from "./easing.js";

const finite = (min: number, max: number) => fc.double({ min, max, noNaN: true });

describe("easeToward", () => {
  it("halves the remaining distance after one half-life", () => {
    expect(easeToward(0, 10, 0.1, 0.1)).toBeCloseTo(5, 6);
  });

  it("gives the same result at any frame rate", () => {
    let fine = 0;
    for (let i = 0; i < 10; i++) fine = easeToward(fine, 30, 0.01, 0.12);
    expect(fine).toBeCloseTo(easeToward(0, 30, 0.1, 0.12), 6);
  });

  it("never overshoots and never moves away from the target", () => {
    fc.assert(
      fc.property(finite(-90, 90), finite(-90, 90), finite(0.001, 1), finite(0.01, 1), (cur, target, dt, hl) => {
        const next = easeToward(cur, target, dt, hl);
        const lo = Math.min(cur, target) - 1e-9;
        const hi = Math.max(cur, target) + 1e-9;
        return next >= lo && next <= hi && Math.abs(next - target) <= Math.abs(cur - target) + 1e-9;
      }),
    );
  });

  it("settles on the target given enough frames", () => {
    let v = -40;
    for (let i = 0; i < 300; i++) v = easeToward(v, 25, 1 / 60, 0.1);
    expect(v).toBeCloseTo(25, 3);
  });

  it("caps one step so a stalled tab does not jump", () => {
    expect(easeToward(0, 10, 60, 0.1)).toBeCloseTo(easeToward(0, 10, MAX_STEP_SEC, 0.1), 9);
    expect(easeToward(0, 10, 60, 0.1)).toBeLessThan(10);
  });

  it("holds still for a zero or non-finite time step, and ignores a non-finite target", () => {
    expect(easeToward(5, 10, 0, 0.1)).toBe(5);
    expect(easeToward(5, 10, Number.NaN, 0.1)).toBe(5);
    expect(easeToward(5, Number.NaN, 0.1, 0.1)).toBe(5);
    expect(easeToward(5, Number.POSITIVE_INFINITY, 0.1, 0.1)).toBe(5);
  });

  it("snaps when the half-life is zero (reduced-motion style)", () => {
    expect(easeToward(0, 10, 0.016, 0)).toBe(10);
  });

  it("recovers from a bad current value", () => {
    expect(easeToward(Number.NaN, 7, 0.016, 0.1)).toBe(7);
    expect(easeToward(Number.NaN, Number.NaN, 0.016, 0.1)).toBe(0);
  });
});

describe("easeAngles", () => {
  it("eases each axis on its own", () => {
    const r = easeAngles({ yaw: 0, pitch: 0, roll: 0 }, { yaw: 10, pitch: -20, roll: 4 }, 0.1, 0.1);
    expect(r.yaw).toBeCloseTo(5, 6);
    expect(r.pitch).toBeCloseTo(-10, 6);
    expect(r.roll).toBeCloseTo(2, 6);
  });
});

describe("sanitizeAngle", () => {
  it("clamps to the ±90 convention and replaces non-finite values", () => {
    expect(sanitizeAngle(120, 0)).toBe(90);
    expect(sanitizeAngle(-120, 0)).toBe(-90);
    expect(sanitizeAngle(Number.NaN, 12)).toBe(12);
    expect(sanitizeAngle(33, 0)).toBe(33);
  });
});

describe("edgeProximity", () => {
  it("is 0 at neutral and well inside, 1 at and past the limit", () => {
    expect(edgeProximity(0, -40, 40)).toBe(0);
    expect(edgeProximity(20, -40, 40)).toBe(0);
    expect(edgeProximity(40, -40, 40)).toBe(1);
    expect(edgeProximity(55, -40, 40)).toBe(1);
    expect(edgeProximity(-40, -40, 40)).toBe(1);
  });

  it("starts warming before the limit, rising smoothly", () => {
    const a = edgeProximity(28, -40, 40);
    const b = edgeProximity(34, -40, 40);
    const c = edgeProximity(39, -40, 40);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(c).toBeLessThan(1);
  });

  it("measures each side against its own limit", () => {
    expect(edgeProximity(-18, -20, 40)).toBeGreaterThan(0.5);
    expect(edgeProximity(18, -20, 40)).toBe(0);
  });

  it("treats a side with no room as at the limit once the head leaves neutral", () => {
    expect(edgeProximity(1, -20, 0)).toBe(1);
    expect(edgeProximity(0, -20, 0)).toBe(0);
  });

  it("ignores non-finite input", () => {
    expect(edgeProximity(Number.NaN, -40, 40)).toBe(0);
  });

  it("stays within 0..1", () => {
    fc.assert(
      fc.property(finite(-90, 90), finite(-90, 0), finite(0, 90), (v, lo, hi) => {
        const p = edgeProximity(v, lo, hi);
        return p >= 0 && p <= 1;
      }),
    );
  });
});

describe("poseWarmth", () => {
  const range: SafeRange = { minYaw: -40, maxYaw: 40, minPitch: -25, maxPitch: 25, minRoll: -20, maxRoll: 20 };

  it("is the nearest edge over the three axes", () => {
    expect(poseWarmth({ yaw: 0, pitch: 0, roll: 0 }, range)).toBe(0);
    expect(poseWarmth({ yaw: 10, pitch: 24, roll: 0 }, range)).toBeGreaterThan(0.9);
    expect(poseWarmth({ yaw: 10, pitch: 0, roll: -19 }, range)).toBeGreaterThan(0.9);
  });
});

describe("arcAngle", () => {
  it("puts neutral at the top for roll, the bottom for yaw and the right for pitch", () => {
    expect(arcAngle("roll", 0)).toBeCloseTo(-Math.PI / 2, 9);
    expect(arcAngle("yaw", 0)).toBeCloseTo(Math.PI / 2, 9);
    expect(arcAngle("pitch", 0)).toBeCloseTo(0, 9);
  });

  it("moves the marker the way the bust moves on screen", () => {
    // Canvas angles run clockwise with y down. Roll right = clockwise at the top.
    expect(arcAngle("roll", 20)).toBeGreaterThan(arcAngle("roll", 0));
    // Yaw right = toward +x at the bottom = counter-clockwise.
    expect(Math.cos(arcAngle("yaw", 30))).toBeGreaterThan(0);
    // Pitch up = toward -y on screen.
    expect(Math.sin(arcAngle("pitch", 20))).toBeLessThan(0);
  });
});
