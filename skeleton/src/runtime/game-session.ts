/**
 * GameSession: runs one play-through of a recipe on the head-motion engine.
 *
 * A state machine driven by `frame(now)` (called every animation frame) and
 * by engine events. All time comes from the clock the engine uses, so tests
 * drive it with a fake clock and a scripted pose source, with no timers.
 *
 * The flow is a calm onboarding, one thing at a time, then the game:
 *
 *   centring (camera only) → one warm-up line per side → ready (Start button)
 *   → intro → (rest → question → reaction)* → summary
 *
 * Safety is the engine's job (jerk pause, stale/unreliable pause, edge
 * warning, clamping); motion-tuning.ts sets its speed ceiling so that only a
 * genuinely sudden jerk pauses, and this class adds the gentle "slower" hint
 * below it. This class never widens the range, never places a target outside
 * it, never selects anything while paused, and never asks for a hold at the
 * extreme: a warm-up side ends as soon as the player stops where it is
 * comfortable. Everything it draws or records comes from the pose clamped to
 * the safe range.
 *
 * Not a medical device: entertainment that can complement a physiotherapist's
 * program. The prescription and the physiotherapist's judgment come first.
 */

import { clampToSafeRange, type HeadAngles, type SafeRange } from "../angles.js";
import type { MonotonicClock } from "../pose/clock.js";
import type { HeadMotionEngine } from "../pose/head-motion.js";
import type { PoseSource } from "../pose/pose-source.js";
import { targetMarginFraction, type PlacedTarget } from "../pose/targeting.js";
import type { HeadMotionEvent } from "../pose/types.js";
import { restPose, type CenteredPoseSource } from "./centering.js";
import { LINES, calibrationPrompt, pauseLine, pauseResumesItself, pauseShort, sideCue, warmupVoiceId, type PauseReason } from "./ghost-lines.js";
import { hudModel, type HudModel } from "./hud.js";
import {
  anchorsFor,
  anglesToBoard,
  defaultAnchors,
  focusOf,
  calibrationMax,
  rangeFitsRecipe,
  targetsForQuestion,
  usedSides,
  type BoardPoint,
  type QuestionTargets,
  type SideAnchors,
} from "./layout.js";
import { HINT_DEG_PER_SEC, HINT_SHOW_MS, HINT_VOICE_EVERY_MS, SpeedMonitor } from "./motion-tuning.js";
import type { Direction, Line, Question, Recipe, RecipeAxis, VoiceId } from "./recipe.js";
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
  /** One short line for the screen. */
  readonly text: string;
  /** The full line (for a panel or screen readers). */
  readonly detail: string;
  /** True only for a manual pause; safety pauses clear themselves. */
  readonly canResume: boolean;
  readonly resumesItself: boolean;
}

export interface SessionSummary {
  readonly title: string;
  readonly reps: number;
  readonly prescribedReps: number;
  readonly record: SessionRecord;
  /** The angle readout, frozen at the end: shown only here, not during play. */
  readonly hud: HudModel;
  readonly history: readonly SessionRecord[];
  /** Set when the record could not be saved on this device. */
  readonly saveError?: string;
  readonly outro: string;
  /** Pauses for sudden (jerky) movement during this session. */
  readonly jerkPauses: number;
}

/** What the player is waiting for; the view shows a small thinking orb. */
export type Waiting = "camera" | "warmup" | "next";
/** Part of the session: the onboarding (dusk, empty screen), the questions (night), the end. */
export type Act = "warmup" | "questions" | "finished";
/** A gentle hint that never stops play. */
export type Hint = "slower" | "edge";

export interface GameView {
  /** The one line on screen: centred during the onboarding, along the top edge in the game. */
  setQuestion(o: { kicker?: string; text: string; sub?: string }): void;
  setStepProgress(frac: number | null): void;
  setAnswers(list: readonly AnswerSpec[]): void;
  markAnswer(id: string, state: AnswerState): void;
  clearMarks(): void;
  /** Planchette position in board units. */
  setPlanchette(point: BoardPoint, state: { edge: boolean; frozen: boolean }): void;
  /** Head position in board units, for the parallax of the scene. */
  setParallax(head: BoardPoint): void;
  setDwell(fill: number): void;
  /** The answer the head is heading toward, with progress 0..1. `null` clears it. */
  setFocus(id: string | null, level: number): void;
  setWaiting(waiting: Waiting | null): void;
  setAct(act: Act): void;
  /** The ghost's full line; spoken, and kept for screen readers rather than shown. */
  say(text: string, mood: Mood): void;
  setHud(model: HudModel): void;
  /** Live head angles (clamped to the range) for the corner head; `null` = no reliable data. */
  setHead(angles: HeadAngles | null, range: SafeRange | null): void;
  setHint(hint: Hint | null): void;
  /** The last onboarding screen: one line and a Start button. */
  showReady(text: string, onStart: () => void): void;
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
  /**
   * Read a line aloud: its audio file, or speech synthesis unless `synth` is
   * false. Settles when it ends, fails, or is cut off.
   */
  speak(line: Line, opts?: { synth?: boolean; interrupt?: boolean }): Promise<void>;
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
  /** Stillness near the furthest point that also ends a side: the player stopped where it is comfortable. */
  readonly comfortHoldMs: number;
  /** How long "That's far enough" stays on screen. */
  readonly notedMs: number;
  readonly reactionMs: number;
  readonly restNeutralMs: number;
  readonly neutralDeg: number;
  readonly dwellStaleMs: number;
  readonly edgeGlowMs: number;
  /** Longest the game waits for a line to finish before carrying on. */
  readonly speechWaitMaxMs: number;
}

export const DEFAULT_TIMINGS: Timings = {
  centreMaxMs: 9000,
  centreStillMs: 1200,
  calibrationStepMs: 12000,
  calibrationMinMs: 1500,
  calibrationHoldMs: 600,
  comfortHoldMs: 1200,
  notedMs: 1600,
  reactionMs: 2600,
  restNeutralMs: 700,
  neutralDeg: 6,
  dwellStaleMs: 160,
  edgeGlowMs: 2500,
  speechWaitMaxMs: 15000,
};

/** A warm-up side that ends by stopping must have moved at least this far. */
const COMFORT_MIN_DEG = 8;
/** "Near the furthest point" while stopping, in degrees. */
const COMFORT_NEAR_DEG = 2;
/** "Still" while stopping, in degrees per second. */
const COMFORT_STILL_DEG_PER_SEC = 15;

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
  | "ready"
  | "intro"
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

const NEUTRAL: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };

export class GameSession {
  private readonly t: Timings;
  private readonly recorder = new SessionRecorder();
  private readonly steps: readonly Step[];
  private readonly prescribedReps: number;
  private readonly movementOf = new Map<string, string>();
  private readonly speed = new SpeedMonitor();

  private phase: Phase = "idle";
  private stepIndex = 0;
  private phaseStart = 0;
  private phaseUntil = 0;
  private reachedSince: number | null = null;
  private stillNearPeakSince: number | null = null;
  private stepPeak = 0;
  private notedUntil: number | null = null;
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
  private hintUntil = -Infinity;
  private hint: "slower" | "edge" | null = null;
  private lastSlowVoice = -Infinity;
  private shown: BoardPoint = { x: 0, y: 0 };
  private head: BoardPoint = { x: 0, y: 0 };
  private lastAngles: HeadAngles | null = null;
  private restSince: number | null = null;
  /** Lines in flight: the game waits for them before moving on. */
  private speechToken = 0;
  private speaking = false;
  private jerkPauses = 0;
  private speakingSince = 0;
  /** Best angles count from the first question on, not the warm-up. */
  private recording = false;
  private ended = false;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly recipe: Recipe,
    private readonly d: GameSessionDeps,
  ) {
    this.t = { ...DEFAULT_TIMINGS, ...d.timings };
    const max = calibrationMax(recipe);
    this.steps = usedSides(recipe).map((s) => ({ ...s, goal: max[s.axis] }));
    this.prescribedReps = recipe.movements.reduce((n, m) => n + m.reps, 0);
    for (const q of recipe.questions) for (const o of q.options) this.movementOf.set(`${q.id}/${o.id}`, o.movement);
  }

  /** The engine's target margin (HeadMotionEngine.setTargets uses twice the edge band). */
  private get margin(): number {
    return targetMarginFraction(this.d.engine.config.edgeBandFraction);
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

  /** The player pressed Start on the ready screen. */
  begin(): void {
    if (this.phase !== "ready") return;
    this.phase = "intro";
    this.phaseUntil = this.d.clock.now() + this.t.speechWaitMaxMs;
    this.d.view.setAct("questions");
    this.d.view.setWaiting(null);
    if (this.recipe.intro) {
      this.d.view.setQuestion({ text: this.recipe.intro.text });
      this.speakTracked(this.recipe.intro);
    }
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

  // ---- voice ------------------------------------------------------------

  /** A recorded system line from the recipe, or the built-in text. */
  private voice(id: VoiceId, fallback: string): Line {
    return this.recipe.voice?.[id] ?? { text: fallback };
  }

  /** Speak and remember that a line is in flight, so the next step can wait for it. */
  private speakTracked(line: Line, opts?: { synth?: boolean; interrupt?: boolean }): Promise<void> {
    const token = ++this.speechToken;
    this.speaking = true;
    this.speakingSince = this.d.clock.now();
    return this.d.sound.speak(line, opts).then(() => {
      if (token === this.speechToken) this.speaking = false;
    });
  }

  private speechDone(now: number): boolean {
    return !this.speaking || now - this.speakingSince >= this.t.speechWaitMaxMs;
  }

  // ---- warm-up ----------------------------------------------------------

  private beginWarmUp(): void {
    this.d.view.setAnswers([]);
    this.d.view.clearMarks();
    this.targets = null;
    this.d.engine.setTargets([]);
    this.anchors = defaultAnchors(NOMINAL_RANGE);
    this.d.view.setAct("warmup");
    this.d.view.setFocus(null, 0);
    this.d.view.setHint(null);
    if (!this.d.centering) {
      // Mouse or keys: the virtual head is exactly centred already.
      this.beginCalibration();
      return;
    }
    this.phase = "centring";
    this.phaseStart = this.d.clock.now();
    this.centreSamples = [];
    this.d.view.setWaiting("warmup");
    const line = this.voice("warmupCentre", LINES.centre);
    this.d.view.setQuestion({ text: line.text });
    this.say(line.text, "calm");
    this.speakTracked(line);
  }

  private beginCalibration(): void {
    this.phase = "calibrating";
    this.stepIndex = 0;
    this.d.view.setWaiting("warmup");
    this.d.engine.startCalibration(calibrationMax(this.recipe));
    this.showStep();
  }

  private showStep(): void {
    const s = this.steps[this.stepIndex];
    if (!s) return;
    const now = this.d.clock.now();
    this.phaseStart = now;
    this.phaseUntil = now + this.t.calibrationStepMs;
    this.reachedSince = null;
    this.stillNearPeakSince = null;
    this.notedUntil = null;
    this.stepPeak = 0;
    const line = this.voice(warmupVoiceId(s.axis, s.direction), calibrationPrompt(s.axis, s.direction));
    this.d.view.setQuestion({ text: line.text });
    this.say(line.text, "calm");
    this.speakTracked(line);
    const signed = s.direction === "positive" ? s.goal : -s.goal;
    this.d.guide?.({ ...NEUTRAL, [s.axis]: signed } as HeadAngles);
  }

  private finishCalibration(): void {
    const result = this.d.engine.finishCalibration();
    this.d.view.setStepProgress(null);
    this.d.view.setWaiting(null);
    // Mouse or keys: glide back to the middle, then hand control to the player.
    this.d.guide?.(NEUTRAL);
    this.d.guide?.(null);
    const range = this.d.engine.safeRange();
    const tooSmall = !result || !rangeFitsRecipe(this.recipe, range, this.margin);
    if (tooSmall) {
      this.phase = "calibration-retry";
      this.say(LINES.calibrationTooSmall, "slow");
      this.d.view.setQuestion({ text: "Let's warm up once more" });
      this.d.view.showRetryCalibration(LINES.calibrationTooSmall, () => this.retryCalibration());
      return;
    }
    this.anchors = defaultAnchors(range);
    this.phase = "ready";
    this.d.view.setQuestion({ text: LINES.ready });
    this.say(LINES.ready, "calm");
    this.d.view.showReady(LINES.ready, () => this.begin());
  }

  private enterRest(heading: string): void {
    this.phase = "resting";
    this.restSince = null;
    this.d.view.setAct("questions");
    this.d.view.setFocus(null, 0);
    this.d.view.setWaiting("next");
    this.d.view.clearMarks();
    this.d.view.setAnswers([]);
    this.d.view.setDwell(0);
    this.d.view.setQuestion({ text: heading });
    this.say(LINES.rest, "calm");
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
    this.d.view.setQuestion({ kicker: `${this.qIndex + 1} of ${this.recipe.questions.length}`, text: q.prompt.text });
    this.d.view.setAnswers(
      q.options.flatMap((o) => {
        const placed = targets.placed.find((p) => p.id === o.id);
        const mv = byMv.get(o.movement);
        if (!placed || !mv) return [];
        return [{ id: o.id, text: o.text, point: anglesToBoard(placed.angles, range, this.anchors), cue: sideCue(mv.axis, o.direction) }];
      }),
    );
    this.say(q.hint?.text ?? LINES.holdStill, "calm");
    // The prompt, then the hint, if the player is still thinking.
    void this.speakTracked(q.prompt).then(() => {
      if (this.phase === "asking" && this.question === q && q.hint && !this.paused) this.speakTracked(q.hint);
    });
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
    const answerText = q.options.find((o) => o.id === q.answer)?.text ?? "";
    this.d.view.setQuestion({ kicker: `${this.qIndex + 1} of ${this.recipe.questions.length}`, text: correct ? LINES.correctShort : `It was ${answerText}` });
    const reaction: Line = (correct ? q.onCorrect : q.onWrong) ?? { text: correct ? LINES.correct : LINES.wrong };
    this.say(reaction.text, correct ? "happy" : "oops");
    this.speakTracked(reaction);
    this.phaseUntil = this.d.clock.now() + this.t.reactionMs;
  }

  // ---- engine events ----------------------------------------------------

  private onEngineEvent(e: HeadMotionEvent): void {
    switch (e.type) {
      case "pause": {
        if (e.reason === "jerk" && !this.paused) this.jerkPauses += 1;
        this.paused = true;
        this.dwell = { fill: 0, at: -Infinity, id: null };
        this.d.sound.silence();
        this.speed.reset();
        this.setHint(null);
        this.d.view.setDwell(0);
        this.d.view.setFocus(null, 0);
        if (this.activeId) this.d.view.markAnswer(this.activeId, null);
        this.activeId = null;
        this.d.view.setPlanchette(this.shown, { edge: false, frozen: true });
        this.d.view.setHead(null, null);
        this.d.view.showPause(
          {
            reason: e.reason,
            text: pauseShort(e.reason),
            detail: pauseLine(e.reason),
            canResume: e.reason === "manual",
            resumesItself: pauseResumesItself(e.reason),
          },
          {
            onResume: () => this.resume(),
            onQuit: () => void this.quit(),
            ...(e.reason === "no-camera" && this.d.onUseKeys ? { onUseKeys: this.d.onUseKeys } : {}),
          },
        );
        if (e.reason === "jerk") void this.d.sound.speak(this.voice("slowDown", pauseLine("jerk")), { interrupt: true });
        break;
      }
      case "resume":
        this.paused = false;
        this.restSince = null;
        this.reachedSince = null;
        this.stillNearPeakSince = null;
        this.speed.reset();
        this.d.view.hidePause();
        break;
      case "edge-warning":
        this.edgeUntil = this.d.clock.now() + this.t.edgeGlowMs;
        this.setHint("edge", this.edgeUntil);
        this.say(e.ghostCue, "slow");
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

  private setHint(h: "slower" | "edge" | null, until = -Infinity): void {
    if (h !== null) this.hintUntil = Math.max(this.hintUntil, until);
    if (h === this.hint) return;
    this.hint = h;
    this.d.view.setHint(h);
  }

  // ---- frame ------------------------------------------------------------

  /** Call every animation frame with the engine's clock time. */
  frame(now: number): void {
    if (this.ended || this.phase === "idle") return;
    const dt = this.lastFrame === null ? 0 : Math.max(0, now - this.lastFrame);
    this.lastFrame = now;

    // A pause never eats phase time: deadlines slide while paused, and the
    // planchette, parallax and head stay frozen.
    if (this.paused) {
      this.phaseUntil += dt;
      this.phaseStart += dt;
      if (this.restSince !== null) this.restSince += dt;
      if (this.notedUntil !== null) this.notedUntil += dt;
      this.speakingSince += dt;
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
      this.updateSpeedHint(now, sample.t, angles);
    }
    this.d.view.setHead(angles, calibrated ? range : null);
    const edge = now < this.edgeUntil;
    this.d.view.setPlanchette(this.shown, { edge, frozen: false });
    this.d.view.setParallax(this.head);
    if (this.hint !== null && now >= this.hintUntil) this.setHint(null);

    switch (this.phase) {
      case "centring":
        this.updateCentring(now);
        break;
      case "calibrating":
        this.updateCalibrating(now, sample && sample.reliable ? sample.angles : null);
        break;
      case "intro":
        if (this.speechDone(now) || now >= this.phaseUntil) this.enterRest(LINES.returnMiddle);
        break;
      case "asking":
        if (angles) this.recorder.sample(angles, range);
        this.updateAsking(now, angles);
        break;
      case "reacting":
        if (angles) this.recorder.sample(angles, range);
        if (now >= this.phaseUntil) {
          if (this.qIndex + 1 >= this.recipe.questions.length) {
            // The last answer: let its line finish, then the summary.
            if (this.speechDone(now)) {
              this.qIndex += 1;
              void this.finish("finished");
            }
          } else {
            this.qIndex += 1;
            this.enterRest(LINES.returnMiddle);
            // Mouse or keys: glide back to the middle by itself, then hand control back.
            this.d.guide?.(NEUTRAL);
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

  /** Brisk movement: a small hint and, now and then, the slow-down line. Play goes on. */
  private updateSpeedHint(now: number, t: number, angles: HeadAngles): void {
    const v = this.speed.push(t, angles);
    if (v <= HINT_DEG_PER_SEC) return;
    this.setHint("slower", now + HINT_SHOW_MS);
    // Never talk over the question or the warm-up instructions.
    if (now - this.lastSlowVoice >= HINT_VOICE_EVERY_MS && this.speechDone(now) && this.phase !== "reacting") {
      this.lastSlowVoice = now;
      void this.d.sound.speak(this.voice("slowDown", LINES.hintSlower));
    }
  }

  private updateCentring(now: number): void {
    const elapsed = now - this.phaseStart;
    const centering = this.d.centering;
    if (!centering) {
      this.beginCalibration();
      return;
    }
    const raw = centering.rawLatest();
    if (raw && raw.reliable) this.centreSamples.push(raw.angles);
    // Measure over the trailing stillness window.
    const perMs = this.centreSamples.length / Math.max(1, elapsed);
    const want = Math.max(10, Math.round(perMs * this.t.centreStillMs));
    const recent = this.centreSamples.slice(-want);
    const rest = elapsed >= this.t.centreStillMs ? restPose(recent) : null;
    if (rest && this.speechDone(now)) {
      centering.setOffset(rest);
      this.beginCalibration();
      return;
    }
    if (elapsed >= this.t.centreMaxMs && this.speechDone(now)) {
      // Could not find a steady centre: carry on with the camera's own zero.
      if (rest) centering.setOffset(rest);
      this.beginCalibration();
    }
  }

  private updateCalibrating(now: number, raw: HeadAngles | null): void {
    const s = this.steps[this.stepIndex];
    if (!s) {
      this.finishCalibration();
      return;
    }
    // "That's far enough" stays a moment before the next side.
    if (this.notedUntil !== null) {
      if (now >= this.notedUntil) this.nextStep();
      return;
    }
    const elapsed = now - this.phaseStart;
    if (raw) {
      const v = s.direction === "positive" ? raw[s.axis] : -raw[s.axis];
      if (v > this.stepPeak) {
        this.stepPeak = v;
        this.stillNearPeakSince = null;
      }
      // Reached the prescribed angle (a 1-degree margin): hold briefly.
      if (v >= s.goal - 1) this.reachedSince ??= now;
      else this.reachedSince = null;
      // Or stopped where it is comfortable: near the furthest point, and still.
      const still = this.speed.speed() < COMFORT_STILL_DEG_PER_SEC;
      if (this.stepPeak >= COMFORT_MIN_DEG && this.stepPeak - v <= COMFORT_NEAR_DEG && still) this.stillNearPeakSince ??= now;
      else this.stillNearPeakSince = null;
    }
    this.d.view.setStepProgress(Math.min(1, Math.max(0, this.stepPeak) / Math.max(1, s.goal)));
    const reached = this.reachedSince !== null && now - this.reachedSince >= this.t.calibrationHoldMs;
    const comfortable = this.stillNearPeakSince !== null && now - this.stillNearPeakSince >= this.t.comfortHoldMs;
    if (elapsed >= this.t.calibrationMinMs && (reached || comfortable)) {
      const line = this.voice("warmupReached", LINES.reached);
      this.notedUntil = now + this.t.notedMs;
      this.d.view.setQuestion({ text: line.text });
      this.say(line.text, "happy");
      this.speakTracked(line);
      // Mouse or keys: start back toward the middle while the line shows.
      this.d.guide?.(NEUTRAL);
      return;
    }
    if (now >= this.phaseUntil) this.nextStep();
  }

  private nextStep(): void {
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
    // Let the ghost finish its line before the next question.
    if (now - this.restSince >= this.t.restNeutralMs && this.speechDone(now)) this.ask();
  }

  private stageText(): string {
    switch (this.phase) {
      case "centring":
      case "calibrating":
      case "calibration-retry":
      case "ready":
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
    this.d.view.setHint(null);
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
    this.d.view.setWaiting(null);
    this.d.view.setFocus(null, 0);
    this.d.view.setAct("finished");
    this.say(outro, "happy");
    this.d.view.setQuestion({ text: "That's all for tonight" });
    if (reason === "finished") void this.d.sound.speak(this.recipe.outro ?? { text: outro });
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
      jerkPauses: this.jerkPauses,
    });
    this.d.onEnd?.(reason);
  }
}

/** Light easing for drawing only. Never used for scoring. */
function ease(prev: BoardPoint, next: BoardPoint, k: number): BoardPoint {
  return { x: prev.x + (next.x - prev.x) * k, y: prev.y + (next.y - prev.y) * k };
}
