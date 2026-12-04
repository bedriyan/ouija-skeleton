import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FakeClock } from "../pose/clock.js";
import { HeadMotionEngine } from "../pose/head-motion.js";
import { FakePoseSource } from "../pose/pose-source.js";
import { ENGINE_MOTION, HINT_DEG_PER_SEC, HINT_WINDOW_MS, SpeedMonitor } from "./motion-tuning.js";

/**
 * A camera at about 30 fps whose frames are processed on a 16.7 ms animation
 * grid (as in the browser), with landmark noise, read by the engine's tick.
 */
function play(opts: { noiseDeg: number; seconds: number; yawAt: (t: number) => number }): { pauses: string[]; maxHintSpeed: number } {
  const clock = new FakeClock();
  const pose = new FakePoseSource();
  const engine = new HeadMotionEngine({ pose, clock, config: ENGINE_MOTION });
  const pauses: string[] = [];
  engine.on((e) => {
    if (e.type === "pause") pauses.push(e.reason);
  });
  const monitor = new SpeedMonitor();
  let maxHintSpeed = 0;
  let seed = 11;
  const rnd = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  let nextVideo = 0;
  for (let t = 0; t < opts.seconds * 1000; t += 16.7) {
    if (t >= nextVideo) {
      nextVideo += 33.3 + rnd() * 6;
      const n = (): number => rnd() * 2 * opts.noiseDeg;
      pose.push(t, { yaw: opts.yawAt(t) + n(), pitch: n(), roll: n() });
    }
    if (Math.round(t) % 33 < 17) {
      clock.set(t);
      engine.tick(t);
    }
    const s = pose.latest();
    if (s) maxHintSpeed = Math.max(maxHintSpeed, monitor.push(s.t, s.angles));
  }
  return { pauses, maxHintSpeed };
}

/** 25 degrees each way; `peak` is the peak speed in degrees per second. */
const swing = (peak: number) => (t: number) => 25 * Math.sin((2 * Math.PI * t) / (((2 * Math.PI * 25) / peak) * 1000));

describe("motion tuning", () => {
  it("ordinary and slightly quick movement with camera noise never pauses", () => {
    for (const noiseDeg of [0.5, 1, 2]) {
      for (const peak of [40, 90, 120]) {
        expect(play({ noiseDeg, seconds: 30, yawAt: swing(peak) }).pauses, `noise ${noiseDeg}, peak ${peak}`).toEqual([]);
      }
    }
  });

  it("a genuinely sudden jerk still pauses", () => {
    expect(play({ noiseDeg: 1, seconds: 3, yawAt: (t) => (t < 1500 ? 0 : 30) }).pauses).toContain("jerk");
    expect(play({ noiseDeg: 1, seconds: 3, yawAt: (t) => (t < 1500 ? 0 : t < 1560 ? ((t - 1500) / 60) * 25 : 25) }).pauses).toContain("jerk");
  });

  it("the hint ignores noise at rest and gentle movement, and notices brisk movement", () => {
    expect(play({ noiseDeg: 3, seconds: 10, yawAt: () => 0 }).maxHintSpeed).toBeLessThan(HINT_DEG_PER_SEC);
    expect(play({ noiseDeg: 2, seconds: 10, yawAt: swing(40) }).maxHintSpeed).toBeLessThan(HINT_DEG_PER_SEC);
    expect(play({ noiseDeg: 2, seconds: 10, yawAt: swing(150) }).maxHintSpeed).toBeGreaterThan(HINT_DEG_PER_SEC);
  });

  it("property: the windowed speed of a steady movement matches its speed", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 200, noNaN: true }), fc.integer({ min: 10, max: 40 }), (v, stepMs) => {
        const m = new SpeedMonitor();
        let s = 0;
        for (let t = 0; t <= 2 * HINT_WINDOW_MS; t += stepMs) s = m.push(t, { yaw: (v * t) / 1000, pitch: 0, roll: 0 });
        expect(s).toBeCloseTo(v, 6);
      }),
    );
    const m = new SpeedMonitor();
    expect(m.push(0, { yaw: 0, pitch: 0, roll: 0 })).toBe(0);
    m.reset();
    expect(m.speed()).toBe(0);
  });
});
