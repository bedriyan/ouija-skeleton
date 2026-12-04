// Feature: head-motion: headless integration tests with FakePoseSource
// Covers calibration → targets → dwell selection → jerk pause → resume →
// staleness/unreliable pauses → camera-denied, and distance invariance.
// All movement is gentle (<= 100 deg/s) except the deliberate jerk step.

import { describe, expect, it } from "vitest";
import { FakeClock } from "./clock.js";
import { FakePoseSource, distanceFromSpread } from "./pose-source.js";
import { HeadMotionEngine } from "./head-motion.js";
import type { HeadMotionEvent } from "./types.js";

const CFG = { dwellMs: 1000, stalenessMs: 500 };
const NEUTRAL = { yaw: 0, pitch: 0, roll: 0 };

type Angles = { yaw: number; pitch: number; roll: number };

interface Ctx {
  engine: HeadMotionEngine;
  pose: FakePoseSource;
  clock: FakeClock;
  events: HeadMotionEvent[];
  t: number;
}

function makeEngine(): Ctx {
  const pose = new FakePoseSource();
  const clock = new FakeClock();
  const engine = new HeadMotionEngine({ pose, clock, config: CFG });
  const events: HeadMotionEvent[] = [];
  engine.on((e) => events.push(e));
  return { engine, pose, clock, events, t: 0 };
}

/** Push a sample at time t and tick the engine at the same time. */
function step(ctx: Ctx, angles: Angles, dtMs = 100, reliable = true, spread = 0.1): void {
  ctx.t += dtMs;
  ctx.clock.set(ctx.t);
  ctx.pose.push(ctx.t, angles, spread, reliable);
  ctx.engine.tick(ctx.clock.now());
}

function ramp(from: number, to: number, steps: number): number[] {
  return Array.from({ length: steps }, (_, i) => from + ((to - from) * i) / (steps - 1));
}

/**
 * Gentle, continuous calibration walk (no axis ever jumps): neutral →
 * left → right → neutral; up → down → neutral; tilt → tilt → neutral.
 */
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
}

const TARGETS = [
  { id: "left", angles: { yaw: -15, pitch: 0, roll: 0 } as Angles, zoneRadiusDeg: 6 },
  { id: "right", angles: { yaw: 15, pitch: 0, roll: 0 } as Angles, zoneRadiusDeg: 6 },
  { id: "way-out", angles: { yaw: 80, pitch: 0, roll: 0 } as Angles, zoneRadiusDeg: 6 },
];

/** Visit a target: gentle ramp in, hold past the dwell, gentle ramp out. */
function visitTarget(ctx: Ctx, sign: 1 | -1): void {
  for (const yaw of ramp(0, sign * 15, 6)) step(ctx, { yaw, pitch: 0, roll: 0 });
  for (let i = 0; i < 16; i++) step(ctx, { yaw: sign * 15, pitch: 0, roll: 0 });
  for (const yaw of ramp(sign * 15, 0, 6)) step(ctx, { yaw, pitch: 0, roll: 0 });
  for (let i = 0; i < 4; i++) step(ctx, NEUTRAL);
}

describe("HeadMotionEngine integration", () => {
  it("calibration → targets → dwell selection → jerk pause → resume", () => {
    const ctx = makeEngine();
    const { engine, clock, events } = ctx;

    calibrate(ctx);
    const cal = engine.finishCalibration();
    expect(cal).not.toBeNull();
    expect(cal!.range).toEqual({
      minYaw: -30, maxYaw: 30, minPitch: -20, maxPitch: 20, minRoll: -10, maxRoll: 10,
    });
    expect(events).toContainEqual({ type: "calibration-complete", result: cal! });

    engine.setTargets(TARGETS);
    const placed = engine.activeTargets();
    expect(placed.find((p) => p.id === "way-out")!.angles.yaw).toBe(22.5); // clamped inside the +/-30 limit by 1.25 band-widths (12.5% of the 60 degree span), never beyond

    // Dwell selection on "right".
    visitTarget(ctx, 1);
    const selected = events.filter((e) => e.type === "target-selected") as Array<{ targetId: string }>;
    expect(selected.map((s) => s.targetId)).toEqual(["right"]);
    const progress = events.filter((e) => e.type === "dwell-progress") as Array<{ fill: number }>;
    expect(progress.length).toBeGreaterThan(3);
    expect(Math.max(...progress.map((p) => p.fill))).toBeGreaterThan(0.5);

    // Jerky step change: 55° in 100 ms → pause (jerk), never failure-framed.
    step(ctx, { yaw: -30, pitch: 0, roll: 0 }, 100);
    const jerkPauseIdx = events.findIndex((e) => e.type === "pause" && (e as { reason: string }).reason === "jerk");
    expect(jerkPauseIdx).toBeGreaterThanOrEqual(0);
    expect(events.slice(jerkPauseIdx).filter((e) => e.type === "target-selected")).toEqual([]);

    // Slow return to neutral, resume after ~1 s of slow neutral motion.
    for (const yaw of ramp(-30, 0, 7)) step(ctx, { yaw, pitch: 0, roll: 0 });
    for (let i = 0; i < 14; i++) step(ctx, NEUTRAL);
    expect(events).toContainEqual({ type: "resume" });

    // Staleness: 600 ms without a fresh sample pauses with stale-pose.
    ctx.t += 600;
    clock.set(ctx.t);
    engine.tick(clock.now());
    expect(events).toContainEqual({ type: "pause", reason: "stale-pose" });

    // Unreliable pose pauses rather than guessing.
    // (A dropped frame or two only holds play; past the grace it pauses.)
    for (let i = 0; i < 5; i++) step(ctx, { yaw: 10, pitch: 0, roll: 0 }, 100, false);
    expect(events).toContainEqual({ type: "pause", reason: "unreliable-pose" });

    // Fresh, reliable, slow, neutral → resume again.
    step(ctx, NEUTRAL);
    for (let i = 0; i < 13; i++) step(ctx, NEUTRAL);
    expect(events.filter((e) => e.type === "resume").length).toBe(2);

    engine.dispose();
  });

  it("a denied camera pauses with no-camera and never throws", async () => {
    const pose = new FakePoseSource({ startError: new Error("denied") });
    const engine = new HeadMotionEngine({ pose, clock: new FakeClock(), config: CFG });
    const events: HeadMotionEvent[] = [];
    engine.on((e) => events.push(e));
    await engine.start();
    expect(events).toContainEqual({ type: "pause", reason: "no-camera" });
    engine.dispose();
  });

  it("soft edge warning fires once per entry, and again only after leaving", () => {
    const ctx = makeEngine();
    const { engine, events } = ctx;

    calibrate(ctx);
    engine.finishCalibration();

    // Edge band: outer 10% of yaw [-30,30] → beyond 27.
    for (const yaw of ramp(0, 28, 7)) step(ctx, { yaw, pitch: 0, roll: 0 });
    for (let i = 0; i < 8; i++) step(ctx, { yaw: 28, pitch: 0, roll: 0 });
    expect(events.filter((e) => e.type === "edge-warning").length).toBe(1);

    // Gently back toward the middle, then gently in again.
    for (const yaw of ramp(28, 15, 6)) step(ctx, { yaw, pitch: 0, roll: 0 });
    for (let i = 0; i < 3; i++) step(ctx, { yaw: 15, pitch: 0, roll: 0 });
    for (const yaw of ramp(15, 28, 6)) step(ctx, { yaw, pitch: 0, roll: 0 });
    for (let i = 0; i < 4; i++) step(ctx, { yaw: 28, pitch: 0, roll: 0 });
    expect(events.filter((e) => e.type === "edge-warning").length).toBe(2);

    engine.dispose();
  });

  it("same angles select the same targets at any estimated distance (Property 2, engine level)", () => {
    const run = (spread: number): string[] => {
      const ctx = makeEngine();
      calibrate(ctx);
      ctx.engine.finishCalibration();
      ctx.engine.setTargets([TARGETS[0]!, TARGETS[1]!]);
      visitTarget(ctx, 1);
      visitTarget(ctx, -1);
      const sel = ctx.events.filter((e) => e.type === "target-selected") as Array<{ targetId: string }>;
      ctx.engine.dispose();
      return sel.map((s) => s.targetId);
    };

    const close = run(0.05); // sits close: big apparent face
    const far = run(0.3); // sits back: small apparent face
    const implausible = run(0.9); // out of range → nominal distance, no pause
    expect(close).toEqual(["right", "left"]);
    expect(close).toEqual(far);
    expect(close).toEqual(implausible);
  });

  it("distanceFromSpread maps implausible spreads to nominal", () => {
    expect(distanceFromSpread(null, 0.6)).toBe(0.6);
    expect(distanceFromSpread(0.9, 0.6)).toBe(0.6);
    expect(distanceFromSpread(0.01, 0.6)).toBe(0.6);
    expect(distanceFromSpread(0.1, 0.6)).toBeCloseTo(0.6, 9);
    expect(distanceFromSpread(0.2, 0.6)).toBeCloseTo(0.3, 9);
  });
});
