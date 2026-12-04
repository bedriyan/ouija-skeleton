/**
 * Ouija Lab simulation core.
 *
 * Runs the REAL head-motion engine (skeleton/src/pose) against a
 * scripted head-angle trace, so Kiro can "play" a generated game —
 * calibration, targeting, dwell selection, jerk pauses, and edge
 * warnings included — before a human ever does. No engine logic is
 * copied; everything gameplay-related comes from the imports below.
 *
 * All angles are head angles in degrees (see skeleton/src/angles.ts).
 */

import { HeadMotionEngine } from "../../../skeleton/src/pose/head-motion.js";
import { FakeClock } from "../../../skeleton/src/pose/clock.js";
import { FakePoseSource } from "../../../skeleton/src/pose/pose-source.js";
import { placeTarget, type TargetSpec } from "../../../skeleton/src/pose/targeting.js";
import {
  DEFAULT_CONFIG,
  FALLBACK_MAX,
  type HeadMotionConfig,
  type HeadMotionEvent,
  type PerAxisMax,
} from "../../../skeleton/src/pose/types.js";
import { clampToSafeRange, type HeadAngles, type SafeRange } from "../../../skeleton/src/angles.js";

export interface TracePoint {
  /** Monotonic ms; defaults to 30 Hz spacing. */
  readonly t?: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly reliable?: boolean;
}

export interface SimTarget {
  readonly id?: string;
  readonly angles: HeadAngles;
  readonly zoneRadiusDeg?: number;
}

export interface SimConfig {
  readonly dwellMs?: number;
  readonly velocityDegPerSec?: number;
  readonly jerkDegPerSec2?: number;
  readonly stalenessMs?: number;
  readonly edgeBandFraction?: number;
  readonly resumeMs?: number;
}

export interface SimInput {
  readonly safeRange?: SafeRange;
  readonly prescription?: Partial<PerAxisMax>;
  /** Derive the safe range by running the real calibration over the trace. */
  readonly calibrateFromTrace?: boolean;
  readonly targets: ReadonlyArray<SimTarget>;
  readonly trace: ReadonlyArray<TracePoint>;
  readonly config?: SimConfig;
}

const DEFAULT_ZONE_DEG = 6;
const SAMPLE_MS = 33; // ~30 Hz scripted samples
const RAMP_STEP_MS = 100; // install-ramp step interval

export interface TargetReport {
  readonly id: string;
  readonly requested: HeadAngles;
  readonly placed: HeadAngles;
  /** Axes the engine clamped to keep the target inside the safe range. */
  readonly clampedAxes: string[];
  readonly outOfRange: boolean;
  readonly maxDwellFill: number;
  readonly selectedAtMs: number | null;
}

export interface SimEventRecord {
  readonly t: number;
  readonly type: HeadMotionEvent["type"];
  readonly reason?: string;
  readonly axis?: string;
  readonly ghostCue?: string;
  readonly targetId?: string;
}

export interface SimReport {
  readonly safeRange: SafeRange;
  readonly conservativeChoices: ReadonlyArray<string>;
  readonly fallbackAxes: ReadonlyArray<string>;
  readonly rangeSource: "explicit" | "prescription" | "trace-calibration" | "fallback";
  readonly targets: ReadonlyArray<TargetReport>;
  readonly outOfReach: ReadonlyArray<string>;
  readonly selections: ReadonlyArray<{ t: number; targetId: string }>;
  readonly jerkPauses: ReadonlyArray<{ t: number }>;
  readonly otherPauses: ReadonlyArray<{ t: number; reason: string }>;
  readonly resumes: ReadonlyArray<{ t: number }>;
  readonly edgeWarnings: ReadonlyArray<{ t: number; axis: string; ghostCue: string }>;
  readonly events: ReadonlyArray<SimEventRecord>;
  readonly tracePoints: number;
  readonly traceDurationMs: number;
}

export interface DerivedRange {
  readonly range: SafeRange;
  readonly choices: ReadonlyArray<string>;
  readonly fallbackAxes: ReadonlyArray<string>;
  readonly source: SimReport["rangeSource"];
}

function engineConfig(cfg: SimConfig | undefined): Partial<HeadMotionConfig> {
  if (!cfg) return { dwellMs: 1000 };
  return {
    dwellMs: cfg.dwellMs ?? 1000,
    stalenessMs: cfg.stalenessMs ?? 500,
    edgeBandFraction: cfg.edgeBandFraction ?? 0.1,
    jerk: {
      velocityDegPerSec: cfg.velocityDegPerSec ?? 120,
      jerkDegPerSec2: cfg.jerkDegPerSec2 ?? 5000,
      neutralDeg: 5,
      resumeMs: cfg.resumeMs ?? 1000,
    },
  };
}

function fallbackRange(): SafeRange {
  return {
    minYaw: -FALLBACK_MAX.yaw,
    maxYaw: FALLBACK_MAX.yaw,
    minPitch: -FALLBACK_MAX.pitch,
    maxPitch: FALLBACK_MAX.pitch,
    minRoll: -FALLBACK_MAX.roll,
    maxRoll: FALLBACK_MAX.roll,
  };
}

function prescriptionRange(p: Partial<PerAxisMax>): SafeRange {
  const cap = (v: number | undefined, fallback: number): number =>
    v !== undefined && Number.isFinite(v) ? Math.min(Math.abs(v), fallback) : fallback;
  return {
    minYaw: -cap(p.yaw, FALLBACK_MAX.yaw),
    maxYaw: cap(p.yaw, FALLBACK_MAX.yaw),
    minPitch: -cap(p.pitch, FALLBACK_MAX.pitch),
    maxPitch: cap(p.pitch, FALLBACK_MAX.pitch),
    minRoll: -cap(p.roll, FALLBACK_MAX.roll),
    maxRoll: cap(p.roll, FALLBACK_MAX.roll),
  };
}

interface Installed {
  readonly result: { range: SafeRange; conservativeChoices: ReadonlyArray<string>; fallbackAxes: ReadonlyArray<string> };
  /** Last install-ramp timestamp; the game trace must start after it. */
  readonly endT: number;
}

/**
 * Install a safe range on a fresh engine by walking the REAL
 * calibration path: a gentle linear ramp of reliable samples from the
 * range's min corner to its max corner folds into the per-axis
 * envelope, and `finishCalibration` — which also caps by the
 * prescription, the more conservative value winning — adopts the
 * range. This is the engine's only public route to a range, so we use
 * it rather than reaching into private state. The ramp is slow enough
 * (half the velocity ceiling, uniform steps) that the engine's own
 * jerk detector stays quiet during installation.
 */
function installRange(
  engine: HeadMotionEngine,
  pose: FakePoseSource,
  range: SafeRange,
  prescription: Partial<PerAxisMax> | undefined,
  velocityDegPerSec: number,
): Installed {
  const maxSpan = Math.max(
    range.maxYaw - range.minYaw,
    range.maxPitch - range.minPitch,
    range.maxRoll - range.minRoll,
  );
  const maxStep = Math.max(1, 0.5 * velocityDegPerSec * (RAMP_STEP_MS / 1000));
  const steps = Math.max(2, Math.ceil(maxSpan / maxStep) + 1);
  engine.startCalibration(prescription);
  let t = 1;
  for (let i = 0; i < steps; i++) {
    const f = i / (steps - 1);
    const angles: HeadAngles = {
      yaw: range.minYaw + (range.maxYaw - range.minYaw) * f,
      pitch: range.minPitch + (range.maxPitch - range.minPitch) * f,
      roll: range.minRoll + (range.maxRoll - range.minRoll) * f,
    };
    pose.push(t, angles, 0.1, true);
    engine.tick(t);
    t += RAMP_STEP_MS;
  }
  const res = engine.finishCalibration();
  if (!res) throw new Error("calibration did not finish");
  return { result: { range: res.range, conservativeChoices: res.conservativeChoices, fallbackAxes: res.fallbackAxes }, endT: t };
}

/** Strictly increasing t; defaults to 30 Hz spacing. */
function normalizeTrace(
  trace: ReadonlyArray<TracePoint>,
): Array<{ t: number; yaw: number; pitch: number; roll: number; reliable: boolean }> {
  const out: Array<{ t: number; yaw: number; pitch: number; roll: number; reliable: boolean }> = [];
  let last = 0;
  let first = true;
  for (const p of trace) {
    const raw = typeof p.t === "number" && Number.isFinite(p.t) ? p.t : last + SAMPLE_MS;
    const t = first ? Math.max(0, raw) : Math.max(last + 1, raw);
    out.push({ t, yaw: p.yaw ?? 0, pitch: p.pitch ?? 0, roll: p.roll ?? 0, reliable: p.reliable ?? true });
    last = t;
    first = false;
  }
  return out;
}

/** Run the real trace-calibration on a throwaway engine. */
function calibrateFromTrace(
  trace: ReadonlyArray<TracePoint>,
  prescription: Partial<PerAxisMax> | undefined,
  cfg: SimConfig | undefined,
): DerivedRange {
  const pose = new FakePoseSource();
  const clock = new FakeClock();
  const engine = new HeadMotionEngine({ pose, clock, config: engineConfig(cfg) });
  engine.startCalibration(prescription);
  for (const s of normalizeTrace(trace)) {
    clock.set(s.t);
    pose.push(s.t, { yaw: s.yaw, pitch: s.pitch, roll: s.roll }, 0.1, s.reliable);
    engine.tick(s.t);
  }
  const res = engine.finishCalibration();
  if (!res) throw new Error("trace calibration did not finish");
  return { range: res.range, choices: res.conservativeChoices, fallbackAxes: res.fallbackAxes, source: "trace-calibration" };
}

function freshEngine(cfg: SimConfig | undefined): { engine: HeadMotionEngine; pose: FakePoseSource; clock: FakeClock } {
  const pose = new FakePoseSource();
  const clock = new FakeClock();
  const engine = new HeadMotionEngine({ pose, clock, config: engineConfig(cfg) });
  return { engine, pose, clock };
}

const velocityOf = (cfg: SimConfig | undefined): number => cfg?.velocityDegPerSec ?? 120;

export function runSimulation(input: SimInput): SimReport {
  if (input.targets.length === 0) throw new Error("no targets given");
  if (input.trace.length === 0) throw new Error("empty trace");

  // 1. Derive the calibrated safe range (explicit > prescription > trace).
  let derived: DerivedRange;
  if (input.calibrateFromTrace) {
    derived = calibrateFromTrace(input.trace, input.prescription, input.config);
  } else {
    const base: SafeRange = input.safeRange
      ? input.safeRange
      : input.prescription
        ? prescriptionRange(input.prescription)
        : fallbackRange();
    const source: SimReport["rangeSource"] = input.safeRange ? "explicit" : input.prescription ? "prescription" : "fallback";
    const probe = freshEngine(input.config);
    const installed = installRange(probe.engine, probe.pose, base, input.prescription, velocityOf(input.config));
    derived = {
      range: installed.result.range,
      choices: installed.result.conservativeChoices,
      fallbackAxes: installed.result.fallbackAxes,
      source,
    };
  }

  // 2. Gameplay pass: fresh engine, derived range installed, targets
  //    placed, then the trace replayed tick by tick.
  const game = freshEngine(input.config);
  const installed = installRange(game.engine, game.pose, derived.range, input.prescription, velocityOf(input.config));
  const specs: TargetSpec[] = input.targets.map((t, i) => ({
    id: t.id ?? `target-${i}`,
    angles: { yaw: t.angles.yaw ?? 0, pitch: t.angles.pitch ?? 0, roll: t.angles.roll ?? 0 },
    zoneRadiusDeg: t.zoneRadiusDeg ?? DEFAULT_ZONE_DEG,
  }));
  game.engine.setTargets(specs);
  const placed = game.engine.activeTargets();

  const events: SimEventRecord[] = [];
  const selections: Array<{ t: number; targetId: string }> = [];
  const jerkPauses: Array<{ t: number }> = [];
  const otherPauses: Array<{ t: number; reason: string }> = [];
  const resumes: Array<{ t: number }> = [];
  const edgeWarnings: Array<{ t: number; axis: string; ghostCue: string }> = [];
  const maxFill = new Map<string, number>();
  const selectedAt = new Map<string, number>();

  game.engine.on((e) => {
    const t = game.clock.now();
    events.push({
      t,
      type: e.type,
      ...("reason" in e ? { reason: e.reason } : {}),
      ...("axis" in e ? { axis: e.axis } : {}),
      ...("ghostCue" in e ? { ghostCue: e.ghostCue } : {}),
      ...("targetId" in e ? { targetId: e.targetId } : {}),
    });
    switch (e.type) {
      case "pause":
        if (e.reason === "jerk") jerkPauses.push({ t });
        else otherPauses.push({ t, reason: e.reason });
        break;
      case "resume":
        resumes.push({ t });
        break;
      case "edge-warning":
        edgeWarnings.push({ t, axis: e.axis, ghostCue: e.ghostCue });
        break;
      case "target-selected":
        selections.push({ t, targetId: e.targetId });
        selectedAt.set(e.targetId, t);
        maxFill.set(e.targetId, 1);
        break;
      case "dwell-progress": {
        const prev = maxFill.get(e.targetId) ?? 0;
        if (e.fill > prev) maxFill.set(e.targetId, e.fill);
        break;
      }
    }
  });

  const samples = normalizeTrace(input.trace);
  const offset = installed.endT + 500; // keep trace strictly after the install ramp
  for (const s of samples) {
    const t = s.t + offset;
    game.clock.set(t);
    game.pose.push(t, { yaw: s.yaw, pitch: s.pitch, roll: s.roll }, 0.1, s.reliable);
    game.engine.tick(t);
  }

  // 3. Per-target report: requested vs. placed (real clamping), fills.
  const placedById = new Map(placed.map((p) => [p.id, p.angles]));
  const targets: TargetReport[] = specs.map((spec) => {
    const placedAngles = placedById.get(spec.id) ?? spec.angles;
    // Out of range = the request lies beyond the calibrated range. The engine
    // also moves targets inward for comfort; that is not "out of reach".
    const clampedAxes = beyondRangeAxes(spec.angles, derived.range);
    return {
      id: spec.id,
      requested: spec.angles,
      placed: placedAngles,
      clampedAxes,
      outOfRange: clampedAxes.length > 0,
      maxDwellFill: maxFill.get(spec.id) ?? 0,
      selectedAtMs: selectedAt.get(spec.id) ?? null,
    };
  });

  return {
    safeRange: derived.range,
    conservativeChoices: derived.choices,
    fallbackAxes: derived.fallbackAxes,
    rangeSource: derived.source,
    targets,
    outOfReach: targets.filter((t) => t.outOfRange).map((t) => t.id),
    selections,
    jerkPauses,
    otherPauses,
    resumes,
    edgeWarnings,
    events,
    tracePoints: samples.length,
    traceDurationMs: samples.length > 0 ? samples[samples.length - 1].t : 0,
  };
}

/** Axes on which a requested angle lies beyond the calibrated range. */
function beyondRangeAxes(requested: HeadAngles, range: SafeRange): string[] {
  const inside = clampToSafeRange(requested, range);
  const out: string[] = [];
  if (inside.yaw !== requested.yaw) out.push("yaw");
  if (inside.pitch !== requested.pitch) out.push("pitch");
  if (inside.roll !== requested.roll) out.push("roll");
  return out;
}

/** Reachability check without a trace: real placeTarget clamping only. */
export interface ReachReport {
  readonly safeRange: SafeRange;
  readonly conservativeChoices: ReadonlyArray<string>;
  readonly targets: ReadonlyArray<TargetReport>;
  readonly outOfReach: ReadonlyArray<string>;
}

const DEFAULTS_NOTE = "no range given: engine fallback maximums assumed (yaw ±20°, pitch ±15°, roll ±10°)";

export function checkReach(input: { safeRange?: SafeRange; prescription?: Partial<PerAxisMax>; targets: ReadonlyArray<SimTarget> }): ReachReport {
  if (input.targets.length === 0) throw new Error("no targets given");
  let range: SafeRange;
  let choices: ReadonlyArray<string> = [];
  if (input.safeRange) {
    range = input.safeRange;
  } else if (input.prescription) {
    range = prescriptionRange(input.prescription);
    choices = ["range derived from prescription (conservative: capped at engine fallback maximums)"];
  } else {
    range = fallbackRange();
    choices = [DEFAULTS_NOTE];
  }
  const targets = input.targets.map((t, i) => {
    const id = t.id ?? `target-${i}`;
    const requested = { yaw: t.angles.yaw ?? 0, pitch: t.angles.pitch ?? 0, roll: t.angles.roll ?? 0 };
    const placed = placeTarget(
      { id, angles: requested, zoneRadiusDeg: t.zoneRadiusDeg ?? DEFAULT_ZONE_DEG },
      range,
      2 * DEFAULT_CONFIG.edgeBandFraction, // same comfort margin the engine applies
    ).angles;
    const clampedAxes = beyondRangeAxes(requested, range);
    return {
      id,
      requested,
      placed,
      clampedAxes,
      outOfRange: clampedAxes.length > 0,
      maxDwellFill: 0,
      selectedAtMs: null,
    };
  });
  return {
    safeRange: range,
    conservativeChoices: choices,
    targets,
    outOfReach: targets.filter((t) => t.outOfRange).map((t) => t.id),
  };
}
