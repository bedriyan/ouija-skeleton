import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SafeRange } from "../angles.js";
import { CHART_LABEL, chartModel, renderSeriesSvg } from "./chart.js";
import {
  MemorySessionStore,
  SessionRecorder,
  isSessionRecord,
  largestAngle,
  withinRange,
  type SessionRecord,
} from "./session-record.js";

const side = (max: number) => fc.double({ min: 0, max, noNaN: true });
const rangeArb: fc.Arbitrary<SafeRange> = fc
  .tuple(side(60), side(60), side(40), side(40), side(30), side(30))
  .map(([a, b, c, d, e, f]) => ({ minYaw: -a, maxYaw: b, minPitch: -c, maxPitch: d, minRoll: -e, maxRoll: f }));
const angle = fc.double({ min: -90, max: 90, noNaN: true });
const pose = fc.record({ yaw: angle, pitch: angle, roll: angle });
const r1 = (x: number): number => Math.round(x * 10) / 10;

describe("SessionRecorder", () => {
  it("property: max per direction is the largest clamped magnitude, and never beyond the range", () => {
    fc.assert(
      fc.property(fc.array(pose, { maxLength: 40 }), rangeArb, (poses, range) => {
        const rec = new SessionRecorder();
        const expected = { yaw: [0, 0], pitch: [0, 0], roll: [0, 0] } as Record<"yaw" | "pitch" | "roll", [number, number]>;
        const lim = {
          yaw: [range.minYaw, range.maxYaw],
          pitch: [range.minPitch, range.maxPitch],
          roll: [range.minRoll, range.maxRoll],
        } as const;
        for (const p of poses) {
          rec.sample(p, range);
          for (const axis of ["yaw", "pitch", "roll"] as const) {
            const c = Math.min(lim[axis][1], Math.max(lim[axis][0], p[axis]));
            if (c < 0) expected[axis][0] = Math.max(expected[axis][0], -c);
            else expected[axis][1] = Math.max(expected[axis][1], c);
          }
        }
        const out = rec.toRecord({ gameId: "g", title: "t", date: new Date(0), prescribedReps: 3 });
        for (const axis of ["yaw", "pitch", "roll"] as const) {
          expect(out.maxAngles[axis].negative).toBe(r1(expected[axis][0]));
          expect(out.maxAngles[axis].positive).toBe(r1(expected[axis][1]));
        }
        expect(withinRange(out.maxAngles, range)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("counts reps and keeps answers in order", () => {
    const rec = new SessionRecorder();
    rec.answer({ questionId: "q1", optionId: "a", correct: true });
    rec.answer({ questionId: "q2", optionId: "b", correct: false });
    const out = rec.toRecord({ gameId: "g", title: "t", date: new Date("2025-01-02T03:04:05Z"), prescribedReps: 9 });
    expect(out.reps).toBe(2);
    expect(out.prescribedReps).toBe(9);
    expect(out.date).toBe("2025-01-02T03:04:05.000Z");
    expect(out.answers.map((a) => a.optionId)).toEqual(["a", "b"]);
    expect(isSessionRecord(out)).toBe(true);
    expect(isSessionRecord({ nope: 1 })).toBe(false);
  });

  it("memory store lists oldest data per game", async () => {
    const s = new MemorySessionStore();
    const mk = (gameId: string): SessionRecord =>
      new SessionRecorder().toRecord({ gameId, title: gameId, date: new Date(), prescribedReps: 1 });
    await s.save(mk("a"));
    await s.save(mk("b"));
    expect((await s.list("a")).length).toBe(1);
    expect((await s.list()).length).toBe(2);
  });
});

describe("chart", () => {
  const mk = (day: number, reps: number, yaw: number): SessionRecord => {
    const rec = new SessionRecorder();
    for (let i = 0; i < reps; i++) rec.answer({ questionId: `q${i}`, optionId: "a", correct: true });
    rec.sample({ yaw, pitch: 0, roll: 0 }, { minYaw: -60, maxYaw: 60, minPitch: -10, maxPitch: 10, minRoll: -10, maxRoll: 10 });
    return rec.toRecord({ gameId: "g", title: "t", date: new Date(Date.UTC(2025, 0, day, 12)), prescribedReps: 5 });
  };

  it("keeps the latest 12 sessions, oldest first", () => {
    const records = Array.from({ length: 20 }, (_, i) => mk(i + 1, i, 10 + i));
    const m = chartModel(records);
    expect(m.reps.length).toBe(12);
    expect(m.reps.map((p) => p.value)).toEqual(Array.from({ length: 12 }, (_, i) => i + 8));
    expect(m.angle[11]?.value).toBe(largestAngle(records[19]!.maxAngles));
  });

  it("renders labelled SVG, escapes text, and handles no sessions", () => {
    const svg = renderSeriesSvg(chartModel([mk(1, 3, 20), mk(2, 4, 25)]).reps, "bars", "Reps <b>", "reps");
    expect(svg).toContain("<svg");
    expect(svg).toContain(CHART_LABEL.replace(/&/g, "&amp;"));
    expect(svg).not.toContain("<b>");
    expect(renderSeriesSvg([], "line", "x", "")).toContain("No sessions yet");
  });

  it("the label never claims treatment or measurement of a condition", () => {
    expect(CHART_LABEL.toLowerCase()).toBe("progress indicator, not a clinical measurement");
  });
});
