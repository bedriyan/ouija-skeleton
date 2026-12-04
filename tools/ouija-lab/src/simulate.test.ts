// Ouija Lab: end-to-end checks that the simulation drives the REAL
// engine (calibration install → targets → dwell → jerk pause → edge
// warning → out-of-reach clamping).

import { describe, expect, it } from "vitest";
import { runSimulation, checkReach, type TracePoint } from "./simulate.js";
import { rampTrace } from "./recipe.js";

const N = { yaw: 0, pitch: 0, roll: 0 };

/** Gentle ramp to a yaw angle, hold, ramp back (like a real player). */
function visit(yawTo: number, holdMs = 2000): TracePoint[] {
  const out: TracePoint[] = [];
  let t = 0;
  let yaw = 0;
  out.push({ t, ...N });
  const step = 5;
  const sign = Math.sign(yawTo);
  while (Math.abs(yawTo - yaw) > step) {
    yaw += sign * step;
    t += 100;
    out.push({ t, yaw, pitch: 0, roll: 0 });
  }
  yaw = yawTo;
  t += 100;
  out.push({ t, yaw, pitch: 0, roll: 0 });
  for (let i = 0; i < holdMs / 100; i++) {
    t += 100;
    out.push({ t, yaw, pitch: 0, roll: 0 });
  }
  while (Math.abs(yaw) > step) {
    yaw -= sign * step;
    t += 100;
    out.push({ t, yaw, pitch: 0, roll: 0 });
  }
  yaw = 0;
  t += 100;
  out.push({ t, yaw, pitch: 0, roll: 0 });
  for (let i = 0; i < 5; i++) {
    t += 100;
    out.push({ t, ...N });
  }
  return out;
}

describe("ouija-lab simulation", () => {
  it("selects a reachable target when the player dwells on it", () => {
    const rep = runSimulation({
      safeRange: { minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [
        { id: "left", angles: { yaw: -15, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 },
        { id: "right", angles: { yaw: 15, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 },
      ],
      trace: visit(-15, 2500),
    });
    expect(rep.rangeSource).toBe("explicit");
    expect(rep.selections.map((s) => s.targetId)).toContain("left");
    expect(rep.outOfReach).toEqual([]);
    expect(rep.jerkPauses).toEqual([]);
  });

  it("clamps an out-of-range target into the safe range and reports it", () => {
    const rep = runSimulation({
      safeRange: { minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [{ id: "way-out", angles: { yaw: 80, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 }],
      trace: visit(20, 2000),
    });
    const t = rep.targets.find((x) => x.id === "way-out")!;
    expect(t.outOfRange).toBe(true);
    expect(t.clampedAxes).toEqual(["yaw"]);
    // Clamped inside the +/-20 range, 1.25 band-widths (12.5% of the span) in from the limit.
    expect(t.placed.yaw).toBe(15);
    expect(rep.outOfReach).toEqual(["way-out"]);
  });

  it("pauses on a jerky movement and resumes after returning to neutral", () => {
    const trace: TracePoint[] = [];
    let t = 0;
    for (let i = 0; i < 5; i++) {
      trace.push({ t, yaw: 0, pitch: 0, roll: 0 });
      t += 100;
    }
    // A violent 60° step in one 33 ms sample: ~1800 deg/s.
    t += 33;
    trace.push({ t, yaw: 60, pitch: 0, roll: 0 });
    // Sit near neutral, slow, for well over resumeMs.
    for (let i = 0; i < 20; i++) {
      t += 100;
      trace.push({ t, yaw: 1, pitch: 0, roll: 0 });
    }
    const rep = runSimulation({
      safeRange: { minYaw: -70, maxYaw: 70, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [{ id: "far", angles: { yaw: 55, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 }],
      trace,
    });
    expect(rep.jerkPauses.length).toBeGreaterThanOrEqual(1);
    expect(rep.resumes.length).toBeGreaterThanOrEqual(1);
  });

  it("fires an edge warning well before the calibrated limit", () => {
    const rep = runSimulation({
      safeRange: { minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [{ id: "left", angles: { yaw: -18, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 }],
      trace: visit(-18, 2000),
    });
    expect(rep.edgeWarnings.length).toBeGreaterThanOrEqual(1);
    expect(rep.edgeWarnings[0].axis).toBe("yaw");
    expect(rep.edgeWarnings[0].ghostCue).toMatch(/middle/i);
  });

  it("derives the range from a prescription conservatively", () => {
    const rep = runSimulation({
      prescription: { yaw: 10, pitch: 5, roll: 5 },
      targets: [{ id: "left", angles: { yaw: -9, pitch: 0, roll: 0 }, zoneRadiusDeg: 4 }],
      trace: visit(-7.5, 2500), // the engine places the -9 request at -7.5, inside the comfort margin
    });
    expect(rep.rangeSource).toBe("prescription");
    expect(rep.safeRange.minYaw).toBe(-10);
    expect(rep.selections.map((s) => s.targetId)).toContain("left");
  });

  it("calibrates from a trace using the real calibration path", () => {
    const calib: TracePoint[] = [];
    let t = 0;
    const walk = (to: number) => {
      let yaw = 0;
      while (Math.abs(to - yaw) > 5) {
        yaw += Math.sign(to - yaw) * 5;
        t += 100;
        calib.push({ t, yaw, pitch: 0, roll: 0 });
      }
      yaw = to;
      t += 100;
      calib.push({ t, yaw, pitch: 0, roll: 0 });
      while (Math.abs(yaw) > 5) {
        yaw -= Math.sign(to) * 5;
        t += 100;
        calib.push({ t, yaw, pitch: 0, roll: 0 });
      }
      yaw = 0;
      t += 100;
      calib.push({ t, yaw, pitch: 0, roll: 0 });
    };
    calib.push({ t, ...N });
    walk(-25); // player reaches -25..0
    walk(18); // and 0..18
    const rep = runSimulation({
      calibrateFromTrace: true,
      targets: [{ id: "left", angles: { yaw: -22, pitch: 0, roll: 0 }, zoneRadiusDeg: 4 }],
      trace: [...calib, ...visit(-22, 2500).map((p) => ({ ...p, t: (p.t ?? 0) + t + 100 }))],
    });
    expect(rep.rangeSource).toBe("trace-calibration");
    expect(rep.safeRange.minYaw).toBe(-25);
    expect(rep.safeRange.maxYaw).toBe(18);
  });

  it("pauses when pose samples are marked unreliable", () => {
    const trace: TracePoint[] = [];
    let t = 0;
    for (let i = 0; i < 5; i++) {
      trace.push({ t, yaw: 0, pitch: 0, roll: 0 });
      t += 100;
    }
    // A dropped frame or two only holds play; unreliable data past the grace pauses.
    for (let i = 0; i < 16; i++) {
      t += 33;
      trace.push({ t, yaw: 0, pitch: 0, roll: 0, reliable: false });
    }
    const rep = runSimulation({
      safeRange: { minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [{ id: "left", angles: { yaw: -15, pitch: 0, roll: 0 }, zoneRadiusDeg: 6 }],
      trace,
    });
    expect(rep.otherPauses.some((p) => p.reason === "unreliable-pose")).toBe(true);
  });

  it("checkReach reports clamping without a trace", () => {
    const rep = checkReach({
      safeRange: { minYaw: -20, maxYaw: 20, minPitch: -15, maxPitch: 15, minRoll: -10, maxRoll: 10 },
      targets: [
        { id: "ok", angles: { yaw: 10, pitch: 0, roll: 0 } },
        { id: "too-far", angles: { yaw: 50, pitch: 30, roll: 0 } },
      ],
    });
    expect(rep.outOfReach).toEqual(["too-far"]);
    expect(rep.targets.find((t) => t.id === "too-far")!.clampedAxes).toEqual(["yaw", "pitch"]);
  });

  it("rampTrace builds a gentle trace that selects a target", () => {
    const trace = rampTrace([{ to: { yaw: -12 }, holdMs: 2000 }, { to: { yaw: 0 }, holdMs: 500 }]);
    expect(Math.min(...trace.map((p) => p.yaw))).toBe(-12);
    const rep = runSimulation({
      prescription: { yaw: 15 },
      targets: [{ id: "left", angles: { yaw: -12, pitch: 0, roll: 0 }, zoneRadiusDeg: 4 }],
      trace,
    });
    expect(rep.jerkPauses).toEqual([]);
    expect(rep.selections.map((s) => s.targetId)).toEqual(["left"]);
  });
});
