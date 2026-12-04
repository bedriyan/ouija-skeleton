/**
 * HeadMotionEngine: the facade games consume.
 *
 * Per tick (steady interval, decoupled from camera frame timing):
 *   1. read the latest pose sample; stale/missing/unreliable → pause
 *      (never a guess),
 *   2. smooth (envelope-preserving),
 *   3. jerk/velocity detector → pause and freeze on breach,
 *   4. calibration fold (when active),
 *   5. targeting + dwell accumulation/selection,
 *   6. edge-warning band check.
 *
 * The core is pure: no DOM, no MediaPipe, no Date.now — the clock is
 * injected and the pose source is a port. This module is the
 * entertainment engine of a physiotherapist-complementary game, not a
 * medical device; the physiotherapist's prescription and judgment
 * always come first.
 */

import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";
import type { MonotonicClock } from "./clock.js";
import { systemClock } from "./clock.js";
import { createSmoothing, resetSmoothing, smooth, type SmoothingState } from "./smoothing.js";
import {
  finishCalibration,
  feedCalibration,
  startCalibration,
  type CalibrationState,
} from "./calibration.js";
import {
  angleToTarget,
  placeTarget,
  targetMarginFraction,
  type PlacedTarget,
  type TargetSpec,
} from "./targeting.js";
import { createDwell, holdDwell, resetDwell, tickDwell, type DwellState } from "./dwell.js";
import { createJerk, feedJerk, resetJerk, type JerkState } from "./jerk.js";
import { edgeBands, inEdgeBand, nextEdgeEvent, type EdgeBands } from "./edge-warning.js";
import { distanceFromSpread, type PoseSource } from "./pose-source.js";
import {
  AXES,
  DEFAULT_CONFIG,
  type Axis,
  type CalibrationResult,
  type HeadMotionConfig,
  type HeadMotionEvent,
  type PerAxisMax,
  type SmoothedSample,
} from "./types.js";

export interface HeadMotionEngineOptions {
  readonly pose: PoseSource;
  readonly clock?: MonotonicClock;
  readonly config?: Partial<HeadMotionConfig>;
}

const FALLBACK_RANGE: SafeRange = {
  minYaw: -20,
  maxYaw: 20,
  minPitch: -15,
  maxPitch: 15,
  minRoll: -10,
  maxRoll: 10,
};

export class HeadMotionEngine {
  readonly config: HeadMotionConfig;
  private readonly pose: PoseSource;
  private readonly clock: MonotonicClock;
  private readonly listeners = new Set<(e: HeadMotionEvent) => void>();
  private readonly smoothing: SmoothingState;
  private readonly jerk: JerkState;
  private readonly dwellStates = new Map<string, DwellState>();
  /** Time of the last reliable, finite sample (for the dropped-frame grace). */
  private lastReliableT: number | null = null;

  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private calibration: CalibrationState | null = null;
  private calibrationRes: CalibrationResult | null = null;
  private range: SafeRange = FALLBACK_RANGE;
  private bands: EdgeBands = edgeBands(FALLBACK_RANGE, DEFAULT_CONFIG.edgeBandFraction);
  private specs: ReadonlyArray<TargetSpec> = [];
  private placed: PlacedTarget[] = [];
  private paused = false;
  private pauseReason: HeadMotionPauseReason | null = null;
  /** The automatic pause (jerk, stale, unreliable) in force, if any. */
  private safetyReason: SafetyPauseReason | null = null;
  private edgeAxis: Axis | null = null;
  /** The player's own pause; held independently of any safety pause. */
  private manualPause = false;
  private disposed = false;

  constructor(opts: HeadMotionEngineOptions) {
    this.config = { ...DEFAULT_CONFIG, ...opts.config } as HeadMotionConfig;
    if (this.config.tickHz < 20) {
      throw new Error("tickHz must be >= 20 for steady, camera-decoupled processing");
    }
    this.pose = opts.pose;
    this.clock = opts.clock ?? systemClock;
    this.smoothing = createSmoothing({
      windowMs: this.config.smoothing.windowMs,
      oneEuro: this.config.smoothing.oneEuro,
    });
    this.jerk = createJerk(this.config.jerk);
  }

  /** Subscribe to events. Returns an unsubscribe function. */
  on(cb: (e: HeadMotionEvent) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(e: HeadMotionEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  /** Begin calibration. Ghost prompts are driven by the game. */
  startCalibration(prescription?: Partial<PerAxisMax>): void {
    this.calibration = startCalibration(
      prescription ?? this.config.prescription,
      this.clock.now(),
    );
  }

  /** Finish calibration, adopt the range, emit calibration-complete. */
  finishCalibration(): CalibrationResult | null {
    if (!this.calibration) return null;
    const res = finishCalibration(this.calibration);
    this.calibration = null;
    this.calibrationRes = res;
    this.range = res.range;
    this.bands = edgeBands(this.range, this.config.edgeBandFraction);
    this.recastTargets();
    this.emit({ type: "calibration-complete", result: res });
    return res;
  }

  calibrationResult(): CalibrationResult | null {
    return this.calibrationRes;
  }

  safeRange(): SafeRange {
    return this.range;
  }

  /** Set targets (prescribed angles in degrees); placed clamped inside the range. */
  setTargets(targets: ReadonlyArray<TargetSpec>): void {
    this.specs = [...targets];
    // Holds happen comfortably inside the range: centre one band-width inside
    // the edge-warning band, whole zone inside the band's inner edge.
    const margin = targetMarginFraction(this.config.edgeBandFraction);
    this.placed = targets.map((t) => placeTarget(t, this.range, margin));
    this.dwellStates.clear();
    for (const t of this.placed) this.dwellStates.set(t.id, createDwell(this.config.dwellMs));
  }

  activeTargets(): ReadonlyArray<PlacedTarget> {
    return this.placed;
  }

  private recastTargets(): void {
    // Re-place from the original specs so a wider range can restore them.
    if (this.specs.length > 0) this.setTargets(this.specs);
  }

  /** Player-reachable manual pause (plain control, not failure-framed). */
  pause(): void {
    this.manualPause = true;
    // Do not bank dwell time across the pause, and do not carry an edge cue over it.
    this.resetPlay();
    // Keep the reason of a pause already in force (safety pauses stay visible).
    if (!this.paused) this.setPaused("manual");
  }

  /**
   * Release the player's own pause. A safety pause (jerk, stale, unreliable
   * data) is never released from here; it clears itself, only once the head
   * is back near neutral and moving smoothly.
   */
  resume(): void {
    if (!this.manualPause) return;
    this.manualPause = false;
    if (this.safetyReason === null && this.pauseReason === "manual") this.clearPause();
  }

  quit(): void {
    this.pause();
    this.dispose();
  }

  private setPaused(reason: HeadMotionPauseReason): void {
    const was = this.paused;
    const wasReason = this.pauseReason;
    this.paused = true;
    this.pauseReason = reason;
    if (!was || wasReason !== reason) {
      // Entering a pause, or the reason changed (e.g. stale → unreliable).
      this.emit({ type: "pause", reason });
    }
  }

  private clearPause(): void {
    if (this.paused) {
      this.paused = false;
      this.pauseReason = null;
      this.emit({ type: "resume" });
    }
  }

  async start(): Promise<void> {
    try {
      await this.pose.start();
    } catch {
      this.setPaused("no-camera");
      return;
    }
    if (this.tickTimer === null) {
      this.tickTimer = setInterval(() => this.tick(), 1000 / this.config.tickHz);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.pose.stop();
  }

  /**
   * One engine tick. Public so scripted sessions and tests can drive
   * the engine deterministically; `start()` schedules it internally.
   */
  tick(now = this.clock.now()): void {
    if (this.disposed) return;
    const latest = this.pose.latest();

    // Watchdog: never guess.
    if (latest === null || !Number.isFinite(latest.t) || now - latest.t > this.config.stalenessMs) {
      this.freeze("stale-pose");
      return;
    }
    if (!isFiniteAngles(latest.angles)) {
      this.freeze("unreliable-pose");
      return;
    }
    if (!latest.reliable) {
      const grace = Math.min(this.config.unreliableGraceMs, this.config.stalenessMs);
      if (this.safetyReason === null && !this.paused && this.lastReliableT !== null && latest.t - this.lastReliableT <= grace) {
        // A dropped frame or two: hold still, credit nothing, guess nothing.
        for (const st of this.dwellStates.values()) holdDwell(st);
        return;
      }
      this.freeze("unreliable-pose");
      return;
    }
    this.lastReliableT = latest.t;

    const angles = smooth(this.smoothing, latest);
    const sample: SmoothedSample = {
      t: latest.t,
      angles,
      distanceEstimate: distanceFromSpread(latest.faceSpread, this.config.nominalDistanceM),
    };

    const safetyPaused = this.safetyReason !== null;

    const jerk = feedJerk(this.jerk, sample);
    if (jerk.pause) {
      this.freeze("jerk");
      return;
    }

    // Resume from a safety pause: fresh, reliable, near-neutral, slow.
    if (safetyPaused && jerk.resumeEligible) {
      this.safetyReason = null;
      if (this.manualPause) {
        // The player is still holding their own pause: stay paused.
        this.pauseReason = "manual";
      } else {
        this.clearPause();
      }
    } else if (safetyPaused) {
      // Frozen: no dwell, no scoring, no edge warnings while paused.
      return;
    }

    if (this.manualPause) return;

    // Calibration fold. While calibrating, the ghost prompts walk the
    // player through the range on purpose: no dwell, no edge warnings.
    if (this.calibration !== null) {
      this.calibration = feedCalibration(this.calibration, latest);
      this.edgeAxis = null;
      return;
    }

    // Targeting + dwell.
    const hit = angleToTarget(angles, this.placed);
    for (const t of this.placed) {
      const inZone = hit !== null && hit.id === t.id;
      const st = this.dwellStates.get(t.id);
      if (!st) continue;
      const out = tickDwell(st, latest.t, inZone, false);
      if (out.selected) {
        this.emit({ type: "target-selected", targetId: t.id, fill: 1 });
      } else if (out.fill > 0) {
        this.emit({ type: "dwell-progress", targetId: t.id, fill: out.fill });
      }
    }

    // Edge warning.
    const current = inEdgeBand(angles, this.bands);
    const candidate = nextEdgeEvent(this.edgeAxis, current, this.paused);
    if (candidate) {
      this.emit({
        type: "edge-warning",
        axis: candidate.axis,
        glow: candidate.glow,
        ghostCue: candidate.ghostCue,
      });
    }
    this.edgeAxis = current;
  }

  private freeze(reason: SafetyPauseReason): void {
    this.safetyReason = reason;
    this.setPaused(reason);
    this.resetPlay();
    // After a gap in the data (stale or unreliable), the jerk detector must
    // not credit the gap as calm time toward the resume condition.
    if (reason !== "jerk") resetJerk(this.jerk);
  }

  /** Freeze the planchette: reset dwell progress and edge-cue latch. */
  private resetPlay(): void {
    for (const st of this.dwellStates.values()) resetDwell(st);
    this.edgeAxis = null;
  }
}

function isFiniteAngles(a: HeadAngles): boolean {
  return Number.isFinite(a.yaw) && Number.isFinite(a.pitch) && Number.isFinite(a.roll);
}

type HeadMotionPauseReason = Extract<HeadMotionEvent, { type: "pause" }>["reason"];
type SafetyPauseReason = "jerk" | "stale-pose" | "unreliable-pose";

/**
 * Development helper: a smoothed-angle "at a glance" summary, pure.
 */
export function summaryAngles(angles: HeadAngles, range: SafeRange): HeadAngles {
  return clampToSafeRange(angles, range);
}

export { AXES };
