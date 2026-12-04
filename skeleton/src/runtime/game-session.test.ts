import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { HeadAngles } from "../angles.js";
import { FakeClock } from "../pose/clock.js";
import { HeadMotionEngine } from "../pose/head-motion.js";
import { FakePoseSource } from "../pose/pose-source.js";
import { CenteredPoseSource } from "./centering.js";
import { GameSession, type GameView, type Hint, type PauseInfo, type SessionSummary, type SoundPort } from "./game-session.js";
import type { HudModel } from "./hud.js";
import { InputPoseSource } from "./input-pose-source.js";
import { prescriptionMax } from "./layout.js";
import { ENGINE_MOTION } from "./motion-tuning.js";
import { validateRecipe, type Line, type Recipe } from "./recipe.js";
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
  focus: Array<[string | null, number]> = [];
  waiting: Array<string | null> = [];
  acts: string[] = [];
  hints: Array<Hint | null> = [];
  heads = 0;
  onStart: (() => void) | null = null;
  setQuestion(o: { text: string }): void {
    if (this.questions.at(-1) !== o.text) this.questions.push(o.text);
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
  setHead(a: HeadAngles | null): void {
    if (a) this.heads += 1;
  }
  setHint(h: Hint | null): void {
    this.hints.push(h);
  }
  showReady(_text: string, onStart: () => void): void {
    this.onStart = onStart;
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

/** Sound whose lines end at once, or (held) only when the test releases them. */
class FakeSound implements SoundPort {
  spoken: string[] = [];
  private pending: Array<() => void> = [];
  constructor(private readonly hold = false) {}
  slot(): void {}
  whisper(): void {}
  speak(line: Line): Promise<void> {
    this.spoken.push(line.audio ?? `(synth) ${line.text}`);
    if (!this.hold) return Promise.resolve();
    return new Promise((r) => this.pending.push(r));
  }
  release(): void {
    for (const r of this.pending.splice(0)) r();
  }
  stopSpeech(): void {
    this.release();
  }
  silence(): void {
    this.release();
  }
}

describe("GameSession with mouse or keys", () => {
  function setup(sound = new FakeSound()) {
    const recipe = demo();
    const clock = new FakeClock();
    const pose = new HeadlessInput(clock);
    const engine = new HeadMotionEngine({ pose, clock, config: { ...ENGINE_MOTION, dwellMs: recipe.dwellSeconds * 1000, prescription: prescriptionMax(recipe) } });
    const view = new FakeView();
    const store = new MemorySessionStore();
    const session = new GameSession(recipe, { engine, pose, view, sound, store, clock, gameId: "demo", guide: (a) => pose.guide(a), today: () => new Date("2025-10-31T20:00:00Z") });
    let t = 0;
    const run = async (ms: number, until?: () => boolean): Promise<void> => {
      const end = t + ms;
      while (t < end) {
        t += 33;
        clock.set(t);
        pose.step(t);
        engine.tick(t);
        session.frame(t);
        await Promise.resolve();
        if (until?.()) return;
      }
    };
    return { recipe, engine, pose, view, store, session, sound, run };
  }

  it("onboards one step at a time, waits for Start, plays all three demo questions, and saves one record", async () => {
    const { recipe, engine, pose, view, store, session, sound, run } = setup();
    await session.start();
    // The warm-up completes without any player input, then waits on the ready screen.
    await run(60_000, () => session.currentPhase === "ready");
    expect(view.retries).toBe(0);
    expect(session.currentPhase).toBe("ready");
    expect(view.onStart).not.toBeNull();
    await run(3000);
    expect(session.currentPhase).toBe("ready");
    view.onStart!();
    await run(20_000, () => session.currentPhase === "asking");
    expect(session.currentPhase).toBe("asking");

    // Each warm-up side was one line, voiced by its recorded clip, and so was "far enough".
    for (const clip of ["warmup-left", "warmup-right", "warmup-down", "warmup-up", "warmup-reached"]) {
      expect(sound.spoken).toContain(`audio/ghost/${clip}.wav`);
    }
    expect(view.questions).toContain(recipe.voice!.warmupLeft!.text);
    expect(view.questions).toContain(recipe.voice!.warmupReached!.text);

    for (let q = 0; q < recipe.questions.length; q++) {
      const question = recipe.questions[q]!;
      const target = engine.activeTargets().find((x) => x.id === question.answer)!;
      expect(target).toBeDefined();
      pose.aimAt(target.angles);
      await run(6000, () => session.currentPhase === "reacting");
      expect(session.currentPhase).toBe("reacting");
      await run(10_000, () => session.currentPhase === "asking" || session.currentPhase === "finished");
    }
    for (let i = 0; i < 10 && !view.summary; i++) await run(33);

    expect(view.pauses).toEqual([]);
    expect(session.currentPhase).toBe("finished");
    expect(view.waiting).toEqual(["warmup", null, "next", null, "next", null, "next", null]);
    expect(view.acts).toEqual(["warmup", "questions", "finished"]);
    // Nearing an answer lit it up, and focus always names a real option.
    const optionIds = new Set(recipe.questions.flatMap((q) => q.options.map((o) => o.id)));
    expect(view.focus.some(([id, level]) => id !== null && level === 1)).toBe(true);
    for (const [id, level] of view.focus) {
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
      if (id !== null) expect(optionIds.has(id)).toBe(true);
    }
    expect(view.heads).toBeGreaterThan(100);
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

  it("the next question waits for the ghost to finish its line", async () => {
    const sound = new FakeSound(true);
    const { engine, pose, view, session, recipe, run } = setup(sound);
    await session.start();
    // Warm-up lines are cut off by the next step, never waited on forever.
    await run(60_000, () => session.currentPhase === "ready");
    sound.release();
    view.onStart!();
    await run(1000);
    expect(session.currentPhase).toBe("intro");
    sound.release();
    await run(10_000, () => session.currentPhase === "asking");
    sound.release();
    const target = engine.activeTargets().find((x) => x.id === recipe.questions[0]!.answer)!;
    pose.aimAt(target.angles);
    await run(6000, () => session.currentPhase === "reacting");
    // Back in the middle for a while, but the reaction line is still playing.
    await run(6000);
    expect(session.currentPhase).toBe("resting");
    sound.release();
    await run(2000, () => session.currentPhase === "asking");
    expect(session.currentPhase).toBe("asking");
  });
});

describe("GameSession with a scripted camera", () => {
  function setup(opts: { offset?: HeadAngles } = {}) {
    const recipe = demo();
    const clock = new FakeClock();
    const raw = new FakePoseSource();
    const centred = new CenteredPoseSource(raw, clock);
    const engine = new HeadMotionEngine({ pose: centred, clock, config: { ...ENGINE_MOTION, dwellMs: 1500, prescription: prescriptionMax(recipe) } });
    const view = new FakeView();
    const store = new MemorySessionStore();
    const sound = new FakeSound();
    const session = new GameSession(recipe, { engine, pose: centred, view, sound, store, clock, gameId: "demo", centering: centred });
    let head: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
    let goal: HeadAngles = head;
    let speed = 40;
    let t = 0;
    const off = opts.offset ?? { yaw: 0, pitch: 0, roll: 0 };
    const run = async (ms: number, until?: () => boolean): Promise<void> => {
      const end = t + ms;
      while (t < end) {
        t += 33;
        clock.set(t);
        const step = speed * 0.033;
        const mv = (c: number, g: number): number => (Math.abs(g - c) <= step ? g : c + Math.sign(g - c) * step);
        head = { yaw: mv(head.yaw, goal.yaw), pitch: mv(head.pitch, goal.pitch), roll: mv(head.roll, goal.roll) };
        raw.push(t, { yaw: head.yaw + off.yaw, pitch: head.pitch + off.pitch, roll: head.roll + off.roll });
        engine.tick(t);
        session.frame(t);
        await Promise.resolve();
        if (until?.()) return;
      }
    };
    const aim = (a: Partial<HeadAngles>): void => {
      goal = { yaw: 0, pitch: 0, roll: 0, ...a };
    };
    const snap = (a: Partial<HeadAngles>): void => {
      aim(a);
      head = goal;
    };
    const setSpeed = (v: number): void => {
      speed = v;
    };
    return { recipe, engine, view, store, session, sound, centred, run, aim, snap, setSpeed, now: () => t };
  }

  async function warmUp(ctx: ReturnType<typeof setup>): Promise<void> {
    await ctx.session.start();
    await ctx.run(9000, () => ctx.session.currentPhase === "calibrating");
    for (const side of [{ yaw: -30 }, { yaw: 30 }, { pitch: -20 }, { pitch: 20 }]) {
      const before = ctx.view.questions.length;
      ctx.aim(side);
      await ctx.run(13_000, () => ctx.session.currentPhase !== "calibrating" || ctx.view.questions.length > before + 1);
    }
    ctx.aim({});
    await ctx.run(10_000, () => ctx.session.currentPhase === "ready");
    ctx.view.onStart?.();
    await ctx.run(20_000, () => ctx.session.currentPhase === "asking");
  }

  it("centres on a rest pose that reads off zero, so play and resume work near the real middle", async () => {
    const ctx = setup({ offset: { yaw: 0, pitch: 8, roll: 0 } });
    await warmUp(ctx);
    expect(ctx.session.currentPhase).toBe("asking");
    expect(ctx.centred.offset.pitch).toBeCloseTo(8, 0);
    expect(ctx.view.pauses).toEqual([]);
    expect(ctx.sound.spoken[0]).toBe("audio/ghost/warmup-centre.wav");
  });

  it("a warm-up side ends where the player stops comfortably, short of the prescription", async () => {
    const ctx = setup();
    await ctx.session.start();
    await ctx.run(9000, () => ctx.session.currentPhase === "calibrating");
    const firstSide = ctx.view.questions.at(-1);
    // Turn left only 14 degrees (the prescription allows 25), then stay there.
    ctx.aim({ yaw: -14 });
    const t0 = ctx.now();
    await ctx.run(12_000, () => ctx.view.questions.at(-1) === ctx.recipe.voice!.warmupReached!.text);
    expect(ctx.view.questions.at(-1)).toBe(ctx.recipe.voice!.warmupReached!.text);
    expect(ctx.now() - t0).toBeLessThan(4000);
    expect(firstSide).toBe(ctx.recipe.voice!.warmupLeft!.text);
  });

  it("brisk movement shows the gentle slower hint and never pauses", async () => {
    const ctx = setup();
    await warmUp(ctx);
    ctx.setSpeed(110);
    for (let i = 0; i < 4; i++) {
      ctx.aim({ yaw: i % 2 === 0 ? -14 : 14 });
      await ctx.run(600);
    }
    expect(ctx.view.hints).toContain("slower");
    expect(ctx.view.pauses).toEqual([]);
    expect(ctx.sound.spoken).toContain("audio/ghost/slow-down.wav");
  });

  it("pauses on a genuine jerk, selects nothing while paused, and resumes near the middle", async () => {
    const ctx = setup();
    await warmUp(ctx);
    expect(ctx.session.currentPhase).toBe("asking");
    const q = ctx.recipe.questions[0]!;
    const target = ctx.engine.activeTargets().find((x) => x.id === q.answer)!;
    // A sudden 30-degree snap in one frame.
    ctx.snap({ yaw: Math.sign(target.angles.yaw || 1) * 30 });
    await ctx.run(66);
    expect(ctx.view.pauses.at(-1)?.reason).toBe("jerk");
    expect(ctx.session.isPaused()).toBe(true);
    expect(ctx.view.focus.at(-1)).toEqual([null, 0]);
    expect(ctx.sound.spoken.at(-1)).toBe("audio/ghost/slow-down.wav");
    // Holding on the answer while paused selects nothing.
    ctx.aim(target.angles);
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
    await ctx.run(9000, () => ctx.session.currentPhase === "calibrating");
    // The player barely moves: 5 degrees each way.
    for (const side of [{ yaw: -5 }, { yaw: 5 }, { pitch: -5 }, { pitch: 5 }]) {
      ctx.aim(side);
      await ctx.run(13_000, () => ctx.view.retries > 0);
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
