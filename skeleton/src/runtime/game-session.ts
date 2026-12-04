/**
 * GameSession: runs one play-through of a recipe on the head-motion engine.
 *
 * A state machine driven by `frame(now)` (called every animation frame) and
 * by engine events. All time comes from the clock the engine uses, so tests
 * drive it with a fake clock and a scripted pose source, with no timers.
 *
 * Safety is the engine's job (jerk pause, stale/unreliable pause, edge
 * warning, clamping). This class never widens the range, never places a
 * target outside it, and never selects anything while paused. Everything it
 * draws or records comes from the pose clamped to the safe range, and the
 * planchette freezes on pause.
 *
 * Not a medical device: entertainment that can complement a physiotherapist's
 * program. The prescription and the physiotherapist's judgment come first.
 */

import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";
import type { MonotonicClock } from "../pose/clock.js";
import type { HeadMotionEngine } from "../pose/head-motion.js";
import type { PoseSource } from "../pose/pose-source.js";
import type { PlacedTarget } from "../pose/targeting.js";
import type { HeadMotionEvent } from "../pose/types.js";
import { restPose, type CenteredPoseSource } from "./centering.js";
import { LINES, calibrationPrompt, pauseLine, pauseResumesItself, sideCue, type PauseReason } from "./ghost-lines.js";
import { hudModel, type HudModel } from "./hud.js";
import {
  anchorsFor,
  anglesToBoard,
  defaultAnchors,
  prescriptionMax,
  rangeFitsRecipe,
  targetsForQuestion,
  usedSides,
  focusOf,
  type BoardPoint,
  type QuestionTargets,
  type SideAnchors,
} from "./layout.js";
import type { Direction, Line, Question, Recipe, RecipeAxis } from "./recipe.js";
import { SessionRecorder, type SessionRecord, type SessionStore } from "./session-record.js";

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export type Mood = "calm" | "happy" | "oops" | "slow";
export type AnswerState = "active" | "right" | "wrong" | null;

export interface AnswerSpec {
  readonly id: string;
  readonly text: string;
  /** Board units: (±1, 0) and (0, ±1) are the four answer spots. */
  readonly point: BoardPoint;
  /** Small cue with the text, e.g. "turn left". */
  readonly cue?: string;
}

export interface PauseInfo {
  readonly reason: PauseReason;
  readonly text: string;
  /** True only for a manual pause; safety pauses clear themselves. */
  readonly canResume: boolean;
  readonly resumesItself: boolean;
}

export interface SessionSummary {
  readonly title: string;
  readonly reps: number;
  readonly prescribedReps: number;
  readonly record: SessionRecord;
  /** The same readout as during play, frozen at the end. */
  readonly hud: HudModel;
  readonly history: readonly SessionRecord[];
  /** Set when the record could not be saved on this device. */
  readonly saveError?: string;
  readonly outro: string;
}

/** What the player is waiting for; the view shows a small thinking orb and a line. */
export type Waiting = "camera" | "warmup" | "next";
/** Part of the session, for lighting: dusk for the warm-up, night for the questions. */
export type Act = "warmup" | "questions" | "finished";

export interface GameView {
  setQuestion(o: { kicker?: string; text: string; sub?: string }): void;
  setStepProgress(frac: number | null): void;
  setAnswers(list: readonly AnswerSpec[]): void;
  markAnswer(id: string, state: AnswerState): void;
  clearMarks(): void;
  /** Planchette position in board units. */
  setPlanchette(point: BoardPoint, state: { edge: boolean; frozen: boolean }): void;
  /** Head position in board units, for the parallax of the scene layers. */
  setParallax(head: BoardPoint): void;
  setDwell(fill: number): void;
  /**
   * The answer the planchette is nearest, with a nearness 0..1 (from the head
   * angle in degrees; 1 = inside its zone). That answer lights up and the rest
   * dims a little. `null` clears the focus.
   */
  setFocus(id: string | null, level: number): void;
  setWaiting(waiting: Waiting | null): void;
  setAct(act: Act): void;
  say(text: string, mood: Mood): void;
  setHud(model: HudModel): void;
  showPause(info: PauseInfo, actions: { onResume: () => void; onQuit: () => void; onUseKeys?: () => void }): void;
  hidePause(): void;
  showRetryCalibration(text: string, onRetry: () => void): void;
  showSummary(summary: SessionSummary): void;
}

export type SoundSlotName = "correct" | "wrong" | "edgeWarning";

export interface SoundPort {
  /** Play a one-shot slot (the recipe's file, or the built-in soft sound). */
  slot(name: SoundSlotName): void;
  /** Whisper loudness 0..1; the implementation fades smoothly. */
  whisper(level: number): void;
  /** Read a line aloud: its audio file, or speech synthesis. */
  speak(line: Line): void;
  stopSpeech(): void;
  /** Stop everything (pause, quit). */
  silence(): void;
}

export interface Timings {
  /** Longest the rest-pose measurement may take before carrying on uncentred. */
  readonly centreMaxMs: number;
  /** Stillness needed to measure the rest pose. */
  readonly centreStillMs: number;
  /** Longest one warm-up side may take. */
  readonly calibrationStepMs: number;
  /** Shortest one warm-up side may take. */
  readonly calibrationMinMs: number;
  /** Hold at the prescribed angle that completes a warm-up side early. */
  readonly calibrationHoldMs: number;
  readonly reactionMs: number;
  readonly restNeutralMs: number;
  readonly neutralDeg: number;
  readonly dwellStaleMs: number;
  readonly edgeGlowMs: number;
}

export const DEFAULT_TIMINGS: Timings = {
  centreMaxMs: 9000,
  centreStillMs: 1200,
  calibrationStepMs: 8000,
  calibrationMinMs: 1500,
  calibrationHoldMs: 600,
  reactionMs: 2600,
  restNeutralMs: 700,
  neutralDeg: 6,
  dwellStaleMs: 160,
  edgeGlowMs: 2500,
};

/** Wide range used only to draw before calibration ends. Never used for targets. */
const NOMINAL_RANGE: SafeRange = {
  minYaw: -40,
  maxYaw: 40,
  minPitch: -30,
  maxPitch: 30,
  minRoll: -25,
  maxRoll: 25,
};

export type Phase =
  | "idle"
  | "centring"
  | "calibrating"
  | "calibration-retry"
  | "resting"
  | "asking"
  | "reacting"
  | "finished"
  | "quit";

export interface GameSessionDeps {
  readonly engine: HeadMotionEngine;
  /** The source the engine reads. */
  readonly pose: PoseSource;
  readonly view: GameView;
  readonly sound: SoundPort;
  readonly store: SessionStore;
  readonly clock: MonotonicClock;
  readonly gameId: string;
  /** When set, the warm-up measures the rest pose and centres on it (camera play). */
  readonly centering?: CenteredPoseSource;
  /** Mouse or keys play: glide the virtual head, so the warm-up always completes. */
  readonly guide?: (angles: HeadAngles | null) => void;
  readonly timings?: Partial<Timings>;
  readonly today?: () => Date;
  /** Called after the player quits or the summary is shown. */
  readonly onEnd?: (reason: "finished" | "quit") => void;
  /** When the camera cannot start, lets the player switch to mouse or arrow keys. */
  readonly onUseKeys?: () => void;
}

interface Step {
  readonly axis: RecipeAxis;
  readonly direction: Direction;
  /** Prescribed angle on this axis (degrees). */
  readonly goal: number;
}

export class GameSession {
  private readonly t: Timings;
  private readonly recorder = new SessionRecorder();
  private readonly steps: readonly Step[];
  private readonly prescribedReps: number;
  private readonly movementOf = new Map<string, string>();

  private phase: Phase = "idle";
  private stepIndex = 0;
  private phaseStart = 0;
  private phaseUntil = 0;
  private reachedSince: number | null = null;
  private stepPeak = 0;
  private centreSamples: HeadAngles[] = [];
  private lastFrame: number | null = null;
  private paused = false;
  private qIndex = 0;
  private question: Question | null = null;
  private targets: QuestionTargets | null = null;
  private anchors: SideAnchors = defaultAnchors(NOMINAL_RANGE);
  private dwell = { fill: 0, at: -Infinity, id: null as string | null };
  private activeId: string | null = null;
  private edgeUntil = -Infinity;
  private shown: BoardPoint = { x: 0, y: 0 };
  private head: BoardPoint = { x: 0, y: 0 };
  private lastAngles: HeadAngles | null = null;
  private baseSay: { text: string; mood: Mood } = { text: "", mood: "calm" };
  private restSince: number | null = null;
  /** Best angles count from the first question on, not the warm-up. */
  private recording = false;
  private ended = false;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly recipe: Recipe,
    private readonly d: GameSessionDeps,
  ) {
    this.t = { ...DEFAULT_TIMINGS, ...d.timings };
    const max = prescriptionMax(recipe);
    this.steps = usedSides(recipe).map((s) => ({ ...s, goal: max[s.axis] }));
    this.prescribedReps = recipe.movements.reduce((n, m) => n + m.reps, 0);
    for (const q of recipe.questions) for (const o of q.options) this.movementOf.set(`${q.id}/${o.id}`, o.movement);
  }

  /** The engine's target margin (HeadMotionEngine.setTargets uses twice the edge band). */
  private get margin(): number {
    return 2 * this.d.engine.config.edgeBandFraction;
  }

  get currentPhase(): Phase {
    return this.phase;
  }

  get reps(): number {
    return this.recorder.reps;
  }

  /** Start the engine and begin the warm-up. */
  async start(): Promise<void> {
    this.unsubscribe = this.d.engine.on((e) => this.onEngineEvent(e));
    await this.d.engine.start();
    if (this.ended) return;
    this.beginWarmUp();
  }

  /** Player-chosen pause. Resumes only when the player chooses Resume. */
  pause(): void {
    this.d.engine.pause();
  }

  resume(): void {
    this.d.engine.resume();
  }

  isPaused(): boolean {
    return this.paused;
  }

  /** Quit now. A session with at least one answer is still saved. */
  async quit(): Promise<void> {
    if (this.ended) return;
    await this.finish("quit");
  }

  /** Repeat the warm-up after a calibrated side turned out too small. */
  retryCalibration(): void {
    this.d.view.hidePause();
    this.beginWarmUp();
  }

  // ---- warm-up ----------------------------------------------------------

  private beginWarmUp(): void {
    this.d.view.setAnswers([]);
    this.d.view.clearMarks();
    this.targets = null;
    this.d.engine.setTargets([]);
    this.anchors = defaultAnchors(NOMINAL_RANGE);
    const now = this.d.clock.now();
    this.phase = "centring";
    this.phaseStart = now;
    this.centreSamples = [];
    this.d.guide?.({ yaw: 0, pitch: 0, roll: 0 });
    this.d.view.setAct("warmup");
    this.d.view.setFocus(null, 0);
    this.d.view.setWaiting(this.d.centering ? "camera" : "warmup");
    this.d.view.setQuestion({ kicker: "Warm-up", text: "Look at the middle of the board" });
    this.say(LINES.centre, "calm");
    if (!this.introSpoken && this.recipe.intro) {
      this.introSpoken = true;
      this.d.sound.speak(this.recipe.intro);
    }
  }

  private introSpoken = false;

  private beginCalibration(): void {
    this.phase = "calibrating";
    this.stepIndex = 0;
    this.d.view.setWaiting("warmup");
    this.d.engine.startCalibration(prescriptionMax(this.recipe));
    this.say(LINES.calibrationStart, "calm");
    this.showStep();
  }

  private showStep(): void {
    const s = this.steps[this.stepIndex];
    if (!s) return;
    const now = this.d.clock.now();
    this.phaseStart = now;
    this.phaseUntil = now + this.t.calibrationStepMs;
    this.reachedSince = null;
    this.stepPeak = 0;
    this.d.view.setQuestion({
      kicker: `Warm-up ${this.stepIndex + 1} of ${this.steps.length}`,
      text: calibrationPrompt(s.axis, s.direction),
    });
    const signed = s.direction === "positive" ? s.goal : -s.goal;
    this.d.guide?.({ yaw: 0, pitch: 0, roll: 0, [s.axis]: signed } as unknown as HeadAngles);
  }

  private finishCalibration(): void {
    const result = this.d.engine.finishCalibration();
    this.d.view.setStepProgress(null);
    // Mouse or keys: glide back to the middle, then hand control to the player.
    this.d.guide?.({ yaw: 0, pitch: 0, roll: 0 });
    this.d.guide?.(null);
    const range = this.d.engine.safeRange();
    const tooSmall = !result || !rangeFitsRecipe(this.recipe, range, this.margin);
    if (tooSmall) {
      this.phase = "calibration-retry";
      this.d.view.setWaiting(null);
      this.say(LINES.calibrationTooSmall, "slow");
      this.d.view.setQuestion({ text: "Let's warm up once more" });
      this.d.view.showRetryCalibration(LINES.calibrationTooSmall, () => this.retryCalibration());
      return;
    }
    this.anchors = defaultAnchors(range);
    this.enterRest("The board knows your range", LINES.calibrationDone);
  }

  private enterRest(heading: string, line: string): void {
    this.phase = "resting";
    this.restSince = null;
    this.d.view.setAct("questions");
    this.d.view.setFocus(null, 0);
    this.d.view.setWaiting("next");
    this.d.view.clearMarks();
    this.d.view.setAnswers([]);
    this.d.view.setDwell(0);
    this.d.view.setQuestion({ text: heading, sub: "Return to the middle" });
    this.say(line, "calm");
  }

  // ---- questions --------------------------------------------------------

  private ask(): void {
    const q = this.recipe.questions[this.qIndex];
    if (!q) {
      void this.finish("finished");
      return;
    }
    this.phase = "asking";
    this.recording = true;
    this.d.view.setWaiting(null);
    this.d.view.setAct("questions");
    this.question = q;
    this.dwell = { fill: 0, at: -Infinity, id: null };
    this.restSince = null;
    const range = this.d.engine.safeRange();
    const planned = targetsForQuestion(q, this.recipe, range, this.margin);
    this.d.engine.setTargets(planned.specs);
    // The engine's placement is the truth for drawing, sound and the readout.
    const targets: QuestionTargets = { ...planned, placed: [...this.d.engine.activeTargets()] };
    this.targets = targets;
    this.anchors = anchorsFor(targets.placed, range);

    const byMv = new Map(this.recipe.movements.map((m) => [m.id, m] as const));
    this.d.view.clearMarks();
    this.d.view.setQuestion({ kicker: `Question ${this.qIndex + 1} of ${this.recipe.questions.length}`, text: q.prompt.text });
    this.d.view.setAnswers(
      q.options.flatMap((o) => {
        const placed = targets.placed.find((p) => p.id === o.id);
        const mv = byMv.get(o.movement);
        if (!placed || !mv) return [];
        return [{ id: o.id, text: o.text, point: anglesToBoard(placed.angles, range, this.anchors), cue: sideCue(mv.axis, o.direction) }];
      }),
    );
    this.say(q.hint?.text ?? LINES.holdStill, "calm");
    this.d.sound.speak(q.prompt);
  }

  private onSelected(id: string): void {
    const q = this.question;
    if (!q || this.phase !== "asking") return;
    this.phase = "reacting";
    this.d.engine.setTargets([]);
    this.d.sound.whisper(0);
    this.d.view.setFocus(id, 1);
    const correct = id === q.answer;
    const movement = this.movementOf.get(`${q.id}/${id}`);
    this.recorder.answer({ questionId: q.id, optionId: id, correct, ...(movement ? { movement } : {}) });
    this.d.view.markAnswer(id, correct ? "right" : "wrong");
    if (!correct) this.d.view.markAnswer(q.answer, "right");
    this.d.view.setDwell(0);
    this.d.sound.slot(correct ? "correct" : "wrong");
    const reaction: Line = (correct ? q.onCorrect : q.onWrong) ?? { text: correct ? LINES.correct : LINES.wrong };
    this.say(reaction.text, correct ? "happy" : "oops");
    this.d.sound.speak(reaction);
    this.phaseUntil = this.d.clock.now() + this.t.reactionMs;
  }

  // ---- engine events ----------------------------------------------------

  private onEngineEvent(e: HeadMotionEvent): void {
    switch (e.type) {
      case "pause": {
        this.paused = true;
        this.dwell = { fill: 0, at: -Infinity, id: null };
        this.d.sound.silence();
        this.d.view.setDwell(0);
        this.d.view.setFocus(null, 0);
        if (this.activeId) this.d.view.markAnswer(this.activeId, null);
        this.activeId = null;
        this.d.view.setPlanchette(this.shown, { edge: false, frozen: true });
        this.d.view.showPause(
          {
            reason: e.reason,
            text: pauseLine(e.reason),
            canResume: e.reason === "manual",
            resumesItself: pauseResumesItself(e.reason),
          },
          {
            onResume: () => this.resume(),
            onQuit: () => void this.quit(),
            ...(e.reason === "no-camera" && this.d.onUseKeys ? { onUseKeys: this.d.onUseKeys } : {}),
          },
        );
        break;
      }
      case "resume":
        this.paused = false;
        this.restSince = null;
        this.reachedSince = null;
        this.d.view.hidePause();
        this.d.view.say(this.baseSay.text, this.baseSay.mood);
        break;
      case "edge-warning":
        this.edgeUntil = this.d.clock.now() + this.t.edgeGlowMs;
        this.d.view.say(e.ghostCue, "slow");
        this.d.sound.slot("edgeWarning");
        break;
      case "dwell-progress":
        if (this.phase === "asking" && !this.paused) {
          this.dwell = { fill: e.fill, at: this.d.clock.now(), id: e.targetId };
        }
        break;
      case "target-selected":
        if (!this.paused) this.onSelected(e.targetId);
        break;
      default:
        break;
    }
  }

  // ---- frame ------------------------------------------------------------

  /** Call every animation frame with the engine's clock time. */
  frame(now: number): void {
    if (this.ended || this.phase === "idle") return;
    const dt = this.lastFrame === null ? 0 : Math.max(0, now - this.lastFrame);
    this.lastFrame = now;

    // A pause never eats phase time: deadlines slide while paused, and the
    // planchette, parallax and readout stay frozen.
    if (this.paused) {
      this.phaseUntil += dt;
      this.phaseStart += dt;
      if (this.restSince !== null) this.restSince += dt;
      return;
    }

    const calibrated = this.d.engine.calibrationResult() !== null;
    const range = calibrated ? this.d.engine.safeRange() : NOMINAL_RANGE;
    const sample = this.d.pose.latest();
    let angles: HeadAngles | null = null;
    if (sample && sample.reliable) {
      angles = clampToSafeRange(sample.angles, range);
      this.lastAngles = angles;
      this.shown = ease(this.shown, anglesToBoard(angles, range, this.anchors), 0.25);
      this.head = ease(this.head, anglesToBoard(angles, range), 0.08);
    }
    const edge = now < this.edgeUntil;
    this.d.view.setPlanchette(this.shown, { edge, frozen: false });
    this.d.view.setParallax(this.head);
    if (!edge && this.edgeUntil > -Infinity) {
      this.edgeUntil = -Infinity;
      this.d.view.say(this.baseSay.text, this.baseSay.mood);
    }

    switch (this.phase) {
      case "centring":
        this.updateCentring(now);
        break;
      case "calibrating":
        if (sample && sample.reliable) this.updateCalibrating(now, sample.angles);
        else this.updateCalibrating(now, null);
        break;
      case "asking":
        if (angles) this.recorder.sample(angles, range);
        this.updateAsking(now, angles);
        break;
      case "reacting":
        if (angles) this.recorder.sample(angles, range);
        if (now >= this.phaseUntil) {
          this.qIndex += 1;
          if (this.qIndex >= this.recipe.questions.length) void this.finish("finished");
          else {
            this.enterRest("Return to the middle", LINES.rest);
            // Mouse or keys: glide back to the middle by itself, then hand control back.
            this.d.guide?.({ yaw: 0, pitch: 0, roll: 0 });
            this.d.guide?.(null);
          }
        }
        break;
      case "resting":
        if (angles) {
          if (this.recording) this.recorder.sample(angles, range);
          this.updateResting(now, angles);
        }
        break;
      default:
        break;
    }
    this.d.view.setHud(this.hud(calibrated ? range : null));
  }

  private updateCentring(now: number): void {
    const elapsed = now - this.phaseStart;
    this.d.view.setStepProgress(Math.min(1, elapsed / this.t.centreStillMs));
    if (!this.d.centering) {
      // Mouse or keys: the virtual head is exactly centred already.
      if (elapsed >= this.t.centreStillMs) this.beginCalibration();
      return;
    }
    const raw = this.d.centering.rawLatest();
    if (raw && raw.reliable) this.centreSamples.push(raw.angles);
    // Measure over the trailing stillness window.
    const perMs = this.centreSamples.length / Math.max(1, elapsed);
    const want = Math.max(10, Math.round(perMs * this.t.centreStillMs));
    const recent = this.centreSamples.slice(-want);
    const rest = elapsed >= this.t.centreStillMs ? restPose(recent) : null;
    if (rest) {
      this.d.centering.setOffset(rest);
      this.beginCalibration();
      return;
    }
    if (elapsed >= this.t.centreMaxMs) {
      // Could not find a steady centre: carry on with the camera's own zero.
      this.beginCalibration();
      return;
    }
    if (elapsed >= this.t.centreMaxMs / 2 && this.baseSay.text !== LINES.centreRetry) this.say(LINES.centreRetry, "slow");
  }

  private updateCalibrating(now: number, raw: HeadAngles | null): void {
    const s = this.steps[this.stepIndex];
    if (!s) {
      this.finishCalibration();
      return;
    }
    if (raw) {
      const v = s.direction === "positive" ? raw[s.axis] : -raw[s.axis];
      this.stepPeak = Math.max(this.stepPeak, v);
      // Reached the prescribed angle (or as near as a 1-degree margin): hold briefly, then move on.
      if (v >= s.goal - 1) this.reachedSince ??= now;
      else this.reachedSince = null;
    }
    const total = this.t.calibrationStepMs;
    const reachedFor = this.reachedSince === null ? 0 : now - this.reachedSince;
    const elapsed = now - this.phaseStart;
    const timeFrac = elapsed / total;
    const reachFrac = Math.min(1, Math.max(0, this.stepPeak) / Math.max(1, s.goal));
    this.d.view.setStepProgress(Math.max(timeFrac, reachFrac));
    const done = now >= this.phaseUntil || (elapsed >= this.t.calibrationMinMs && reachedFor >= this.t.calibrationHoldMs);
    if (!done) return;
    this.stepIndex += 1;
    if (this.stepIndex >= this.steps.length) this.finishCalibration();
    else this.showStep();
  }

  private updateAsking(now: number, angles: HeadAngles | null): void {
    // The engine emits nothing when the head leaves a zone, so a stale fill means 0.
    const fresh = now - this.dwell.at <= this.t.dwellStaleMs;
    const fill = fresh ? this.dwell.fill : 0;
    const id = fresh ? this.dwell.id : null;
    if (id !== this.activeId) {
      if (this.activeId) this.d.view.markAnswer(this.activeId, null);
      if (id) this.d.view.markAnswer(id, "active");
      this.activeId = id;
    }
    this.d.view.setDwell(fill);

    if (angles && this.targets) {
      // Light and whisper follow progress toward an answer, never mere nearness at the middle.
      const focus = focusOf(angles, this.targets.placed);
      this.d.sound.whisper(focus ? focus.level : 0);
      this.d.view.setFocus(focus ? focus.id : null, focus ? focus.level : 0);
    }
  }

  private updateResting(now: number, angles: HeadAngles): void {
    const n = this.t.neutralDeg;
    const near = Math.abs(angles.yaw) < n && Math.abs(angles.pitch) < n && Math.abs(angles.roll) < n;
    if (!near) {
      this.restSince = null;
      return;
    }
    if (this.restSince === null) this.restSince = now;
    if (now - this.restSince >= this.t.restNeutralMs) this.ask();
  }

  private stageText(): string {
    switch (this.phase) {
      case "centring":
      case "calibrating":
      case "calibration-retry":
        return "Warm-up";
      case "finished":
      case "quit":
        return "Tonight's session";
      default:
        return `Question ${Math.min(this.qIndex + 1, this.recipe.questions.length)} of ${this.recipe.questions.length}`;
    }
  }

  private hud(range: SafeRange | null): HudModel {
    const targets: ReadonlyArray<PlacedTarget> = this.phase === "asking" && this.targets ? this.targets.placed : [];
    return hudModel({
      movements: this.recipe.movements,
      angles: this.lastAngles,
      range,
      targets,
      best: (axis, dir) => this.recorder.best(axis, dir),
      repsFor: (id) => this.recorder.repsFor(id),
      stage: this.stageText(),
    });
  }

  private say(text: string, mood: Mood): void {
    this.baseSay = { text, mood };
    this.d.view.say(text, mood);
  }

  // ---- end --------------------------------------------------------------

  private async finish(reason: "finished" | "quit"): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.unsubscribe?.();
    this.d.sound.silence();
    this.d.engine.dispose();
    this.d.view.setAnswers([]);
    this.d.view.setDwell(0);
    this.d.view.hidePause();
    this.phase = reason === "quit" ? "quit" : "finished";

    const record = this.recorder.toRecord({
      gameId: this.d.gameId,
      title: this.recipe.title,
      date: (this.d.today ?? (() => new Date()))(),
      prescribedReps: this.prescribedReps,
      movements: this.recipe.movements,
    });
    const outro = this.recipe.outro?.text ?? LINES.finished;
    if (reason === "quit" && record.reps === 0) {
      this.d.onEnd?.(reason);
      return;
    }
    let saveError: string | undefined;
    try {
      await this.d.store.save(record);
    } catch {
      saveError = "Your progress couldn't be saved on this device. The numbers are shown here, so note them down if you'd like to keep them.";
    }
    let history: SessionRecord[] = [];
    try {
      history = await this.d.store.list(this.d.gameId);
    } catch {
      history = [];
    }
    if (saveError) history = [...history, record];

    const calibrated = this.d.engine.calibrationResult() !== null;
    const hud = hudModel({
      movements: this.recipe.movements,
      angles: null,
      range: calibrated ? this.d.engine.safeRange() : null,
      targets: [],
      best: (axis, dir) => this.recorder.best(axis, dir),
      repsFor: (id) => this.recorder.repsFor(id),
      stage: this.stageText(),
    });
    this.say(outro, "happy");
    this.d.view.setWaiting(null);
    this.d.view.setFocus(null, 0);
    this.d.view.setAct("finished");
    this.d.view.setQuestion({ text: "That's all for tonight", sub: `${record.reps} of ${this.prescribedReps} reps` });
    if (reason === "finished") this.d.sound.speak(this.recipe.outro ?? { text: outro });
    this.d.view.setHud(hud);
    this.d.view.showSummary({
      title: this.recipe.title,
      reps: record.reps,
      prescribedReps: this.prescribedReps,
      record,
      hud,
      history,
      ...(saveError ? { saveError } : {}),
      outro,
    });
    this.d.onEnd?.(reason);
  }
}

/** Light easing for drawing only. Never used for scoring. */
function ease(prev: BoardPoint, next: BoardPoint, k: number): BoardPoint {
  return { x: prev.x + (next.x - prev.x) * k, y: prev.y + (next.y - prev.y) * k };
}
