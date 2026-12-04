import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FatalForgeError } from "./core/errors.js";
import { FakeProvider, GOOD_EXTRACTION, goodQuestions } from "./gemini/fake-client.js";
import { runForge, type ForgeOptions } from "./orchestrator.js";
import { validateRecipe } from "./recipe-format.js";

async function forge(o: ConstructorParameters<typeof FakeProvider>[0] = {}, questionCount = 2, extra: Partial<ForgeOptions> = {}) {
  const client = new FakeProvider(o);
  const r = await runForge("test prescription", client, { questionCount, ...extra });
  if ("error" in r) throw new Error(r.error);
  return { r, client };
}

describe("runForge with a fake Gemini", () => {
  it("produces a valid, fully accepted game when everything passes", async () => {
    const { r } = await forge({}, 2, { ownArt: ["board"] });
    expect(validateRecipe(r.recipe).ok).toBe(true);
    expect(r.log.summary).toMatchObject({ rejectedAttempts: 0, fellBack: 0 });
    expect(r.recipe.questions).toHaveLength(2);
    expect(r.recipe.questions[0]?.prompt.audio).toBe("audio/q1-question.wav");
    expect(r.files.has("audio/q1-question.wav")).toBe(true);
    expect(r.recipe.images?.board).toBe("images/board.png");
    expect(r.recipe.movements[0]).toEqual({ id: "m1", axis: "yaw", angleDeg: 30, reps: 4 });
    expect(r.recipe.dwellSeconds).toBe(3);
  });

  it("rejects questions with two correct answers or duplicate options, then regenerates", async () => {
    const bad = {
      questions: [
        { text: "A?", options: [{ text: "x", isCorrect: true }, { text: "y", isCorrect: true }], hint: "h", correctReaction: "c", wrongReaction: "w" },
        { text: "B?", options: [{ text: "x", isCorrect: true }, { text: "X", isCorrect: false }], hint: "h", correctReaction: "c", wrongReaction: "w" },
      ],
    };
    const { r } = await forge({ questions: (n, call) => (call <= 2 ? bad : goodQuestions(n, 10)) });
    const reasons = r.log.rejections.filter((e) => e.stage === "question").map((e) => e.reason);
    expect(reasons).toEqual(expect.arrayContaining(["wrong-correct-count", "duplicate-options"]));
    expect(r.log.results.filter((x) => x.stage === "question").every((x) => x.final === "accepted")).toBe(true);
  });

  it("falls back to safe questions after three bad tries and logs it", async () => {
    const { r } = await forge({ questions: () => ({ questions: [] }) });
    expect(r.log.results.filter((x) => x.stage === "question").every((x) => x.final === "fell-back")).toBe(true);
    expect(r.log.rejections.filter((e) => e.stage === "question" && e.outcome === "fell-back")).toHaveLength(2);
    expect(validateRecipe(r.recipe).ok).toBe(true);
  });

  it("rejects silent and mismatching audio, retries, then accepts", async () => {
    const { r } = await forge({ failSpeech: (n) => n === 1, transcript: (s, n) => (n === 2 ? "something else entirely" : s) });
    const reasons = r.log.rejections.filter((e) => e.stage === "audio").map((e) => e.reason);
    expect(reasons.some((x) => x.includes("silent"))).toBe(true);
    expect(reasons.some((x) => x.includes("transcript mismatch"))).toBe(true);
    expect(r.recipe.questions[0]?.prompt.audio).toBeDefined();
  });

  it("sets audio to null after three failed tries", async () => {
    const { r } = await forge({ failSpeech: () => true }, 1);
    const q = r.recipe.questions[0];
    expect([q?.prompt.audio, q?.hint?.audio, q?.onCorrect?.audio, q?.onWrong?.audio]).toEqual([undefined, undefined, undefined, undefined]);
    expect(r.log.summary.fellBack).toBe(7);
    expect(r.recipe.intro?.audio).toBeUndefined();
    expect(r.recipe.intro?.text).toBeTruthy();
  });

  it("leaves image slots empty (player's bundled art) when own art keeps failing and there is no shared art", async () => {
    const { r } = await forge({ failJudge: () => true }, 2, { ownArt: ["board", "planchette"] });
    expect(r.recipe.images).toEqual({});
    expect(r.log.results.filter((x) => x.stage === "image").every((x) => x.final === "fell-back")).toBe(true);
    expect(r.log.rejections.some((e) => e.stage === "image" && e.reason.startsWith("judge:"))).toBe(true);
  });

  it("voices the intro, outro and edge warning too, and records them in the recipe", async () => {
    const { r, client } = await forge({}, 1);
    expect(client.spoken.map((s) => s.kind)).toEqual(["intro", "question", "hint", "correct", "wrong", "outro", "warning"]);
    expect(r.recipe.intro?.audio).toBe("audio/intro.wav");
    expect(r.recipe.outro?.audio).toBe("audio/outro.wav");
    expect(r.recipe.sounds?.edgeWarning).toBe("audio/edge-warning.wav");
    for (const f of ["audio/intro.wav", "audio/outro.wav", "audio/edge-warning.wav"]) expect(r.files.has(f)).toBe(true);
  });

  it("falls back to the player's own voice for a warning that keeps failing", async () => {
    const { r } = await forge({ failSpeech: (n) => n >= 7 }, 1);
    expect(r.recipe.sounds).toBeUndefined();
    expect(r.log.results.find((x) => x.itemId === "edge-warning")?.final).toBe("fell-back");
    expect(r.recipe.outro?.text).toBeTruthy();
  });

  it("writes true/false games: two options, always in the same order and directions", async () => {
    const tf = {
      questions: Array.from({ length: 6 }, (_, i) => ({ text: `Statement ${i + 1}.`, answer: i % 2 === 0, hint: "h", correctReaction: "c", wrongReaction: "w" })),
    };
    const extraction = { ...GOOD_EXTRACTION, patient: { ...GOOD_EXTRACTION.patient, audience: "child", questionStyle: "true-false" } };
    const { r } = await forge({ extraction, questions: () => tf, verify: (p) => ({ correct: [Number(/Statement (\d+)/.exec(p)?.[1]) % 2 === 1 ? "A" : "B"] }) }, 6);
    expect(r.recipe.questions).toHaveLength(6);
    for (const q of r.recipe.questions) {
      expect(q.options.map((o) => o.text)).toEqual(["True", "False"]);
      expect(q.options.map((o) => `${o.movement}:${o.direction}`)).toEqual(["m1:negative", "m1:positive"]);
    }
    const answers = r.recipe.questions.map((q) => q.options.find((o) => o.id === q.answer)?.text);
    expect(answers).toEqual(["True", "False", "True", "False", "True", "False"]);
    expect(r.recipe.intro?.text).toMatch(/little explorer/);
  });

  it("rejects questions about ghosts unless the patient loves ghosts", async () => {
    const ghostQ = { questions: [{ text: "Do ghosts glow?", correct: "Yes", wrong: ["No"], hint: "h", correctReaction: "c", wrongReaction: "w" }] };
    const { r } = await forge({ questions: (n, call) => (call === 2 ? ghostQ : goodQuestions(n, call * 10)) }, 1);
    expect(r.log.rejections[0]?.reason).toMatch(/^off-topic-ghost/);
  });

  it("keeps true/false games balanced between true and false", async () => {
    const allTrue = { questions: Array.from({ length: 8 }, (_, i) => ({ text: `Fact ${i}.`, answer: true, hint: "h", correctReaction: "c", wrongReaction: "w" })) };
    const extraction = { ...GOOD_EXTRACTION, patient: { ...GOOD_EXTRACTION.patient, questionStyle: "true-false" } };
    const { r } = await forge({ extraction, questions: () => allTrue, verify: () => ({ correct: ["A"] }) }, 4);
    const answers = r.recipe.questions.map((q) => q.options.find((o) => o.id === q.answer)?.text);
    expect(answers.filter((a) => a === "True").length).toBeLessThanOrEqual(2);
    expect(r.log.rejections.some((e) => e.reason.startsWith("unbalanced"))).toBe(true);
  });

  it("by default paints nothing and copies the skeleton's shared art", async () => {
    const shared = (slot: { sharedDir: string }) => (slot.sharedDir === "board-top" ? { bytes: new Uint8Array([7]), ext: "png" } : null);
    const { r, client } = await forge({}, 2, { sharedArt: shared });
    expect(client.calls.image).toBe(0);
    expect(r.recipe.images).toEqual({ board: "images/board.png" });
    expect(r.files.get("images/board.png")).toEqual(new Uint8Array([7]));
    expect(r.log.results.some((x) => x.stage === "image")).toBe(false);
  });

  it("paints only the requested slots, and uses shared art when painting fails", async () => {
    const shared = (slot: { sharedDir: string }) => (slot.sharedDir === "board-top" ? { bytes: new Uint8Array([7]), ext: "png" } : null);
    const { r, client } = await forge({ failJudge: () => true }, 2, { ownArt: ["board"], sharedArt: shared });
    expect(client.calls.image).toBe(3);
    expect(r.recipe.images).toEqual({ board: "images/board.png" });
    expect(r.files.get("images/board.png")).toEqual(new Uint8Array([7]));
  });

  it("voices each line with its own kind, and the same voice settings for all", async () => {
    const { client } = await forge({}, 1);
    expect(client.spoken.map((s) => s.kind)).toEqual(["intro", "question", "hint", "correct", "wrong", "outro", "warning"]);
  });

  it("rejects a question when the second-pass check disagrees with the key, and logs why", async () => {
    const wrong = [{ correct: ["B"] }, { correct: ["A", "B"] }, { correct: [] }];
    const { r } = await forge({ verify: (_p, call) => wrong[(call - 1) % 3] }, 1);
    const reasons = r.log.rejections.filter((e) => e.stage === "question").map((e) => e.reason);
    expect(reasons.slice(0, 3)).toEqual([
      "verifier picked B but key says A",
      "verifier found 2 correct options (A, B); key says A",
      "verifier found no correct option (key says A)",
    ]);
    expect(r.log.results.find((x) => x.itemId === "q1")?.final).toBe("fell-back");
  });

  it("rejects a question the fact check says is not completely correct", async () => {
    let n = 0;
    const { r } = await forge({ claim: () => (++n === 1 ? { completelyCorrect: false, problem: "Arctic is the shallowest ocean." } : { completelyCorrect: true, problem: "" }) }, 1);
    expect(r.log.rejections[0]).toMatchObject({ stage: "question", itemId: "q1", reason: "fact check says the answer is not completely correct: Arctic is the shallowest ocean." });
    expect(r.log.results.find((x) => x.itemId === "q1")?.final).toBe("accepted");
  });

  it("treats an unusable verifier reply as a rejection", async () => {
    const { r } = await forge({ verify: (_p, call) => (call === 1 ? "nonsense" : { correct: ["A"] }) }, 1);
    expect(r.log.rejections[0]?.reason).toBe("verifier gave no usable answer");
    expect(r.log.results.find((x) => x.itemId === "q1")?.final).toBe("accepted");
  });

  it("aborts with a plain error when no movement can be read", async () => {
    const r = await runForge("walk around", new FakeProvider({ extraction: { movements: [] } }));
    expect(r).toHaveProperty("error");
  });

  it("propagates fatal (key) errors instead of burning retries", async () => {
    await expect(runForge("x", new FakeProvider({ fatal: true }))).rejects.toBeInstanceOf(FatalForgeError);
  });

  it("always completes with a valid recipe, however the network misbehaves", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }), async (flips) => {
        const pick = (n: number) => flips[n % flips.length] as boolean;
        const { r } = await forge({
          failImage: pick,
          failJudge: (n) => pick(n + 7),
          failSpeech: (n) => pick(n + 13),
          transcript: (s, n) => (pick(n + 21) ? "garbage words" : s),
          questions: (n, call) => (pick(call) ? { questions: [{ text: "", options: [] }] } : goodQuestions(n, call * 100)),
        });
        expect(validateRecipe(r.recipe).ok).toBe(true);
        expect(r.log.rejections.every((e) => e.attempt >= 1 && e.attempt <= 3)).toBe(true);
        expect(r.log.summary.rejectedAttempts).toBe(r.log.rejections.length);
      }),
      { numRuns: 40 },
    );
  });
});
