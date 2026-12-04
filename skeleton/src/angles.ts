/**
 * All head-pose values in this engine are angles in degrees, never screen
 * pixels. Positive rotations follow the right-hand rule per axis:
 * yaw (turn), pitch (nod), roll (tilt).
 *
 * Left and right are always the player's own left and right, never the
 * camera image's (the camera image is not mirrored).
 */

export interface HeadAngles {
  /** Left/right turn, -90 (full left) .. 90 (full right), 0 = neutral. */
  yaw: number;
  /** Up/down nod, -90 (chin down) .. 90 (chin up), 0 = neutral. */
  pitch: number;
  /** Side tilt, -90 (toward the left shoulder) .. 90 (toward the right shoulder), 0 = neutral. */
  roll: number;
}

export interface SafeRange {
  minYaw: number;
  maxYaw: number;
  minPitch: number;
  maxPitch: number;
  minRoll: number;
  maxRoll: number;
}

/**
 * Clamp head angles to a calibrated safe range. The engine must never
 * request, target, or score a movement outside the calibrated range, so any
 * angle we produce passes through this function.
 */
export function clampToSafeRange(angles: HeadAngles, range: SafeRange): HeadAngles {
  return {
    yaw: clamp(angles.yaw, range.minYaw, range.maxYaw),
    pitch: clamp(angles.pitch, range.minPitch, range.maxPitch),
    roll: clamp(angles.roll, range.minRoll, range.maxRoll),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
