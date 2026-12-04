import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HeadAngles } from "../angles.js";
import { FakeClock } from "../pose/clock.js";
import { HeadMotionEngine } from "../pose/head-motion.js";
import { FakePoseSource } from "../pose/pose-source.js";
import { CenteredPoseSource } from "./centering.js";
import { GameSession, type GameView, type PauseInfo, type SessionSummary, type SoundPort } from "./game-session.js";
import type { HudModel } from "./hud.js";
import { InputPoseSource } from "./input-pose-source.js";
import { prescriptionMax } from "./layout.js";
import { validateRecipe, type Recipe } from "./recipe.js";
import { MemorySessionStore } from "./session-record.js";

const here = dirname(fileURLToPath(import.meta.url));
const demoDir = join(here, "..", "..", "player", "public", "games", "demo");

function demo(): Recipe {
  const r = validateRecipe(JSON.parse(readFileSync(join(demoDir, "recipe.json"), "utf8")));
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.recipe;
}

/** Mouse/keys source that needs no window. */
class HeadlessInput extends InputPoseSource {
  override async start(): Promise<void> {}
}

class FakeView implements GameView {
  questions: string[] = [];
  said: string[] = [];
  pauses: PauseInfo[] = [];
  retries = 0;
  summary: SessionSummary | null = null;
  hud: HudModel | null = null;
  answers: string[][] = [];
  planchetteFrozen = false;
  setQuestion(o: { text: string }): void {
    this.questions.push(o.text);
  }
  setStepProgress(): void {}
  setAnswers(list: readonly { id: string }[]): void {
    this.answers.push(list.map((a) => a.id));
  }
  markAnswer(): void {}
  clearMarks(): void {}
  setPlanchette(_p: unknown, s: { frozen: boolean }): void {
    this.planchetteFrozen = s.frozen;
  }
  setParallax(): void {}
  setDwell(): void {}
  focus: Array<[string | null, number]> = [];
  waiting: Array<string | null> = [];
  acts: string[] = [];
  setFocus(id: string | null, level: number): void {
    this.focus.push([id, level]);
  }
  setWaiting(w: string | null): void {
    if (this.waiting.at(-1) !== w) this.waiting.push(w);
  }
  setAct(a: string): void {
    if (this.acts.at(-1) !== a) this.acts.push(a);
  }
  say(text: string): void {
    this.said.push(text);
  }
  setHud(m: HudModel): void {
    this.hud = m;
  }
  showPause(info: PauseInfo): void {
    this.pauses.push(info);
  }
  hidePause(): void {}
  showRetryCalibration(): void {
    this.retries += 1;
  }
  showSummary(s: SessionSummary): void {
    this.summary = s;
  }
}

const sound: SoundPort = { slot() {}, whisper() {}, speak() {}, stopSpeech() {}, silence() {} };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("GameSession with mouse or keys", () => {
  it("warms up by itself, plays all three demo questions, and saves one record", async () => {
    const recipe = demo();
    const clock = new FakeClock();
    const pose = new HeadlessInput(clock);
    const engine = new HeadMotionEngine({ pose, clock, config: { dwellMs: recipe.dwellSeconds * 1000, prescription: prescriptionMax(recipe) } });
    const view = new FakeView();
    const store = new MemorySessionStore();
    const session = new GameSession(recipe, {
      engine,
      pose,
      view,
      sound,
      store,
      clock,
      gameId: "demo",
      guide: (a) => pose.guide(a),
      today: () => new Date("2025-10-31T20:00:00Z"),
    });
    await session.start();

    let t = 0;
    const run = async (ms: number, until?: () => boolean): Promise<void> => {
      const end = t + ms;
      while (t < end) {
        t += 33;
        clock.set(t);
        pose.step(t);
        engine.tick(t);
        session.frame(t);
        if (until?.()) return;
      }
      await Promise.resolve();
    };

    // The warm-up must complete without any player input.
    await run(40_000, () => session.currentPhase === "asking");
    expect(view.retries).toBe(0);
    expect(session.currentPhase).toBe("asking");

    for (let q = 0; q < recipe.questions.length; q++) {
      const question = recipe.questions[q]!;
      const target = engine.activeTargets().find((x) => x.id === question.answer)!;
      expect(target).toBeDefined();
      pose.aimAt(target.angles);
      await run(6000, () => session.currentPhase === "reacting");
      expect(session.currentPhase).toBe("reacting");
      pose.aimAt({ yaw: 0, pitch: 0, roll: 0 });
      await run(8000, () => session.currentPhase === "asking" || session.currentPhase === "finished");
    }
    for (let i = 0; i < 10 && !view.summary; i++) await run(33);

    expect(view.pauses).toEqual([]);
    expect(session.currentPhase).toBe("finished");
    // The warm-up, then a short wait in the middle before each question, then none at the end.
    expect(view.waiting).toEqual(["warmup", "next", null, "next", null, "next", null]);
    expect(view.acts).toEqual(["warmup", "questions", "finished"]);
    // Nearing an answer lit it up, and focus always names a real option.
    const optionIds = new Set(recipe.questions.flatMap((q) => q.options.map((o) => o.id)));
    expect(view.focus.some(([id, level]) => id !== null && level === 1)).toBe(true);
    for (const [id, level] of view.focus) {
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
      if (id !== null) expect(optionIds.has(id)).toBe(true);
    }
    const saved = await store.list("demo");
    expect(saved).toHaveLength(1);
    const rec = saved[0]!;
    expect(rec.reps).toBe(3);
    expect(rec.answers.every((a) => a.correct)).toBe(true);
    expect(rec.movements?.map((m) => [m.id, m.done])).toEqual([
      ["turn", 2],
      ["nod", 1],
    ]);
    // Never beyond the calibrated range, which never exceeds the prescription.
    expect(rec.maxAngles.yaw.negative).toBeLessThanOrEqual(25);
    expect(rec.maxAngles.yaw.positive).toBeLessThanOrEqual(25);
    expect(rec.maxAngles.pitch.positive).toBeLessThanOrEqual(15);
    expect(rec.maxAngles.yaw.positive).toBeGreaterThan(10);
    expect(view.summary?.hud.rows.map((r) => `${r.label} ${r.reps}/${r.prescribedReps}`)).toEqual(["Turn 2/6", "Nod 1/4"]);
  });
});

describe("GameSession with a scripted camera", () => {
  function setup(opts: { offset?: HeadAngles } = {}) {
    const recipe = demo();
    const clock = new FakeClock();
    const raw = new FakePoseSource();
    const centred = new CenteredPoseSource(raw, clock);
    const engine = new HeadMotionEngine({ pose: centred, clock, config: { dwellMs: 1500, prescription: prescriptionMax(recipe) } });
    const view = new FakeView();
    const store = new MemorySessionStore();
    const session = new GameSession(recipe, { engine, pose: centred, view, sound, store, clock, gameId: "demo", centering: centred });
    let head: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
    let goal: HeadAngles = head;
    let t = 0;
    const off = opts.offset ?? { yaw: 0, pitch: 0, roll: 0 };
    const run = async (ms: number, until?: () => boolean): Promise<void> => {
      const end = t + ms;
      while (t < end) {
        t += 33;
        clock.set(t);
        // A gentle head: at most 40 degrees per second.
        const step = 40 * 0.033;
        const mv = (c: number, g: number): number => (Math.abs(g - c) <= step ? g : c + Math.sign(g - c) * step);
        head = { yaw: mv(head.yaw, goal.yaw), pitch: mv(head.pitch, goal.pitch), roll: mv(head.roll, goal.roll) };
        raw.push(t, { yaw: head.yaw + off.yaw, pitch: head.pitch + off.pitch, roll: head.roll + off.roll });
        engine.tick(t);
        session.frame(t);
        if (until?.()) return;
      }
      await Promise.resolve();
    };
    const aim = (a: Partial<HeadAngles>): void => {
      goal = { yaw: 0, pitch: 0, roll: 0, ...a };
    };
    const snap = (a: Partial<HeadAngles>): void => {
      aim(a);
      head = goal;
    };
    return { recipe, engine, view, store, session, centred, run, aim, snap, now: () => t };
  }

  async function warmUp(ctx: ReturnType<typeof setup>): Promise<void> {
    await ctx.session.start();
    await ctx.run(2000);
    for (const side of [{ yaw: -30 }, { yaw: 30 }, { pitch: -20 }, { pitch: 20 }]) {
      ctx.aim(side);
      await ctx.run(4000, () => ctx.session.currentPhase !== "calibrating");
    }
    ctx.aim({});
    await ctx.run(10_000, () => ctx.session.currentPhase === "asking");
  }

  it("centres on a rest pose that reads off zero, so play and resume work near the real middle", async () => {
    const ctx = setup({ offset: { yaw: 0, pitch: 8, roll: 0 } });
    await warmUp(ctx);
    expect(ctx.session.currentPhase).toBe("asking");
    expect(ctx.centred.offset.pitch).toBeCloseTo(8, 0);
    expect(ctx.view.pauses).toEqual([]);
  });

  it("pauses on a jerk, selects nothing while paused, and resumes near the middle", async () => {
    const ctx = setup();
    await warmUp(ctx);
    expect(ctx.session.currentPhase).toBe("asking");
    const q = ctx.recipe.questions[0]!;
    const target = ctx.engine.activeTargets().find((x) => x.id === q.answer)!;
    // A sudden snap straight onto the answer, in one frame.
    ctx.snap(target.angles);
    await ctx.run(33);
    expect(ctx.view.pauses.at(-1)?.reason).toBe("jerk");
    expect(ctx.session.isPaused()).toBe(true);
    expect(ctx.view.focus.at(-1)).toEqual([null, 0]);
    // Holding on the answer while paused selects nothing.
    await ctx.run(4000);
    expect(ctx.session.currentPhase).toBe("asking");
    expect(ctx.session.reps).toBe(0);
    // Back to the middle, gently: play resumes by itself, on the same question.
    ctx.aim({});
    await ctx.run(6000, () => !ctx.session.isPaused());
    expect(ctx.session.isPaused()).toBe(false);
    expect(ctx.session.currentPhase).toBe("asking");
    ctx.aim(target.angles);
    await ctx.run(6000, () => ctx.session.currentPhase === "reacting");
    expect(ctx.session.reps).toBe(1);
  });

  it("offers the warm-up again when a needed side is too small", async () => {
    const ctx = setup();
    await ctx.session.start();
    await ctx.run(2000);
    // The player barely moves: 5 degrees each way.
    for (const side of [{ yaw: -5 }, { yaw: 5 }, { pitch: -5 }, { pitch: 5 }]) {
      ctx.aim(side);
      await ctx.run(9000, () => ctx.view.retries > 0);
    }
    expect(ctx.view.retries).toBe(1);
    expect(ctx.session.currentPhase).toBe("calibration-retry");
    expect(ctx.engine.activeTargets()).toEqual([]);
  });

  it("a manual pause freezes play until Resume", async () => {
    const ctx = setup();
    await warmUp(ctx);
    ctx.session.pause();
    expect(ctx.view.pauses.at(-1)?.reason).toBe("manual");
    expect(ctx.view.planchetteFrozen).toBe(true);
    const target = ctx.engine.activeTargets().find((x) => x.id === ctx.recipe.questions[0]!.answer)!;
    ctx.aim(target.angles);
    await ctx.run(5000);
    expect(ctx.session.currentPhase).toBe("asking");
    ctx.session.resume();
    await ctx.run(5000, () => ctx.session.currentPhase === "reacting");
    expect(ctx.session.currentPhase).toBe("reacting");
  });
});
