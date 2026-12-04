/**
 * Shared fast-check generators for the head-motion property tests.
 */

import fc from "fast-check";
import type { HeadAngles, SafeRange } from "../angles.js";
import type { PoseSample } from "./types.js";

export const angleArb: fc.Arbitrary<number> = fc.double({ min: -90, max: 90, noNaN: true });

export const anglesArb: fc.Arbitrary<HeadAngles> = fc.record({
  yaw: angleArb,
  pitch: angleArb,
  roll: angleArb,
});

const axisRangeArb = fc
  .record({
    min: fc.double({ min: -90, max: 0, noNaN: true }),
    max: fc.double({ min: 0, max: 90, noNaN: true }),
  })
  .filter((r) => r.min <= 0 && r.max >= 0 && r.min <= r.max);

export const safeRangeArb: fc.Arbitrary<SafeRange> = fc.record({
  minYaw: axisRangeArb,
  minPitch: axisRangeArb,
  minRoll: axisRangeArb,
}).chain((mins) =>
  fc.record({
    maxYaw: axisRangeArb,
    maxPitch: axisRangeArb,
    maxRoll: axisRangeArb,
  }).map(
    (maxes): SafeRange => ({
      minYaw: mins.minYaw.min,
      maxYaw: maxes.maxYaw.max,
      minPitch: mins.minPitch.min,
      maxPitch: maxes.maxPitch.max,
      minRoll: mins.minRoll.min,
      maxRoll: maxes.maxRoll.max,
    }),
  ),
);

/** Sample with a drawn timestamp (caller sequences them). */
const rawSampleArb = fc.record({
  t: fc.constant(0),
  angles: anglesArb,
  faceSpread: fc.option(fc.double({ min: 0.001, max: 0.5, noNaN: true }), { nil: null }),
  reliable: fc.constant(true),
});

/**
 * Non-empty stream of PoseSamples with strictly increasing timestamps
 * (positive inter-arrival deltas 1–100 ms).
 */
export const sampleStreamArb: fc.Arbitrary<PoseSample[]> = fc
  .array(fc.tuple(rawSampleArb, fc.integer({ min: 1, max: 100 })), { minLength: 1, maxLength: 60 })
  .map((pairs) => {
    let t = 0;
    return pairs.map(([s, dt]) => {
      t += dt;
      return { ...s, t } as PoseSample;
    });
  });

export const targetSpecArb: fc.Arbitrary<{
  id: string;
  angles: HeadAngles;
  zoneRadiusDeg: number;
}> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 4 }),
  angles: fc.record({
    yaw: fc.double({ min: -200, max: 200, noNaN: true }),
    pitch: fc.double({ min: -200, max: 200, noNaN: true }),
    roll: fc.double({ min: -200, max: 200, noNaN: true }),
  }),
  zoneRadiusDeg: fc.double({ min: 2, max: 20 }),
});

export interface DwellTick {
  now: number;
  inZone: boolean;
  paused: boolean;
}

/** Sequences of { now, inZone, paused } with strictly increasing `now`. */
export const dwellEpisodeArb: fc.Arbitrary<DwellTick[]> = fc
  .array(fc.tuple(fc.boolean(), fc.boolean(), fc.integer({ min: 1, max: 120 })), {
    minLength: 1,
    maxLength: 80,
  })
  .map((rows) => {
    let now = 0;
    return rows.map(([inZone, paused, dt]) => {
      now += dt;
      return { now, inZone, paused } satisfies DwellTick;
    });
  });
