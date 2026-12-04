/**
 * The point cloud for the head avatar: a generic head, neck and shoulder
 * line, a few hundred points, built once and deterministic (no randomness).
 * It is a silhouette, not a likeness of anyone.
 *
 * Model space, in head units (the skull is about 1 tall):
 *   +x is the player's right, +y is up, +z points out of the screen toward
 *   the viewer. The nose points along +z at neutral: the bust faces the
 *   viewer like a mirror, so turning right moves the nose toward screen right.
 */

export interface BustModel {
  readonly count: number;
  /** x, y, z per point. */
  readonly positions: Float32Array;
  /** Outward unit normal per point, for soft lighting. */
  readonly normals: Float32Array;
  /** 1 = moves with the head, 0 = stays put (the shoulders), between = the neck. */
  readonly follow: Float32Array;
}

/** The neck top: the head turns, nods and tilts about this point. */
export const PIVOT = { x: 0, y: -0.33, z: -0.06 } as const;

/** Index ranges (inclusive start, exclusive end) of the named parts, for tests and tuning. */
export interface BustParts {
  readonly skull: readonly [number, number];
  readonly nose: readonly [number, number];
  readonly ears: readonly [number, number];
  readonly neck: readonly [number, number];
  readonly shoulders: readonly [number, number];
}

const SKULL_POINTS = 230;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

interface Builder {
  pos: number[];
  nrm: number[];
  fol: number[];
}

function push(b: Builder, p: [number, number, number], n: [number, number, number], follow: number): void {
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  b.pos.push(p[0], p[1], p[2]);
  b.nrm.push(n[0] / len, n[1] / len, n[2] / len);
  b.fol.push(follow);
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function build(): { model: BustModel; parts: BustParts } {
  const b: Builder = { pos: [], nrm: [], fol: [] };

  // Skull: Fibonacci-distributed points on an ellipsoid, with the jaw narrowed
  // and the chin pushed forward so the profile reads as a head, not a ball.
  const cy = 0.16;
  const rx = 0.4;
  const ry = 0.5;
  const rz = 0.46;
  const skullStart = b.pos.length / 3;
  for (let i = 0; i < SKULL_POINTS; i++) {
    const v = 1 - (2 * (i + 0.5)) / SKULL_POINTS; // 1 (crown) .. -1 (chin)
    const ring = Math.sqrt(1 - v * v);
    const phi = i * GOLDEN_ANGLE;
    let ux = Math.cos(phi) * ring;
    const uy = v;
    let uz = Math.sin(phi) * ring;
    // Below the cheekbones the head narrows toward the chin.
    const jaw = smoothstep(0.1, -1, uy);
    ux *= 1 - 0.38 * jaw;
    uz *= 1 - 0.18 * jaw;
    const x = ux * rx;
    const y = cy + uy * ry;
    const z = uz * rz + (uz > 0 ? 0.04 * jaw : 0);
    push(b, [x, y, z], [ux / rx, uy / ry, uz / rz], 1);
  }
  const skullEnd = b.pos.length / 3;

  // Nose: a short ridge from the brow to the tip, plus a flat base so it reads in profile and head-on.
  const noseStart = skullEnd;
  const ridge = 11;
  for (let i = 0; i < ridge; i++) {
    const t = i / (ridge - 1);
    push(b, [0, 0.13 - 0.2 * t, 0.43 + 0.3 * Math.sin(t * Math.PI * 0.5)], [0, 0.4, 1], 1);
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      push(b, [side * (0.04 + 0.03 * k), -0.07 - 0.01 * k, 0.62 - 0.05 * k], [side, -0.2, 0.8], 1);
    }
  }
  const noseEnd = b.pos.length / 3;

  // Ears: a small oval ring on each side, sticking out slightly.
  const earStart = noseEnd;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      push(b, [side * (0.405 + 0.03 * Math.cos(a)), 0.12 + 0.1 * Math.sin(a), -0.03 + 0.065 * Math.cos(a + 0.6)], [side, 0, 0], 1);
    }
  }
  const earEnd = b.pos.length / 3;

  // Neck: rings of points from below the jaw to the base, slightly behind the head's centre.
  const neckStart = earEnd;
  const rings = 6;
  const perRing = 14;
  const neckTop = -0.3;
  const neckBottom = -0.88;
  for (let r = 0; r < rings; r++) {
    const t = r / (rings - 1);
    const y = neckTop + (neckBottom - neckTop) * t;
    const radius = 0.18 + 0.03 * t;
    const follow = smoothstep(neckBottom, neckTop, y);
    for (let i = 0; i < perRing; i++) {
      const a = ((i + (r % 2) * 0.5) / perRing) * Math.PI * 2;
      push(b, [Math.cos(a) * radius, y, -0.06 + Math.sin(a) * radius * 0.9], [Math.cos(a), 0, Math.sin(a)], follow);
    }
  }
  const neckEnd = b.pos.length / 3;

  // Shoulders: a low curved line so the figure reads as a bust and the neck has somewhere to stand.
  const shoulderStart = neckEnd;
  const shoulderPoints = 26;
  for (let i = 0; i < shoulderPoints; i++) {
    const t = (i / (shoulderPoints - 1)) * 2 - 1;
    const x = t * 0.78;
    const y = -0.88 - 0.16 * t * t;
    push(b, [x, y, -0.06 + 0.05 * (1 - t * t)], [0, 1, 0.3], 0);
  }
  const shoulderEnd = b.pos.length / 3;

  return {
    model: {
      count: b.fol.length,
      positions: Float32Array.from(b.pos),
      normals: Float32Array.from(b.nrm),
      follow: Float32Array.from(b.fol),
    },
    parts: {
      skull: [skullStart, skullEnd],
      nose: [noseStart, noseEnd],
      ears: [earStart, earEnd],
      neck: [neckStart, neckEnd],
      shoulders: [shoulderStart, shoulderEnd],
    },
  };
}

const built = build();

export const BUST: BustModel = built.model;
export const BUST_PARTS: BustParts = built.parts;
