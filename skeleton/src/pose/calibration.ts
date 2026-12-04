/**
 * Calibration state machine (pure).
 *
 * The game's ghost prompts walk the player through gentle left,
 * right, up and down turns; every reliable sample fed here folds into
 * a per-axis min/max envelope. `finishCalibration` then produces a
 * SafeRange that:
 *   1. always includes neutral (0) so the player can always rest,
 *   2. is capped by any prescription maximum (more conservative wins,
 *      each capping recorded in conservativeChoices),
 *   3. falls back to yaw ±20°, pitch ±15°, roll ±10° for axes with no
 *      usable samples (recorded in fallbackAxes),
 *   4. is normalized (min <= max, asserted).
 */

import { FALLBACK_MAX, type Axis, type CalibrationResult, type PerAxisMax, type PoseSample } from "./types.js";
import type { SafeRange } from "../angles.js";

interface AxisEnvelope {
  min: number | null;
  max: number | null;
  count: number;
}

export interface CalibrationState {
  readonly prescription?: Partial<PerAxisMax>;
  readonly axes: { yaw: AxisEnvelope; pitch: AxisEnvelope; roll: AxisEnvelope };
  readonly startedAt: number;
}

export function startCalibration(prescription?: Partial<PerAxisMax>, startedAt = 0): CalibrationState {
  return {
    prescription,
    axes: {
      yaw: { min: null, max: null, count: 0 },
      pitch: { min: null, max: null, count: 0 },
      roll: { min: null, max: null, count: 0 },
    },
    startedAt,
  };
}

const BOUND = 90;

export function feedCalibration(st: CalibrationState, s: PoseSample): CalibrationState {
  if (!s.reliable) return st;
  const fold = (e: AxisEnvelope, v: number): AxisEnvelope => {
    const c = Math.min(BOUND, Math.max(-BOUND, v));
    const min = e.min === null ? c : Math.min(e.min, c);
    const max = e.max === null ? c : Math.max(e.max, c);
    return { min, max, count: e.count + 1 };
  };
  return {
    ...st,
    axes: {
      yaw: fold(st.axes.yaw, s.angles.yaw),
      pitch: fold(st.axes.pitch, s.angles.pitch),
      roll: fold(st.axes.roll, s.angles.roll),
    },
  };
}

function finishAxis(
  axis: Axis,
  e: AxisEnvelope,
  prescribedMax: number | undefined,
  fallback: number,
): { min: number; max: number; fallbackUsed: boolean; choices: string[] } {
  const choices: string[] = [];
  if (e.count === 0 || e.min === null || e.max === null) {
    // No usable samples: conservative default, still capped by any
    // prescription (the more conservative value wins).
    let fb = fallback;
    if (prescribedMax !== undefined && Number.isFinite(prescribedMax)) {
      fb = Math.min(fb, Math.abs(prescribedMax));
      choices.push(
        `${axis}: fallback ${fallback}° capped to ${round(fb)}° by prescription max (conservative interpretation)`,
      );
    }
    return { min: -fb, max: fb, fallbackUsed: true, choices };
  }
  // 1. Include neutral.
  let min = Math.min(e.min, 0);
  let max = Math.max(e.max, 0);
  // 2. Cap at the prescription; the more conservative value wins.
  if (prescribedMax !== undefined && Number.isFinite(prescribedMax)) {
    const m = Math.abs(prescribedMax);
    const newMin = Math.max(min, -m);
    const newMax = Math.min(max, m);
    if (newMin !== min || newMax !== max) {
      choices.push(
        `${axis}: measured [${round(min)}, ${round(max)}] capped to [${round(newMin)}, ${round(newMax)}] by prescription max ${round(m)}° (conservative interpretation)`,
      );
      min = newMin;
      max = newMax;
    }
  }
  if (min > max) {
    // Cannot happen after neutral inclusion + symmetric caps, but assert.
    throw new Error(`calibration produced inverted range on ${axis}`);
  }
  return { min, max, fallbackUsed: false, choices };
}

function round(x: number): number {
  return Math.round(x * 100) / 100;
}

export function finishCalibration(st: CalibrationState): CalibrationResult {
  const yaw = finishAxis("yaw", st.axes.yaw, st.prescription?.yaw, FALLBACK_MAX.yaw);
  const pitch = finishAxis("pitch", st.axes.pitch, st.prescription?.pitch, FALLBACK_MAX.pitch);
  const roll = finishAxis("roll", st.axes.roll, st.prescription?.roll, FALLBACK_MAX.roll);

  const fallbackAxes: Axis[] = [];
  if (yaw.fallbackUsed) fallbackAxes.push("yaw");
  if (pitch.fallbackUsed) fallbackAxes.push("pitch");
  if (roll.fallbackUsed) fallbackAxes.push("roll");

  const range: SafeRange = {
    minYaw: yaw.min,
    maxYaw: yaw.max,
    minPitch: pitch.min,
    maxPitch: pitch.max,
    minRoll: roll.min,
    maxRoll: roll.max,
  };

  const conservativeChoices = [...yaw.choices, ...pitch.choices, ...roll.choices];
  if (fallbackAxes.length > 0) {
    conservativeChoices.push(
      `fallback ranges used for: ${fallbackAxes.join(", ")} (no reliable calibration samples; conservative defaults applied)`,
    );
  }

  return { range, fallbackAxes, conservativeChoices };
}
