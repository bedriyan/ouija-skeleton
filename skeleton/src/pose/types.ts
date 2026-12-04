/**
 * Shared types for the head-motion module.
 *
 * All values are head angles in degrees. Sign conventions live only in
 * `../angles.ts`; this file never redefines them. The core module is
 * pure: no DOM, no browser APIs, no MediaPipe. Camera frames never
 * cross the PoseSource port — only these derived, non-identifying
 * values do.
 */

import type { HeadAngles, SafeRange } from "../angles.js";

/** Names of the three tracked axes. */
export type Axis = "yaw" | "pitch" | "roll";
export const AXES: readonly Axis[] = ["yaw", "pitch", "roll"];

/** One raw pose observation, produced by a PoseSource. */
export interface PoseSample {
  /** Monotonic milliseconds from the source's clock. */
  readonly t: number;
  readonly angles: HeadAngles;
  /** Interocular distance / frame width; null when unavailable. */
  readonly faceSpread: number | null;
  readonly reliable: boolean;
}

/** A smoothed pose observation, produced by the smoothing filter. */
export interface SmoothedSample {
  readonly t: number;
  readonly angles: HeadAngles;
  /** Estimated player distance in meters; nominal when unknown/implausible. */
  readonly distanceEstimate: number;
}

/** Per-axis prescription maximums in degrees, from the physiotherapist. */
export interface PerAxisMax {
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
}

/** Result of a completed calibration. */
export interface CalibrationResult {
  readonly range: SafeRange;
  readonly fallbackAxes: ReadonlyArray<Axis>;
  /** Human-readable record of every conservative interpretation applied. */
  readonly conservativeChoices: ReadonlyArray<string>;
}

/** Events emitted by the head-motion engine. Pause is never failure-framed. */
export type HeadMotionEvent =
  | { type: "pause"; reason: "jerk" | "stale-pose" | "unreliable-pose" | "no-camera" | "manual" }
  | { type: "resume" }
  | { type: "edge-warning"; axis: Axis; glow: true; ghostCue: string }
  | { type: "target-selected"; targetId: string; fill: 1 }
  | { type: "dwell-progress"; targetId: string; fill: number }
  | { type: "calibration-complete"; result: CalibrationResult };

export interface HeadMotionConfig {
  /** Engine tick rate; minimum 20 Hz (steady, decoupled from camera). */
  readonly tickHz: number;
  /** Samples older than this are stale and trigger a pause. */
  readonly stalenessMs: number;
  readonly smoothing: {
    readonly windowMs: number;
    readonly oneEuro: { readonly minCutoff: number; readonly beta: number };
  };
  readonly jerk: {
    /** Comfortable angular velocity ceiling, degrees/second. */
    readonly velocityDegPerSec: number;
    /** Comfortable angular acceleration ceiling, degrees/second^2. */
    readonly jerkDegPerSec2: number;
    /** How close to neutral (deg, per axis) counts as "back to middle". */
    readonly neutralDeg: number;
    /** Continuous slow+neutral time required before resume. */
    readonly resumeMs: number;
  };
  readonly dwellMs: number;
  /**
   * The camera drops single frames (blinks, a turned head, motion blur).
   * Unreliable samples for up to this long after the last reliable one hold
   * play still (nothing advances, nothing is selected, no edge cue) instead of
   * pausing; longer, and the engine pauses as before. Never longer than
   * `stalenessMs`. Non-finite angles always pause at once.
   */
  readonly unreliableGraceMs: number;
  /** Fraction of the safe range, per side, that counts as the edge band. */
  readonly edgeBandFraction: number;
  readonly prescription?: Partial<PerAxisMax>;
  /** Nominal player distance in meters when it cannot be estimated. */
  readonly nominalDistanceM: number;
}

export const DEFAULT_CONFIG: HeadMotionConfig = {
  tickHz: 30,
  stalenessMs: 500,
  smoothing: { windowMs: 250, oneEuro: { minCutoff: 1.0, beta: 0.1 } },
  jerk: { velocityDegPerSec: 120, jerkDegPerSec2: 5000, neutralDeg: 5, resumeMs: 1000 },
  dwellMs: 1500,
  unreliableGraceMs: 400,
  edgeBandFraction: 0.1,
  nominalDistanceM: 0.6,
};

/** Fallback conservative ranges (degrees) for axes with no usable samples. */
export const FALLBACK_MAX: Readonly<Record<Axis, number>> = {
  yaw: 20,
  pitch: 15,
  roll: 10,
};
