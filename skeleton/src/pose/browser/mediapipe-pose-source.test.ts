// Feature: head-motion: landmark-fixture test for the adapter's angle math.
// The MediaPipe runtime itself needs a real camera and is exercised manually.

import { describe, expect, it } from "vitest";
import { geometryFromLandmarks } from "./mediapipe-pose-source.js";
import { distanceFromSpread } from "../pose-source.js";

// Hand-built normalized landmarks (MediaPipe FaceMesh indices) in an
// unmirrored camera image: 33 = the player's right eye outer corner (on the
// image's left), 263 = the player's left eye outer corner (image right),
// 1 = nose tip, 152 = chin, 10 = forehead.
function face(opts: {
  eyeDy?: number;
  noseX?: number;
  noseY?: number;
}): ReturnType<typeof geometryFromLandmarks> {
  const l = { x: 0.4, y: 0.5 }; // landmark 33, image left
  const r = { x: 0.6, y: 0.5 + (opts.eyeDy ?? 0) }; // landmark 263, image right
  const n = { x: 0.5 + (opts.noseX ?? 0), y: 0.5 + (opts.noseY ?? 0.07) }; // nose, rest drop 0.35*0.2=0.07
  const chin = { x: 0.5, y: 0.8 };
  const forehead = { x: 0.5, y: 0.3 };
  // Dense landmark array: geometryFromLandmarks indexes by MediaPipe id.
  const lm: Array<{ x: number; y: number }> = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
  lm[10] = forehead;
  lm[33] = l;
  lm[152] = chin;
  lm[263] = r;
  lm[1] = n;
  return geometryFromLandmarks(lm, 640);
}

describe("adapter angle math", () => {
  it("a level, centered face yields ~neutral angles", () => {
    const g = face({});
    expect(g).not.toBeNull();
    expect(g!.angles.yaw).toBeCloseTo(0, 5);
    expect(g!.angles.pitch).toBeCloseTo(0, 5);
    expect(g!.angles.roll).toBeCloseTo(0, 5);
  });

  it("nose shifted toward the image's left (the player's right) → positive yaw (head turned right)", () => {
    const g = face({ noseX: -0.03 })!; // 0.15 interoculars toward image left
    expect(g.angles.yaw).toBeGreaterThan(10);
    expect(g.angles.pitch).toBeCloseTo(0, 5);
    expect(face({ noseX: 0.03 })!.angles.yaw).toBeLessThan(-10);
  });

  it("head tilted toward the right shoulder (player's right eye lower, so image-right eye higher) → positive roll", () => {
    const g = face({ eyeDy: -0.04 })!; // tan⁻¹(0.04/0.2) ≈ 11.3°
    expect(g.angles.roll).toBeGreaterThan(5);
    expect(g.angles.roll).toBeLessThan(20);
  });

  it("nose riding high → chin up → positive pitch", () => {
    const g = face({ noseY: 0.03 })!; // drop 0.15 vs bias 0.35
    expect(g.angles.pitch).toBeGreaterThan(10);
    const down = face({ noseY: 0.11 })!; // drop 0.55
    expect(down.angles.pitch).toBeLessThan(-10);
  });

  it("faceSpread feeds the distance mapping (close face → short distance)", () => {
    const g = face({})!;
    expect(g.faceSpread).toBeCloseTo(0.2, 9);
    expect(distanceFromSpread(g.faceSpread, 0.6)).toBeCloseTo(0.3, 9);
  });
});
