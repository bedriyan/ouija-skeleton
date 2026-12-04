// Feature: head-motion, Property 4: dwell never fires early, and fires exactly once per episode

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDwell, tickDwell } from "./dwell.js";
import { dwellEpisodeArb, type DwellTick } from "./generators.js";

const DWELL_MS = 500;

/** Independent oracle: un-paused in-zone time of the current episode, and episode id. */
function oracle(ticks: DwellTick[]): { firesAt: Set<number>; fills: Map<number, number> } {
  const firesAt = new Set<number>();
  const fills = new Map<number, number>();
  let acc = 0;
  let armed = true;
  let lastAdv: number | null = null;
  for (const { now, inZone, paused } of ticks) {
    const advancing = inZone && !paused;
    if (advancing) {
      if (armed) acc += lastAdv === null ? 0 : now - lastAdv;
      lastAdv = now;
      if (armed && acc >= DWELL_MS) {
        armed = false;
        acc = Math.min(acc, DWELL_MS);
        firesAt.add(now);
      }
    } else if (!inZone) {
      acc = 0;
      armed = true;
      lastAdv = null;
    } else {
      lastAdv = null;
    }
    fills.set(now, Math.min(1, acc / DWELL_MS));
  }
  return { firesAt, fills };
}

describe("dwell (Property 4)", () => {
  it("fires only when un-paused in-zone episode time reached dwellMs; fill in [0,1]; never early", () => {
    fc.assert(
      fc.property(dwellEpisodeArb, (ticks) => {
        const st = createDwell(DWELL_MS);
        const o = oracle(ticks);
        const fired: number[] = [];
        for (const { now, inZone, paused } of ticks) {
          const out = tickDwell(st, now, inZone, paused);
          expect(out.fill).toBeGreaterThanOrEqual(0);
          expect(out.fill).toBeLessThanOrEqual(1);
          expect(out.fill).toBeCloseTo(o.fills.get(now) ?? 0, 9);
          if (out.selected) fired.push(now);
        }
        expect(fired).toEqual([...o.firesAt]);
      }),
      { numRuns: 200 },
    );
  });

  it("no accumulation while paused: a fully-paused in-zone stream never selects", () => {
    fc.assert(
      fc.property(dwellEpisodeArb, (ticks) => {
        const st = createDwell(DWELL_MS);
        for (const { now, inZone } of ticks) {
          const out = tickDwell(st, now, inZone, true);
          expect(out.selected).toBe(false);
          expect(out.fill).toBe(0);
        }
      }),
      { numRuns: 100 },
    );
  });
});
