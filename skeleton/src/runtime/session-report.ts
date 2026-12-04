/**
 * The end-of-game report (pure): a short, plain summary a player can show
 * their physiotherapist. Angles are the best reached in each direction, inside
 * the calibrated range, rounded and marked approximate. It is a progress
 * indicator from a game, never a clinical measurement.
 */

import type { SessionRecord } from "./session-record.js";
import type { Direction, RecipeAxis } from "./recipe.js";

export const REPORT_NOTE = "Progress indicator, not a clinical measurement. Angles come from a webcam game and are approximate.";

const DIR_WORDS: Record<RecipeAxis, Record<Direction, string>> = {
  yaw: { negative: "Turn left", positive: "Turn right" },
  pitch: { negative: "Chin down", positive: "Chin up" },
  roll: { negative: "Tilt left", positive: "Tilt right" },
};
const AXIS_WORDS: Record<RecipeAxis, string> = { yaw: "Turns (left and right)", pitch: "Nods (down and up)", roll: "Tilts (left and right)" };

export interface SessionReport {
  readonly heading: string;
  readonly rows: ReadonlyArray<readonly [string, string]>;
  readonly note: string;
  /** The same content as plain text, for download. */
  readonly text: string;
}

export function sessionReport(record: SessionRecord, jerkPauses: number): SessionReport {
  const d = new Date(record.date);
  const date = Number.isNaN(d.getTime())
    ? record.date
    : d.toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric" }) + ", " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const rows: Array<readonly [string, string]> = [
    ["Date", date],
    ["Game", record.title],
    ["Reps done", `${record.reps} of ${record.prescribedReps} in the plan`],
  ];
  const axes = new Set<RecipeAxis>();
  for (const m of record.movements ?? []) {
    axes.add(m.axis);
    rows.push([AXIS_WORDS[m.axis], `${m.done} of ${m.reps} reps, prescribed ${Math.round(m.angleDeg)}°`]);
  }
  if (axes.size === 0) for (const a of ["yaw", "pitch", "roll"] as const) if (record.maxAngles[a].negative > 0 || record.maxAngles[a].positive > 0) axes.add(a);
  for (const axis of ["yaw", "pitch", "roll"] as const) {
    if (!axes.has(axis)) continue;
    for (const dir of ["negative", "positive"] as const) {
      rows.push([`Best: ${DIR_WORDS[axis][dir].toLowerCase()}`, `approx. ${Math.round(record.maxAngles[axis][dir])}°`]);
    }
  }
  rows.push(["Pauses for sudden movement", jerkPauses === 0 ? "none" : String(jerkPauses)]);
  const heading = "Session report";
  const text = [heading, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", REPORT_NOTE, "A game for entertainment; your physiotherapist's prescription and judgment come first.", ""].join("\n");
  return { heading, rows, note: REPORT_NOTE, text };
}
