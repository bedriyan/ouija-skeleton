import { clampToSafeRange, type HeadAngles, type SafeRange } from "../../angles.js";
import type { Axis, Movement } from "./types.js";

/**
 * Symmetric safe range around neutral, one amplitude per axis. Axes with no
 * prescribed movement get a zero range: neutral only.
 */
export function deriveSafeRange(movements: readonly Movement[]): SafeRange {
  const amp: Record<Axis, number> = { yaw: 0, pitch: 0, roll: 0 };
  for (const m of movements) amp[m.axis] = Math.max(amp[m.axis], m.amplitudeDeg);
  return {
    minYaw: 0 - amp.yaw,
    maxYaw: amp.yaw,
    minPitch: 0 - amp.pitch,
    maxPitch: amp.pitch,
    minRoll: 0 - amp.roll,
    maxRoll: amp.roll,
  };
}

/** The only place the forge calls the engine's clamp. */
export function clampTargetAmplitude(amplitudeDeg: number, axis: Axis, range: SafeRange): number {
  const angles: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
  angles[axis] = amplitudeDeg;
  return clampToSafeRange(angles, range)[axis];
}
