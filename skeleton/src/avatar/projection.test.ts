import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { BUST, BUST_PARTS } from "./bust-model.js";
import { dotStyle, projectBust, rotationMatrix, STRIDE } from "./projection.js";

const SIZE = 200;
const NEUTRAL = { yaw: 0, pitch: 0, roll: 0 };

function project(angles: { yaw: number; pitch: number; roll: number }): Float32Array {
  const out = new Float32Array(BUST.count * STRIDE);
  projectBust(BUST, angles, { size: SIZE }, out);
  return out;
}

/** Index of the nose tip: the nose point with the largest z. */
function noseTip(): number {
  let best = BUST_PARTS.nose[0];
  for (let i = BUST_PARTS.nose[0]; i < BUST_PARTS.nose[1]; i++) {
    if (BUST.positions[i * 3 + 2]! > BUST.positions[best * 3 + 2]!) best = i;
  }
  return best;
}

/** Index of the crown: the skull point with the largest y. */
function crown(): number {
  let best = BUST_PARTS.skull[0];
  for (let i = BUST_PARTS.skull[0]; i < BUST_PARTS.skull[1]; i++) {
    if (BUST.positions[i * 3 + 1]! > BUST.positions[best * 3 + 1]!) best = i;
  }
  return best;
}

describe("bust model", () => {
  it("is a few hundred points with a nose, two ears and a neck", () => {
    expect(BUST.count).toBeGreaterThanOrEqual(250);
    expect(BUST.count).toBeLessThanOrEqual(500);
    expect(BUST_PARTS.nose[1] - BUST_PARTS.nose[0]).toBeGreaterThan(0);
    expect(BUST_PARTS.ears[1] - BUST_PARTS.ears[0]).toBe(24);
    expect(BUST_PARTS.neck[1] - BUST_PARTS.neck[0]).toBeGreaterThan(40);
  });

  it("has finite coordinates, unit normals and follow weights in 0..1", () => {
    for (let i = 0; i < BUST.count; i++) {
      for (let k = 0; k < 3; k++) expect(Number.isFinite(BUST.positions[i * 3 + k])).toBe(true);
      expect(Math.hypot(BUST.normals[i * 3]!, BUST.normals[i * 3 + 1]!, BUST.normals[i * 3 + 2]!)).toBeCloseTo(1, 4);
      expect(BUST.follow[i]!).toBeGreaterThanOrEqual(0);
      expect(BUST.follow[i]!).toBeLessThanOrEqual(1);
    }
  });

  it("is left-right symmetric enough to look like a head (ears on both sides)", () => {
    let left = 0;
    let right = 0;
    for (let i = BUST_PARTS.ears[0]; i < BUST_PARTS.ears[1]; i++) {
      if (BUST.positions[i * 3]! < 0) left++;
      else right++;
    }
    expect(left).toBe(right);
  });
});

describe("rotationMatrix", () => {
  it("is the identity at neutral", () => {
    const m = rotationMatrix(NEUTRAL) as Float32Array;
    [1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => expect(m[i]!).toBeCloseTo(v, 6));
  });

  it("preserves lengths for any angles", () => {
    fc.assert(
      fc.property(fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -90, max: 90, noNaN: true }), (yaw, pitch, roll) => {
        const m = rotationMatrix({ yaw, pitch, roll }) as Float32Array;
        const v = [0.3, -0.7, 0.5];
        const x = m[0]! * v[0]! + m[1]! * v[1]! + m[2]! * v[2]!;
        const y = m[3]! * v[0]! + m[4]! * v[1]! + m[5]! * v[2]!;
        const z = m[6]! * v[0]! + m[7]! * v[1]! + m[8]! * v[2]!;
        expect(Math.hypot(x, y, z)).toBeCloseTo(Math.hypot(...(v as [number, number, number])), 4);
      }),
    );
  });
});

describe("projectBust", () => {
  const nose = noseTip();
  const top = crown();

  it("puts the nose on the vertical centre line, and nearest to the viewer, at neutral", () => {
    const out = project(NEUTRAL);
    expect(out[nose * STRIDE]!).toBeCloseTo(SIZE / 2, 3);
    const depths = Array.from({ length: BUST.count }, (_, i) => out[i * STRIDE + 2]!);
    expect(out[nose * STRIDE + 2]!).toBeGreaterThanOrEqual(Math.max(...depths) - 0.02);
  });

  it("turns the nose toward screen right for positive yaw and left for negative", () => {
    const right = project({ yaw: 30, pitch: 0, roll: 0 })[nose * STRIDE]!;
    const left = project({ yaw: -30, pitch: 0, roll: 0 })[nose * STRIDE]!;
    expect(right).toBeGreaterThan(SIZE / 2 + 10);
    expect(left).toBeLessThan(SIZE / 2 - 10);
    expect(right - SIZE / 2).toBeCloseTo(SIZE / 2 - left, 3);
  });

  it("lifts the nose up the screen for positive pitch (chin up)", () => {
    const base = project(NEUTRAL)[nose * STRIDE + 1]!;
    expect(project({ yaw: 0, pitch: 25, roll: 0 })[nose * STRIDE + 1]!).toBeLessThan(base - 5);
    expect(project({ yaw: 0, pitch: -25, roll: 0 })[nose * STRIDE + 1]!).toBeGreaterThan(base + 5);
  });

  it("tilts the top of the head toward screen right for positive roll", () => {
    expect(project({ yaw: 0, pitch: 0, roll: 20 })[top * STRIDE]!).toBeGreaterThan(SIZE / 2 + 10);
    expect(project({ yaw: 0, pitch: 0, roll: -20 })[top * STRIDE]!).toBeLessThan(SIZE / 2 - 10);
  });

  it("makes the dots that turn toward the viewer nearer and the far side dimmer", () => {
    const front = project(NEUTRAL)[nose * STRIDE + 2]!;
    const turned = project({ yaw: 70, pitch: 0, roll: 0 })[nose * STRIDE + 2]!;
    expect(turned).toBeLessThan(front);
  });

  it("keeps the neck partly and the shoulders not at all with the head", () => {
    const neutral = project(NEUTRAL);
    const turned = project({ yaw: 40, pitch: 0, roll: 0 });
    const shoulder = BUST_PARTS.shoulders[0];
    expect(turned[shoulder * STRIDE]!).toBeCloseTo(neutral[shoulder * STRIDE]!, 4);
    const neckTop = BUST_PARTS.neck[0];
    expect(Math.abs(turned[nose * STRIDE]! - neutral[nose * STRIDE]!)).toBeGreaterThan(Math.abs(turned[neckTop * STRIDE]! - neutral[neckTop * STRIDE]!));
  });

  it("is deterministic and allocation-free in its output (same input, same numbers)", () => {
    const a = project({ yaw: 12, pitch: -7, roll: 3 });
    const b = project({ yaw: 12, pitch: -7, roll: 3 });
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("stays finite and on the canvas for any angles in the allowed range", () => {
    fc.assert(
      fc.property(fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -90, max: 90, noNaN: true }), (yaw, pitch, roll) => {
        const out = project({ yaw, pitch, roll });
        for (let i = 0; i < BUST.count; i++) {
          const x = out[i * STRIDE]!;
          const y = out[i * STRIDE + 1]!;
          const d = out[i * STRIDE + 2]!;
          const l = out[i * STRIDE + 3]!;
          if (![x, y, d, l].every(Number.isFinite)) return false;
          if (x < 0 || x > SIZE || y < 0 || y > SIZE) return false;
          if (d < 0 || d > 1 || l < 0) return false;
        }
        return true;
      }),
    );
  });
});

describe("dotStyle", () => {
  it("makes nearer dots brighter and bigger", () => {
    const far = dotStyle(0.1, 0.5, 190);
    const near = dotStyle(0.9, 0.5, 190);
    expect(near.alpha).toBeGreaterThan(far.alpha);
    expect(near.radius).toBeGreaterThan(far.radius);
  });

  it("is lit more on lit faces, and stays within 0..1", () => {
    expect(dotStyle(0.5, 1, 190).alpha).toBeGreaterThan(dotStyle(0.5, 0, 190).alpha);
    for (const d of [-1, 0, 0.5, 1, 2]) {
      const s = dotStyle(d, d, 190);
      expect(s.alpha).toBeGreaterThanOrEqual(0);
      expect(s.alpha).toBeLessThanOrEqual(1);
    }
  });

  it("scales the dot radius with the canvas size", () => {
    expect(dotStyle(0.5, 0.5, 380).radius).toBeCloseTo(dotStyle(0.5, 0.5, 190).radius * 2, 6);
  });
});
