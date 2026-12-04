/**
 * Pure maths for the head avatar: rotate the bust by head angles (degrees)
 * and project it to canvas pixels. No DOM. Pixels exist only here, as a
 * rendering detail of the avatar; the angles in are the engine's angles.
 *
 * Signs follow ../angles.ts, seen as in a mirror (the bust faces the viewer):
 *   yaw   > 0  nose toward screen right (the player's right)
 *   pitch > 0  nose and chin up
 *   roll  > 0  top of the head toward screen right (the player's right shoulder)
 */

import type { HeadAngles } from "../angles.js";
import type { BustModel } from "./bust-model.js";
import { PIVOT } from "./bust-model.js";

/** Floats written per point by `projectBust`: x, y (pixels), depth 0..1 (1 = nearest), light 0..1. */
export const STRIDE = 4;

export interface ViewParams {
  /** Canvas side in CSS pixels. */
  readonly size: number;
}

/** Camera distance in head units. Larger is flatter, smaller is more perspective. */
export const CAMERA_DISTANCE = 3.4;
/** Model y that lands at the vertical centre of the canvas (centres head, neck and shoulders). */
const CENTER_Y = -0.2;
/** Head units to pixels, as a fraction of the canvas side. */
const UNIT_PER_SIZE = 0.44;
/** Depth range of the model after rotation, for normalising brightness. */
const DEPTH_MIN = -0.7;
const DEPTH_MAX = 0.75;
/** Fixed light in view space, from the upper left and the front. Normalised below. */
const LIGHT = (() => {
  const l = [-0.45, 0.6, 0.66] as const;
  const n = Math.hypot(l[0], l[1], l[2]);
  return [l[0] / n, l[1] / n, l[2] / n] as const;
})();

const RAD = Math.PI / 180;

/** 3x3 rotation, row-major: turn (yaw), then nod (pitch), then tilt (roll). */
export function rotationMatrix(angles: HeadAngles, out: Float32Array | number[] = new Float32Array(9)): Float32Array | number[] {
  const cy = Math.cos(angles.yaw * RAD);
  const sy = Math.sin(angles.yaw * RAD);
  const cp = Math.cos(angles.pitch * RAD);
  const sp = Math.sin(angles.pitch * RAD);
  const cr = Math.cos(angles.roll * RAD);
  const sr = Math.sin(angles.roll * RAD);
  // Yaw about y: x' = x cy + z sy,  z' = -x sy + z cy.
  // Pitch about x: y' = y cp + z sp, z' = -y sp + z cp.
  // Roll about z: x' = x cr + y sr,  y' = -x sr + y cr.
  const m00 = cy;
  const m02 = sy;
  const m11 = 1;
  const m20 = -sy;
  const m22 = cy;
  // After yaw: rows are (m00,0,m02), (0,1,0), (m20,0,m22). Apply pitch.
  const p00 = m00;
  const p02 = m02;
  const p10 = sp * m20;
  const p11 = cp * m11;
  const p12 = sp * m22;
  const p20 = cp * m20;
  const p21 = -sp * m11;
  const p22 = cp * m22;
  // Apply roll.
  out[0] = cr * p00 + sr * p10;
  out[1] = sr * p11;
  out[2] = cr * p02 + sr * p12;
  out[3] = -sr * p00 + cr * p10;
  out[4] = cr * p11;
  out[5] = -sr * p02 + cr * p12;
  out[6] = p20;
  out[7] = p21;
  out[8] = p22;
  return out;
}

/**
 * Rotate and project every point into `out` (length >= count * STRIDE).
 * Points with `follow` < 1 (the neck, the shoulders) move only part of the
 * way, so the neck bends and the shoulders stay still. Allocation free.
 */
export function projectBust(model: BustModel, angles: HeadAngles, view: ViewParams, out: Float32Array): void {
  const r = rotationMatrix(angles, new Float32Array(9)) as Float32Array;
  const r0 = r[0]!, r1 = r[1]!, r2 = r[2]!, r3 = r[3]!, r4 = r[4]!, r5 = r[5]!, r6 = r[6]!, r7 = r[7]!, r8 = r[8]!;
  const half = view.size / 2;
  const unit = view.size * UNIT_PER_SIZE;
  const { positions: pos, normals: nrm, follow } = model;
  for (let i = 0, p = 0, o = 0; i < model.count; i++, p += 3, o += STRIDE) {
    const x = pos[p]!;
    const y = pos[p + 1]!;
    const z = pos[p + 2]!;
    const w = follow[i]!;
    const dx = x - PIVOT.x;
    const dy = y - PIVOT.y;
    const dz = z - PIVOT.z;
    const rx = PIVOT.x + r0 * dx + r1 * dy + r2 * dz;
    const ry = PIVOT.y + r3 * dx + r4 * dy + r5 * dz;
    const rz = PIVOT.z + r6 * dx + r7 * dy + r8 * dz;
    const fx = x + w * (rx - x);
    const fy = y + w * (ry - y);
    const fz = z + w * (rz - z);

    const nx = nrm[p]!;
    const ny = nrm[p + 1]!;
    const nz = nrm[p + 2]!;
    const tx = nx + w * (r0 * nx + r1 * ny + r2 * nz - nx);
    const ty = ny + w * (r3 * nx + r4 * ny + r5 * nz - ny);
    const tz = nz + w * (r6 * nx + r7 * ny + r8 * nz - nz);

    const s = CAMERA_DISTANCE / (CAMERA_DISTANCE - fz);
    out[o] = half + fx * s * unit;
    out[o + 1] = half - (fy - CENTER_Y) * s * unit;
    out[o + 2] = Math.min(1, Math.max(0, (fz - DEPTH_MIN) / (DEPTH_MAX - DEPTH_MIN)));
    out[o + 3] = Math.max(0, tx * LIGHT[0] + ty * LIGHT[1] + tz * LIGHT[2]);
  }
}

export interface DotStyle {
  /** 0..1 */
  readonly alpha: number;
  /** CSS pixels */
  readonly radius: number;
}

/** Nearer dots are brighter and bigger; the light adds a soft shading on top. */
export function dotStyle(depth: number, light: number, size: number): DotStyle {
  const d = Math.min(1, Math.max(0, depth));
  const l = Math.min(1, Math.max(0, light));
  const alpha = (0.14 + 0.86 * Math.pow(d, 1.5)) * (0.55 + 0.45 * l);
  const radius = (0.9 + 1.5 * d) * (size / 190);
  return { alpha, radius };
}
