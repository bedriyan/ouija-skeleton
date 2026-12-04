import { MAX_OPTIONS, MIN_OPTIONS } from "./defaults.js";
import { LIMITS, type AnswerOption, type Direction, type Line, type Question } from "../recipe-format.js";
import type { Axis, Movement } from "./types.js";

export interface QuestionCandidate {
  text: string;
  options: string[];
  /** Indices flagged correct. A valid candidate has exactly one. */
  correctIndices: number[];
  hint: string;
  correctReaction: string;
  wrongReaction: string;
}

export type RejectionReason =
  | "duplicate-options"
  | "wrong-correct-count"
  | "option-count-out-of-range"
  | "empty-field"
  | "text-too-long"
  | "off-topic-ghost";

export function normalizeText(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * @param maxOptions how many answer slots the prescribed movements provide
 *   (two per axis, at most four).
 */
export function validateQuestionCandidate(
  c: QuestionCandidate,
  maxOptions: number = MAX_OPTIONS,
): { ok: true } | { ok: false; reason: RejectionReason } {
  if (c.options.length < MIN_OPTIONS || c.options.length > Math.min(MAX_OPTIONS, maxOptions)) {
    return { ok: false, reason: "option-count-out-of-range" };
  }
  if ([c.text, c.hint, c.correctReaction, c.wrongReaction, ...c.options].some((s) => normalizeText(s) === "")) {
    return { ok: false, reason: "empty-field" };
  }
  if (
    [c.text, c.hint, c.correctReaction, c.wrongReaction].some((s) => s.length > LIMITS.lineTextMax) ||
    c.options.some((o) => o.length > LIMITS.optionTextMax)
  ) {
    return { ok: false, reason: "text-too-long" };
  }
  const distinct = new Set(c.options.map(normalizeText));
  if (distinct.size !== c.options.length) return { ok: false, reason: "duplicate-options" };
  const valid = new Set(c.correctIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < c.options.length));
  if (c.correctIndices.length !== 1 || valid.size !== 1) return { ok: false, reason: "wrong-correct-count" };
  return { ok: true };
}

const HOST_WORDS = /\b(ghosts?|spirits?|haunt(?:ed|ing|s)?|ouija|seance|planchette)\b/i;

/**
 * The ghost is the host, not the subject. A question about ghosts is off-topic unless the
 * patient's interests are about ghosts, spirits or the like.
 */
export function isOffTopicHostTalk(c: QuestionCandidate, topics: readonly string[]): boolean {
  if (topics.some((t) => HOST_WORDS.test(t))) return false;
  return HOST_WORDS.test([c.text, ...c.options].join(" "));
}

/** For true/false: would accepting this answer leave one kind with more than half the slots? */
export function breaksTrueFalseBalance(acceptedTrue: number, acceptedFalse: number, isTrue: boolean, total: number): boolean {
  const limit = Math.ceil(total / 2);
  return (isTrue ? acceptedTrue + 1 : acceptedFalse + 1) > limit;
}

/** True when `text` repeats a question already accepted (case/space-insensitive). */
export function isDuplicateQuestion(text: string, accepted: readonly string[]): boolean {
  const n = normalizeText(text);
  return accepted.some((a) => normalizeText(a) === n);
}

export interface AnswerSlot {
  movement: string;
  direction: Direction;
}

/** Both directions of every movement. Movements have distinct axes, so all slots are distinct. */
export function answerSlots(movementIds: readonly string[]): AnswerSlot[] {
  return movementIds.flatMap((movement) => (["negative", "positive"] as const).map((direction) => ({ movement, direction })));
}

export interface LineAudio {
  question?: string;
  hint?: string;
  correct?: string;
  wrong?: string;
}

/**
 * Turn a validated candidate into a runtime Question. The correct option is
 * moved to answer slot `questionIndex mod n`, so correct answers rotate
 * through the available head directions instead of always sitting in one.
 */
export function toRecipeQuestion(
  c: QuestionCandidate,
  id: string,
  slots: readonly AnswerSlot[],
  questionIndex: number,
  audio: LineAudio = {},
  fixedOrder = false,
): Question {
  const correct = c.correctIndices[0];
  const n = c.options.length;
  if (correct === undefined) throw new Error("candidate has no correct answer");
  if (n > slots.length) throw new Error("more options than answer slots");
  const start = fixedOrder ? 0 : (questionIndex * 2) % slots.length;
  const chosen = Array.from({ length: n }, (_, j) => slots[(start + j) % slots.length] as AnswerSlot);
  // Normally the correct answer rotates through the directions. Fixed order (true/false)
  // keeps every option on the same side in every question.
  const target = fixedOrder ? correct : questionIndex % n;
  const placed: string[] = new Array(n);
  c.options.forEach((text, i) => {
    placed[fixedOrder ? i : (((i - correct + target) % n) + n) % n] = text;
  });
  const options: AnswerOption[] = placed.map((text, j) => ({
    id: `o${j + 1}`,
    text,
    movement: (chosen[j] as AnswerSlot).movement,
    direction: (chosen[j] as AnswerSlot).direction,
  }));
  const line = (text: string, audioPath: string | undefined): Line => (audioPath ? { text, audio: audioPath } : { text });
  return {
    id,
    prompt: line(c.text, audio.question),
    hint: line(c.hint, audio.hint),
    options,
    answer: `o${target + 1}`,
    onCorrect: line(c.correctReaction, audio.correct),
    onWrong: line(c.wrongReaction, audio.wrong),
  };
}

/** Every movement should have at least one answer slot used by some question. */
export function coversEveryMovementSet(questions: readonly Question[], movementIds: readonly string[]): boolean {
  return movementIds.every((m) => questions.some((q) => q.options.some((o) => o.movement === m)));
}

export function axisOfMovement(movements: readonly Movement[], index: number): Axis {
  return (movements[index] as Movement).axis;
}

/**
 * Turn a model's JSON into candidates (not yet validated). Two shapes are accepted:
 *  - `{ text, correct, wrong: [..], hint, correctReaction, wrongReaction }` (what the forge asks for)
 *  - `{ text, answer: true|false, ... }` (true/false statements)
 *  - `{ text, options: [{ text, isCorrect }], ... }`
 * The list may be `{ questions: [...] }`, a bare array, or an array holding that object.
 */
export function parseGeminiQuestions(raw: unknown): QuestionCandidate[] {
  const list = questionList(raw);
  const s = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
  const out: QuestionCandidate[] = [];
  for (const q of list) {
    if (typeof q !== "object" || q === null) continue;
    const o = q as Record<string, unknown>;
    let options: string[] = [];
    let correctIndices: number[] = [];
    if (typeof o.answer === "boolean") {
      // True/false statement: the two answers always come in the same order.
      options = ["True", "False"];
      correctIndices = [o.answer ? 0 : 1];
    } else if (typeof o.correct === "string") {
      options = [s(o.correct), ...(Array.isArray(o.wrong) ? o.wrong.map(s) : [])];
      correctIndices = [0];
    } else {
      const opts = Array.isArray(o.options) ? o.options : [];
      for (const [i, opt] of opts.entries()) {
        const oo: Record<string, unknown> = typeof opt === "object" && opt !== null ? (opt as Record<string, unknown>) : { text: opt };
        options.push(s(oo.text));
        if (oo.isCorrect === true) correctIndices.push(i);
      }
    }
    out.push({
      text: s(o.text),
      options,
      correctIndices,
      hint: s(o.hint),
      correctReaction: s(o.correctReaction),
      wrongReaction: s(o.wrongReaction),
    });
  }
  return out;
}

function questionList(raw: unknown): unknown[] {
  if (Array.isArray(raw)) {
    if (raw.length > 0 && raw.every((x) => typeof x === "object" && x !== null && "questions" in x)) return raw.flatMap(questionList);
    return raw;
  }
  if (typeof raw === "object" && raw !== null) {
    const list = (raw as Record<string, unknown>).questions;
    if (Array.isArray(list)) return list;
  }
  return [];
}
