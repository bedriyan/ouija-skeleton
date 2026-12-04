// Guards on the head-motion engine behaviour the runtime depends on. These
// failed before two engine fixes (see .kiro/specs/game-runtime/design.md,
// "Engine fixes"), so they must keep passing after the branches merge.
import { describe, expect, it } from "vitest";
import { FakeClock } from "../pose/clock.js";
import { HeadMotionEngine } from "../pose/head-motion.js";
import { FakePoseSource } from "../pose/pose-source.js";
import { geometryFromLandmarks } from "../pose/browser/mediapipe-pose-source.js";

/** A 30 fps camera with jittered frame times and landmark noise, read by the engine's 30 Hz tick. */
function camera(opts: { noiseDeg: number; seconds: number; yawAt: (t: number) => number }): { pausedShare: number; pauses: string[] } {
  const clock = new FakeClock();
  const pose = new FakePoseSource();
  const engine = new HeadMotionEngine({ pose, clock });
  const pauses: string[] = [];
  let paused = false;
  let pausedMs = 0;
  engine.on((e) => {
    if (e.type === "pause") {
      paused = true;
      pauses.push(e.reason);
    }
    if (e.type === "resume") paused = false;
  });
  let seed = 7;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const noise = (): number => (rnd() + rnd() + rnd()) * (2 * opts.noiseDeg) / 1.5;
  let nextFrame = 0;
  const end = opts.seconds * 1000;
  for (let t = 0; t < end; t += 1) {
    if (t >= nextFrame) {
      pose.push(t, { yaw: opts.yawAt(t) + noise(), pitch: noise(), roll: noise() });
      nextFrame += 33 + rnd() * 8;
    }
    if (t % 33 === 0) {
      clock.set(t);
      engine.tick(t);
      if (paused) pausedMs += 33;
    }
  }
  return { pausedShare: pausedMs / end, pauses };
}

describe("engine guards", () => {
  it("gentle movement at camera rate, with landmark noise and repeated samples, never pauses", () => {
    for (const noiseDeg of [0, 1, 2.5, 3.5]) {
      // 25 degrees each way, 4 s period: peak speed about 39 degrees per second.
      const r = camera({ noiseDeg, seconds: 20, yawAt: (t) => 25 * Math.sin((2 * Math.PI * t) / 4000) });
      expect(r.pauses, `noise ${noiseDeg}`).toEqual([]);
    }
  });

  it("a real jerk still pauses", () => {
    const r = camera({ noiseDeg: 1, seconds: 3, yawAt: (t) => (t < 1500 ? 0 : 30) });
    expect(r.pauses).toContain("jerk");
  });

  it("the camera adapter reports a turn to the player's right as positive yaw", () => {
    // Unmirrored image: the player's right eye (landmark 33) is on the image's left,
    // and turning right moves the nose toward the image's left.
    const lm = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5 }));
    lm[33] = { x: 0.4, y: 0.5 };
    lm[263] = { x: 0.6, y: 0.5 };
    lm[1] = { x: 0.47, y: 0.57 };
    lm[152] = { x: 0.5, y: 0.8 };
    lm[10] = { x: 0.5, y: 0.3 };
    expect(geometryFromLandmarks(lm, 640)!.angles.yaw).toBeGreaterThan(10);
    // Tilt toward the right shoulder: the player's right eye drops.
    lm[1] = { x: 0.5, y: 0.57 };
    lm[33] = { x: 0.4, y: 0.54 };
    expect(geometryFromLandmarks(lm, 640)!.angles.roll).toBeGreaterThan(5);
  });
});
