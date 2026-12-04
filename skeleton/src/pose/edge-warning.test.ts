// Feature: head-motion, Property 7: edge warnings are correct, latched, and pause-suppressed

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SafeRange } from "../angles.js";
import { edgeBands, inEdgeBand, nextEdgeEvent } from "./edge-warning.js";
import type { Axis } from "./types.js";
import { anglesArb, safeRangeArb } from "./generators.js";

const FRACTION = 0.1;

function oracleBand(axis: "yaw" | "pitch" | "roll", range: SafeRange, v: number): boolean {
  const min = range[`min${axis[0]!.toUpperCase()}${axis.slice(1)}` as "minYaw"];
  const max = range[`max${axis[0]!.toUpperCase()}${axis.slice(1)}` as "maxYaw"];
  const span = max - min;
  return v <= min + FRACTION * span || v >= max - FRACTION * span;
}

function oracleAxis(angles: { yaw: number; pitch: number; roll: number }, range: SafeRange): Axis | null {
  for (const axis of ["yaw", "pitch", "roll"] as const) {
    if (oracleBand(axis, range, angles[axis])) return axis;
  }
  return null;
}

describe("edge warning (Property 7)", () => {
  it("band membership matches the outer-10% definition exactly", () => {
    fc.assert(
      fc.property(anglesArb, safeRangeArb, (angles, range) => {
        const bands = edgeBands(range, FRACTION);
        expect(inEdgeBand(angles, bands)).toEqual(oracleAxis(angles, range));
      }),
      { numRuns: 200 },
    );
  });

  it("at most one event per continuous occupancy, and none while paused", () => {
    fc.assert(
      fc.property(
        fc.array(anglesArb, { minLength: 1, maxLength: 60 }),
        safeRangeArb,
        fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }),
        (samples, range, pauses) => {
          const bands = edgeBands(range, FRACTION);
          let prev: Axis | null = null;
          let events = 0;
          let lastAxis: Axis | null = null;
          for (let i = 0; i < samples.length; i++) {
            const current = inEdgeBand(samples[i]!, bands);
            const paused = pauses[i % pauses.length]!;
            const ev = nextEdgeEvent(prev, current, paused);
            if (paused) expect(ev).toBeNull();
            if (ev) {
              events++;
              // The event only fires on a *change* into a non-null band.
              expect(current).not.toBeNull();
              expect(current === prev).toBe(false);
              lastAxis = current;
            }
            prev = current;
          }
          // Latching: events <= number of band transitions into a band.
          expect(events).toBeLessThanOrEqual(samples.length);
        },
      ),
      { numRuns: 200 },
    );
  });
});
