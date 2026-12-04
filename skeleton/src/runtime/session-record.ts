/**
 * Session records: what is saved for one play-through, and the pure
 * recorder that builds it. Everything is a derived, non-identifying
 * value (degrees, counts, ids). Camera frames never reach this module.
 */

import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";
import { rangeEdge } from "./layout.js";
import type { Direction, RecipeAxis } from "./recipe.js";

export interface DirectionMax {
  readonly negative: number;
  readonly positive: number;
}

export interface MaxAngles {
  readonly yaw: DirectionMax;
  readonly pitch: DirectionMax;
  readonly roll: DirectionMax;
}

export interface AnswerRecord {
  readonly questionId: string;
  readonly optionId: string;
  readonly correct: boolean;
  /** Id of the movement used to select the answer. */
  readonly movement?: string;
}

/** The prescribed movement as it was when the session was played. */
export interface MovementRecord {
  readonly id: string;
  readonly axis: RecipeAxis;
  readonly angleDeg: number;
  /** Prescribed reps. */
  readonly reps: number;
  /** Reps done: answers selected with this movement. */
  readonly done: number;
}

export interface SessionRecord {
  readonly gameId: string;
  readonly title: string;
  /** ISO 8601 date and time. */
  readonly date: string;
  readonly reps: number;
  /** Sum of the prescribed reps of the game's movements. */
  readonly prescribedReps: number;
  /** Largest angle reached per direction, in degrees (magnitudes, 0.1 resolution). */
  readonly maxAngles: MaxAngles;
  readonly answers: readonly AnswerRecord[];
  /** Per-movement prescription and reps done (absent in very early records). */
  readonly movements?: readonly MovementRecord[];
}

export interface SessionStore {
  save(record: SessionRecord): Promise<void>;
  /** Oldest first. */
  list(gameId?: string): Promise<SessionRecord[]>;
}

const round1 = (x: number): number => Math.round(x * 10) / 10;

export class SessionRecorder {
  private max: Record<RecipeAxis, { negative: number; positive: number }> = {
    yaw: { negative: 0, positive: 0 },
    pitch: { negative: 0, positive: 0 },
    roll: { negative: 0, positive: 0 },
  };
  private repCount = 0;
  private readonly answers: AnswerRecord[] = [];

  /**
   * Fold in one pose. The angles are clamped to the safe range first, so a
   * record can never claim more than the calibrated range allows.
   */
  sample(angles: HeadAngles, range: SafeRange): void {
    const a = clampToSafeRange(angles, range);
    for (const axis of ["yaw", "pitch", "roll"] as const) {
      const v = a[axis];
      const dir: Direction = v < 0 ? "negative" : "positive";
      this.max[axis][dir] = Math.max(this.max[axis][dir], Math.abs(v));
    }
  }

  answer(rec: AnswerRecord): void {
    this.answers.push(rec);
    this.repCount += 1;
  }

  get reps(): number {
    return this.repCount;
  }

  /** Reps done with one movement. */
  repsFor(movementId: string): number {
    return this.answers.filter((a) => a.movement === movementId).length;
  }

  /** Best angle so far in one direction, degrees (unrounded). */
  best(axis: RecipeAxis, dir: Direction): number {
    return this.max[axis][dir];
  }

  toRecord(meta: {
    gameId: string;
    title: string;
    date: Date;
    prescribedReps: number;
    movements?: ReadonlyArray<{ id: string; axis: RecipeAxis; angleDeg: number; reps: number }>;
  }): SessionRecord {
    const dir = (axis: RecipeAxis): DirectionMax => ({
      negative: round1(this.max[axis].negative),
      positive: round1(this.max[axis].positive),
    });
    return {
      gameId: meta.gameId,
      title: meta.title,
      date: meta.date.toISOString(),
      reps: this.repCount,
      prescribedReps: meta.prescribedReps,
      maxAngles: { yaw: dir("yaw"), pitch: dir("pitch"), roll: dir("roll") },
      answers: [...this.answers],
      ...(meta.movements
        ? { movements: meta.movements.map((m) => ({ id: m.id, axis: m.axis, angleDeg: m.angleDeg, reps: m.reps, done: this.repsFor(m.id) })) }
        : {}),
    };
  }
}

/** Largest angle reached in any direction. */
export function largestAngle(m: MaxAngles): number {
  return Math.max(m.yaw.negative, m.yaw.positive, m.pitch.negative, m.pitch.positive, m.roll.negative, m.roll.positive);
}

/** True if no recorded direction exceeds the range edge on its side (with the 0.1 rounding). */
export function withinRange(m: MaxAngles, range: SafeRange): boolean {
  for (const axis of ["yaw", "pitch", "roll"] as const) {
    for (const dir of ["negative", "positive"] as const) {
      if (m[axis][dir] > Math.max(0, rangeEdge(range, axis, dir)) + 0.05) return false;
    }
  }
  return true;
}

/** Shape check for records read back from storage. */
export function isSessionRecord(v: unknown): v is SessionRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Partial<SessionRecord>;
  const dirOk = (d: unknown): boolean =>
    typeof d === "object" && d !== null && Number.isFinite((d as DirectionMax).negative) && Number.isFinite((d as DirectionMax).positive);
  const m = r.maxAngles as Partial<MaxAngles> | undefined;
  return (
    typeof r.gameId === "string" &&
    typeof r.title === "string" &&
    typeof r.date === "string" &&
    Number.isFinite(r.reps) &&
    Number.isFinite(r.prescribedReps) &&
    m !== undefined &&
    dirOk(m.yaw) &&
    dirOk(m.pitch) &&
    dirOk(m.roll) &&
    Array.isArray(r.answers)
  );
}

export class MemorySessionStore implements SessionStore {
  private readonly records: SessionRecord[] = [];
  async save(record: SessionRecord): Promise<void> {
    this.records.push(record);
  }
  async list(gameId?: string): Promise<SessionRecord[]> {
    return this.records.filter((r) => gameId === undefined || r.gameId === gameId);
  }
}
