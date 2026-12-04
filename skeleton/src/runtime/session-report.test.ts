import { describe, expect, it } from "vitest";
import { REPORT_NOTE, sessionReport } from "./session-report.js";
import type { SessionRecord } from "./session-record.js";

const record: SessionRecord = {
  gameId: "demo",
  title: "Lantern Square Trivia",
  date: "2026-12-04T21:00:00.000Z",
  reps: 3,
  prescribedReps: 10,
  maxAngles: { yaw: { negative: 24.6, positive: 22.1 }, pitch: { negative: 0, positive: 0 }, roll: { negative: 0, positive: 0 } },
  answers: [],
  movements: [{ id: "turn", axis: "yaw", angleDeg: 25, reps: 6, done: 3 }],
};

describe("session report", () => {
  it("lists date, game, reps against the plan, best angles marked approx., jerk pauses and the note", () => {
    const r = sessionReport(record, 2);
    const map = Object.fromEntries(r.rows);
    expect(map["Game"]).toBe("Lantern Square Trivia");
    expect(map["Reps done"]).toBe("3 of 10 in the plan");
    expect(map["Best: turn left"]).toBe("approx. 25°");
    expect(map["Best: turn right"]).toBe("approx. 22°");
    expect(map["Best: chin up"]).toBeUndefined();
    expect(map["Pauses for sudden movement"]).toBe("2");
    expect(map["Date"]).toMatch(/2026/);
    expect(r.text).toContain(REPORT_NOTE);
    expect(r.note).toMatch(/Progress indicator, not a clinical measurement/);
  });
});
