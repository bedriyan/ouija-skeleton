// Regression properties from the safety-reviewer report
// (.kiro/specs/head-motion/safety-review.md). Each property was written first
// and failed against the code on main before the fix.
//
//   F1/F2  a target's activation zone never extends past the range, and the
//          hold happens comfortably inside it (not in the edge-warning band)
//   F3     a jerk pause is not released early after a data gap
//   F4     a player's Pause and a safety pause do not release each other
//   F8     a manual pause does not bank dwell time
//   F5     non-finite pose data pauses and never poisons later samples

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SafeRange } from "../angles.js";
import { FakeClock } from "./clock.js";
import { edgeBands, inEdgeBand } from "./edge-warning.js";
import { HeadMotionEngine } from "./head-motion.js";
import { FakePoseSource } from "./pose-source.js";
import { placeTarget } from "./targeting.js";
import { targetSpecArb } from "./generators.js";
import type { HeadMotionEvent } from "./types.js";

type Angles = { yaw: number; pitch: number; roll: number };
const NEUTRAL: Angles = { yaw: 0, pitch: 0, roll: 0 };
const EDGE_FRACTION = 0.1;
const EPS = 1e-9;

/** Realistic calibrated ranges: at least 5 degrees each way on every axis. */
const wideAxis = fc.record({
  min: fc.double({ min: -90, max: -5, noNaN: true }),
  max: fc.double({ min: 5, max: 90, noNaN: true }),
});
const rangeArb: fc.Arbitrary<SafeRange> = fc
  .record({ yaw: wideAxis, pitch: wideAxis, roll: wideAxis })
  .map((r) => ({
    minYaw: r.yaw.min, maxYaw: r.yaw.max,
    minPitch: r.pitch.min, maxPitch: r.pitch.max,
    minRoll: r.roll.min, maxRoll: r.roll.max,
  }));

function neutralOutsideBands(b: ReturnType<typeof edgeBands>): boolean {
  return b.minYaw < 0 && b.maxYaw > 0 && b.minPitch < 0 && b.maxPitch > 0 && b.minRoll < 0 && b.maxRoll > 0;
}

describe("F1/F2: zones stay inside the range, holds stay out of the edge band", () => {
  it("the whole activation zone lies inside the calibrated range (no margin)", () => {
    fc.assert(
      fc.property(targetSpecArb, rangeArb, (spec, range) => {
        const p = placeTarget(spec, range);
        const r = p.zoneRadiusDeg;
        expect(p.angles.yaw - r).toBeGreaterThanOrEqual(range.minYaw - EPS);
        expect(p.angles.yaw + r).toBeLessThanOrEqual(range.maxYaw + EPS);
        expect(p.angles.pitch - r).toBeGreaterThanOrEqual(range.minPitch - EPS);
        expect(p.angles.pitch + r).toBeLessThanOrEqual(range.maxPitch + EPS);
        expect(p.angles.roll - r).toBeGreaterThanOrEqual(range.minRoll - EPS);
        expect(p.angles.roll + r).toBeLessThanOrEqual(range.maxRoll + EPS);
        expect(r).toBeGreaterThanOrEqual(0);
        if (!Number.isNaN(spec.zoneRadiusDeg)) expect(r).toBeLessThanOrEqual(spec.zoneRadiusDeg);
      }),
      { numRuns: 300 },
    );
  });

  it("with the engine's margin, the target and its zone sit inside the warning band's inner edge", () => {
    fc.assert(
      fc.property(targetSpecArb, rangeArb, (spec, range) => {
        const bands = edgeBands(range, EDGE_FRACTION);
        // Neutral must stay reachable, so a range hugging one side of 0 puts
        // neutral itself in a band; that case is covered by the next test.
        fc.pre(neutralOutsideBands(bands));
        const p = placeTarget(spec, range, 2 * EDGE_FRACTION);
        expect(inEdgeBand(p.angles, bands)).toBeNull();
        const r = p.zoneRadiusDeg;
        expect(p.angles.yaw - r).toBeGreaterThanOrEqual(bands.minYaw - EPS);
        expect(p.angles.yaw + r).toBeLessThanOrEqual(bands.maxYaw + EPS);
        expect(p.angles.pitch - r).toBeGreaterThanOrEqual(bands.minPitch - EPS);
        expect(p.angles.pitch + r).toBeLessThanOrEqual(bands.maxPitch + EPS);
        expect(p.angles.roll - r).toBeGreaterThanOrEqual(bands.minRoll - EPS);
        expect(p.angles.roll + r).toBeLessThanOrEqual(bands.maxRoll + EPS);
      }),
      { numRuns: 300 },
    );
  });

  it("neutral stays reachable and placed even when the range hugs one side of 0", () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 40, noNaN: true }), fc.double({ min: 0, max: 40, noNaN: true }), (a, b) => {
        const range: SafeRange = {
          minYaw: -a, maxYaw: b, minPitch: -a, maxPitch: b, minRoll: -a, maxRoll: b,
        };
        const p = placeTarget(
          { id: "rest", angles: NEUTRAL, zoneRadiusDeg: 6 },
          range,
          2 * EDGE_FRACTION,
        );
        expect(p.angles).toEqual(NEUTRAL);
      }),
    );
  });
});

// ---- engine-level harness ------------------------------------------------

interface Ctx {
  engine: HeadMotionEngine;
  pose: FakePoseSource;
  clock: FakeClock;
  log: Array<{ t: number; e: HeadMotionEvent }>;
  t: number;
}

function makeCtx(): Ctx {
  const pose = new FakePoseSource();
  const clock = new FakeClock();
  const engine = new HeadMotionEngine({ pose, clock, config: { dwellMs: 1000, stalenessMs: 500 } });
  const ctx: Ctx = { engine, pose, clock, log: [], t: 0 };
  engine.on((e) => ctx.log.push({ t: ctx.t, e }));
  return ctx;
}

function step(ctx: Ctx, angles: Angles, dtMs = 100, reliable = true): void {
  ctx.t += dtMs;
  ctx.clock.set(ctx.t);
  ctx.pose.push(ctx.t, angles, 0.1, reliable);
  ctx.engine.tick(ctx.clock.now());
}

/** Advance time and tick without a new sample (the camera went quiet). */
function silence(ctx: Ctx, ms: number, dtMs = 100): void {
  for (let spent = 0; spent < ms; spent += dtMs) {
    ctx.t += dtMs;
    ctx.clock.set(ctx.t);
    ctx.engine.tick(ctx.clock.now());
  }
}

function ramp(from: number, to: number, steps: number): number[] {
  return Array.from({ length: steps }, (_, i) => from + ((to - from) * i) / (steps - 1));
}

function calibrate(ctx: Ctx): void {
  ctx.engine.startCalibration();
  step(ctx, NEUTRAL);
  for (const yaw of ramp(0, -30, 4)) step(ctx, { yaw, pitch: 0, roll: 0 });
  for (const yaw of ramp(-30, 30, 7)) step(ctx, { yaw, pitch: 0, roll: 0 });
  for (const yaw of ramp(30, 0, 4)) step(ctx, { yaw, pitch: 0, roll: 0 });
  for (const pitch of ramp(0, 20, 3)) step(ctx, { yaw: 0, pitch, roll: 0 });
  for (const pitch of ramp(20, -20, 5)) step(ctx, { yaw: 0, pitch, roll: 0 });
  for (const pitch of ramp(-20, 0, 3)) step(ctx, { yaw: 0, pitch, roll: 0 });
  for (const roll of ramp(0, 10, 2)) step(ctx, { yaw: 0, pitch: 0, roll });
  for (const roll of ramp(10, -10, 3)) step(ctx, { yaw: 0, pitch: 0, roll });
  for (const roll of ramp(-10, 0, 2)) step(ctx, { yaw: 0, pitch: 0, roll });
  step(ctx, NEUTRAL);
  ctx.engine.finishCalibration();
}

const types = (ctx: Ctx, type: HeadMotionEvent["type"]): Array<{ t: number; e: HeadMotionEvent }> =>
  ctx.log.filter((x) => x.e.type === type);

describe("F1: through the engine, no selection with the head past the limit", () => {
  it("a limit-clamped target is never selected while the head is outside the range", () => {
    fc.assert(
      fc.property(fc.double({ min: 31, max: 60, noNaN: true }), fc.double({ min: 2, max: 20, noNaN: true }), (headYaw, zone) => {
        const ctx = makeCtx();
        calibrate(ctx); // yaw range is +/-30
        ctx.engine.setTargets([{ id: "edge", angles: { yaw: 90, pitch: 0, roll: 0 }, zoneRadiusDeg: zone }]);
        // Gentle ramp (<= 40 deg/s) past the limit, then a long hold.
        const from = 0;
        const steps = Math.ceil(headYaw / 4);
        for (const yaw of ramp(from, headYaw, steps + 1)) step(ctx, { yaw, pitch: 0, roll: 0 }, 100);
        for (let i = 0; i < 40; i++) step(ctx, { yaw: headYaw, pitch: 0, roll: 0 });
        expect(types(ctx, "target-selected")).toHaveLength(0);
      }),
      { numRuns: 40 },
    );
  });
});

describe("F3: a jerk pause is not released early after a data gap", () => {
  it("resume needs 1 continuous second of fresh, slow, near-neutral samples", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("stale", "unreliable"),
        fc.integer({ min: 6, max: 40 }),
        fc.double({ min: 40, max: 85, noNaN: true }),
        (kind, gapTicks, jump) => {
          const ctx = makeCtx();
          for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
          step(ctx, { yaw: jump, pitch: 0, roll: 0 }); // 100 ms step: far over the velocity limit
          expect(types(ctx, "pause").some((x) => (x.e as { reason: string }).reason === "jerk")).toBe(true);

          if (kind === "stale") silence(ctx, gapTicks * 100);
          else for (let i = 0; i < gapTicks; i++) step(ctx, { yaw: jump, pitch: 0, roll: 0 }, 100, false);

          const firstFresh = ctx.t + 100;
          for (let i = 0; i < 30; i++) step(ctx, NEUTRAL);
          const resumes = types(ctx, "resume");
          for (const r of resumes) expect(r.t).toBeGreaterThanOrEqual(firstFresh + 1000);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("F4: the player's pause and a safety pause do not release each other", () => {
  it("resume() during a jerk pause does not resume play while the head is far from neutral", () => {
    fc.assert(
      fc.property(fc.double({ min: 40, max: 85, noNaN: true }), fc.integer({ min: 0, max: 5 }), (jump, settle) => {
        const ctx = makeCtx();
        for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
        step(ctx, { yaw: jump, pitch: 0, roll: 0 }); // jerk pause
        ctx.engine.pause();
        ctx.engine.resume();
        for (let i = 0; i < settle + 1; i++) step(ctx, { yaw: jump, pitch: 0, roll: 0 });
        expect(types(ctx, "resume")).toHaveLength(0);
      }),
      { numRuns: 40 },
    );
  });

  it("a safety pause clearing never ends a pause the player is still holding", () => {
    fc.assert(
      fc.property(fc.double({ min: 40, max: 85, noNaN: true }), (jump) => {
        const ctx = makeCtx();
        for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
        ctx.engine.pause(); // player pauses first
        step(ctx, { yaw: jump, pitch: 0, roll: 0 }); // then a jerk lands
        for (let i = 0; i < 6; i++) step(ctx, NEUTRAL, 400); // long calm return
        expect(types(ctx, "resume")).toHaveLength(0);
        ctx.engine.resume(); // only the player's own resume ends it
        step(ctx, NEUTRAL);
        expect(types(ctx, "resume")).toHaveLength(1);
      }),
      { numRuns: 40 },
    );
  });
});

describe("F8: a manual pause does not bank dwell time", () => {
  it("the paused interval never counts toward dwell", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 100 }), (pauseTicks) => {
        const ctx = makeCtx();
        calibrate(ctx);
        ctx.engine.setTargets([{ id: "right", angles: { yaw: 25, pitch: 0, roll: 0 }, zoneRadiusDeg: 3 }]);
        const at = ctx.engine.activeTargets()[0]!.angles.yaw; // wherever the engine placed it
        for (const yaw of ramp(0, at, 8)) step(ctx, { yaw, pitch: 0, roll: 0 });
        // Park in the zone for ~400 ms (dwell is 1000 ms), then pause.
        for (let i = 0; i < 4; i++) step(ctx, { yaw: at, pitch: 0, roll: 0 });
        expect(types(ctx, "target-selected")).toHaveLength(0);
        const firstInZone = types(ctx, "dwell-progress")[0]!.t;
        const inZoneBeforePause = ctx.t - firstInZone;
        ctx.engine.pause();
        for (let i = 0; i < pauseTicks; i++) step(ctx, { yaw: at, pitch: 0, roll: 0 });
        ctx.engine.resume();
        const resumedAt = ctx.t;
        step(ctx, { yaw: at, pitch: 0, roll: 0 });
        expect(types(ctx, "target-selected")).toHaveLength(0);
        for (let i = 0; i < 20; i++) step(ctx, { yaw: at, pitch: 0, roll: 0 });
        // Un-paused in-zone time = time before the pause + time since resume.
        for (const s of types(ctx, "target-selected")) {
          expect(inZoneBeforePause + (s.t - resumedAt)).toBeGreaterThanOrEqual(1000);
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe("F5: non-finite pose data pauses and does not poison later samples", () => {
  const bad = fc.constantFrom(NaN, Infinity, -Infinity);
  const axis = fc.constantFrom("yaw" as const, "pitch" as const, "roll" as const);

  it("a reliable sample with a non-finite angle pauses as unreliable-pose", () => {
    fc.assert(
      fc.property(bad, axis, (v, ax) => {
        const ctx = makeCtx();
        for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
        step(ctx, { ...NEUTRAL, [ax]: v });
        const pauses = types(ctx, "pause").map((x) => (x.e as { reason: string }).reason);
        expect(pauses).toContain("unreliable-pose");
      }),
    );
  });

  it("the jerk detector still works after a non-finite sample", () => {
    fc.assert(
      fc.property(bad, axis, fc.double({ min: 60, max: 85, noNaN: true }), (v, ax, jump) => {
        const ctx = makeCtx();
        for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
        step(ctx, { ...NEUTRAL, [ax]: v });
        for (let i = 0; i < 25; i++) step(ctx, NEUTRAL);
        const before = types(ctx, "pause").filter((x) => (x.e as { reason: string }).reason === "jerk").length;
        step(ctx, { ...NEUTRAL, yaw: jump });
        const after = types(ctx, "pause").filter((x) => (x.e as { reason: string }).reason === "jerk").length;
        expect(after).toBe(before + 1);
      }),
      { numRuns: 40 },
    );
  });
});


describe("dropped camera frames during a hold", () => {
  it("a short run of unreliable frames holds the dwell (no pause, no credit), and the hold still completes", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3 }), (dropped) => {
        const ctx = makeCtx();
        for (let i = 0; i < 5; i++) step(ctx, NEUTRAL);
        ctx.engine.setTargets([{ id: "right", angles: { yaw: 15, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 }]);
        for (const yaw of [3, 6, 9, 12, 15]) step(ctx, { yaw, pitch: 0, roll: 0 });
        for (let i = 0; i < 5; i++) step(ctx, { yaw: 15, pitch: 0, roll: 0 });
        for (let i = 0; i < dropped; i++) step(ctx, { yaw: 15, pitch: 0, roll: 0 }, 100, false);
        expect(types(ctx, "pause")).toEqual([]);
        expect(types(ctx, "target-selected")).toEqual([]);
        for (let i = 0; i < 30; i++) step(ctx, { yaw: 15, pitch: 0, roll: 0 });
        expect(types(ctx, "target-selected").length).toBe(1);
      }),
      { numRuns: 10 },
    );
  });
});
