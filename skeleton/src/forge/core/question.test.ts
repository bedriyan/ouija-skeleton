import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { getFallbackQuestion } from "./fallback-content.js";
import {
  answerSlots,
  breaksTrueFalseBalance,
  isOffTopicHostTalk,
  coversEveryMovementSet,
  isDuplicateQuestion,
  parseGeminiQuestions,
  toRecipeQuestion,
  validateQuestionCandidate,
  type QuestionCandidate,
} from "./question.js";

const word = fc.string({ minLength: 1, maxLength: 8 }).filter((s) => s.trim() !== "");
const candidate = fc.record({
  text: word,
  options: fc.array(word, { maxLength: 6 }),
  correctIndices: fc.array(fc.integer({ min: -1, max: 6 }), { maxLength: 3 }),
  hint: word,
  correctReaction: word,
  wrongReaction: word,
}) as fc.Arbitrary<QuestionCandidate>;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

describe("validateQuestionCandidate", () => {
  it("accepts exactly when 2-4 distinct options and exactly one valid correct index", () => {
    fc.assert(
      fc.property(candidate, (c) => {
        const expected =
          c.options.length >= 2 &&
          c.options.length <= 4 &&
          new Set(c.options.map(norm)).size === c.options.length &&
          c.correctIndices.length === 1 &&
          (c.correctIndices[0] as number) >= 0 &&
          (c.correctIndices[0] as number) < c.options.length;
        expect(validateQuestionCandidate(c).ok).toBe(expected);
      }),
      { numRuns: 500 },
    );
  });
  it("names the specific violation", () => {
    const base: QuestionCandidate = { text: "q", options: ["a", "b"], correctIndices: [0], hint: "h", correctReaction: "c", wrongReaction: "w" };
    expect(validateQuestionCandidate({ ...base, options: ["a", "A "] })).toEqual({ ok: false, reason: "duplicate-options" });
    expect(validateQuestionCandidate({ ...base, correctIndices: [0, 1] })).toEqual({ ok: false, reason: "wrong-correct-count" });
    expect(validateQuestionCandidate({ ...base, correctIndices: [] })).toEqual({ ok: false, reason: "wrong-correct-count" });
    expect(validateQuestionCandidate({ ...base, options: ["a"] })).toEqual({ ok: false, reason: "option-count-out-of-range" });
    expect(validateQuestionCandidate({ ...base, options: ["a", "b", "c", "d", "e"] })).toEqual({ ok: false, reason: "option-count-out-of-range" });
    expect(validateQuestionCandidate({ ...base, options: ["a", "b", "c"] }, 2)).toEqual({ ok: false, reason: "option-count-out-of-range" });
    expect(validateQuestionCandidate({ ...base, options: ["a", "b"], text: "x".repeat(201) })).toEqual({ ok: false, reason: "text-too-long" });
  });
  it("every fallback question is valid", () => {
    for (let i = 0; i < 12; i++) expect(validateQuestionCandidate(getFallbackQuestion(i, 2), 2).ok).toBe(true);
  });
});

describe("toRecipeQuestion", () => {
  const slots = answerSlots(["m1", "m2"]);
  it("keeps every option and the correct answer, on distinct head directions", () => {
    fc.assert(
      fc.property(
        candidate.filter((c) => validateQuestionCandidate(c, 4).ok),
        fc.integer({ min: 0, max: 20 }),
        (c, idx) => {
          const q = toRecipeQuestion(c, "q1", slots, idx);
          expect(q.prompt.text).toBe(c.text);
          expect(q.hint?.text).toBe(c.hint);
          expect(q.onCorrect?.text).toBe(c.correctReaction);
          expect(q.onWrong?.text).toBe(c.wrongReaction);
          expect(q.options.map((o) => o.text).sort()).toEqual([...c.options].sort());
          const answer = q.options.find((o) => o.id === q.answer);
          expect(answer?.text).toBe(c.options[c.correctIndices[0] as number]);
          expect(new Set(q.options.map((o) => `${o.movement}:${o.direction}`)).size).toBe(q.options.length);
        },
      ),
    );
  });
  it("puts audio paths on lines only when given", () => {
    const base: QuestionCandidate = { text: "q", options: ["a", "b"], correctIndices: [0], hint: "h", correctReaction: "c", wrongReaction: "w" };
    const q = toRecipeQuestion(base, "q1", slots, 0, { question: "audio/q1-question.wav" });
    expect(q.prompt.audio).toBe("audio/q1-question.wav");
    expect(q.hint).toEqual({ text: "h" });
  });
});

describe("coverage and duplicates", () => {
  it("coversEveryMovementSet is true only when each movement is an answer direction somewhere", () => {
    const base: QuestionCandidate = { text: "q", options: ["a", "b"], correctIndices: [0], hint: "h", correctReaction: "c", wrongReaction: "w" };
    const slots = answerSlots(["m1", "m2", "m3"]);
    const qs = [0, 1, 2].map((i) => toRecipeQuestion(base, `q${i}`, slots, i));
    expect(coversEveryMovementSet(qs, ["m1", "m2", "m3"])).toBe(true);
    expect(coversEveryMovementSet(qs.slice(0, 1), ["m1", "m2", "m3"])).toBe(false);
  });
  it("detects duplicate question text ignoring case and spacing", () => {
    expect(isDuplicateQuestion("Who  built it?", ["who built it?"])).toBe(true);
    expect(isDuplicateQuestion("Who built it?", ["Who painted it?"])).toBe(false);
  });
});

describe("topic and balance rules", () => {
  const c = (text: string): QuestionCandidate => ({ text, options: ["True", "False"], correctIndices: [0], hint: "h", correctReaction: "c", wrongReaction: "w" });
  it("flags ghost talk unless ghosts are the topic", () => {
    expect(isOffTopicHostTalk(c("Ghosts have fur."), ["animals"])).toBe(true);
    expect(isOffTopicHostTalk(c("Owls hunt at night."), ["animals"])).toBe(false);
    expect(isOffTopicHostTalk(c("Ghosts have fur."), ["ghost stories"])).toBe(false);
  });
  it("never lets one answer kind exceed half (rounded up)", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 20 }), fc.integer({ min: 1, max: 10 }), (stream, total) => {
        let t = 0;
        let f = 0;
        for (const isTrue of stream) {
          if (t + f >= total) break;
          if (breaksTrueFalseBalance(t, f, isTrue, total)) continue;
          if (isTrue) t++;
          else f++;
        }
        expect(Math.max(t, f)).toBeLessThanOrEqual(Math.ceil(total / 2));
      }),
    );
  });
});

describe("parseGeminiQuestions", () => {
  it("never throws on arbitrary JSON", () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => Array.isArray(parseGeminiQuestions(v))));
  });
  it("reads the flat correct/wrong shape, with the key always first", () => {
    const [q] = parseGeminiQuestions({ questions: [{ text: "t", correct: "Venice", wrong: ["Rome", "Paris"], hint: "h", correctReaction: "c", wrongReaction: "w" }] });
    expect(q?.options).toEqual(["Venice", "Rome", "Paris"]);
    expect(q?.correctIndices).toEqual([0]);
  });
  it("reads true/false statements into True and False in a fixed order", () => {
    const base = { text: "t", hint: "h", correctReaction: "c", wrongReaction: "w" };
    const [yes, no] = parseGeminiQuestions({ questions: [{ ...base, answer: true }, { ...base, answer: false }] });
    expect(yes?.options).toEqual(["True", "False"]);
    expect(yes?.correctIndices).toEqual([0]);
    expect(no?.correctIndices).toEqual([1]);
    const slots = answerSlots(["m1"]);
    for (const [i, c] of [yes, no, yes, no].entries()) {
      const q = toRecipeQuestion(c as QuestionCandidate, `q${i}`, slots, i, {}, true);
      expect(q.options.map((o) => [o.text, o.direction])).toEqual([["True", "negative"], ["False", "positive"]]);
      expect(q.options.find((o) => o.id === q.answer)?.text).toBe(i % 2 === 0 ? "True" : "False");
    }
  });
  it("unwraps a list the model wrapped in an array, and a bare list", () => {
    const one = { text: "t", correct: "a", wrong: ["b"], hint: "h", correctReaction: "c", wrongReaction: "w" };
    expect(parseGeminiQuestions([{ questions: [one] }])).toHaveLength(1);
    expect(parseGeminiQuestions([one, one])).toHaveLength(2);
  });
  it("a wrong answer that repeats the correct one is caught as a duplicate", () => {
    const [q] = parseGeminiQuestions({ questions: [{ text: "t", correct: "Paris", wrong: ["paris", "Rome"], hint: "h", correctReaction: "c", wrongReaction: "w" }] });
    expect(validateQuestionCandidate(q as QuestionCandidate)).toEqual({ ok: false, reason: "duplicate-options" });
  });
  it("flags correct options by isCorrect", () => {
    const [q] = parseGeminiQuestions({ questions: [{ text: "t", options: [{ text: "a", isCorrect: false }, { text: "b", isCorrect: true }], hint: "h", correctReaction: "c", wrongReaction: "w" }] });
    expect(q?.correctIndices).toEqual([1]);
      });
});
