// First look: the board running on the real head-motion engine with the demo game.
import { clampToSafeRange, type HeadAngles } from "../src/angles.js";
import { HeadMotionEngine } from "../src/pose/head-motion.js";
import type { PoseSource } from "../src/pose/pose-source.js";
import { MediaPipePoseSource } from "../src/pose/browser/mediapipe-pose-source.js";
import { InputPoseSource } from "../src/runtime/input-pose-source.js";
import { anglesToBoard, prescriptionMax, targetsForQuestion, usedSides, MIN_USABLE_EDGE_DEG, rangeEdge } from "../src/runtime/layout.js";
import { LINES, calibrationPrompt, pauseLine, pauseResumesItself, sideCue } from "../src/runtime/ghost-lines.js";
import { validateRecipe, type Recipe } from "../src/runtime/recipe.js";
import { BoardView, type ViewAssets } from "./view.js";

const root = document.getElementById("root") as HTMLElement;
const GAME = "games/demo/";

async function main(): Promise<void> {
  const res = await fetch(`${GAME}recipe.json`);
  const parsed = validateRecipe(await res.json());
  if (!parsed.ok) throw new Error(parsed.errors.map((e) => `${e.path}: ${e.message}`).join("\n"));
  const recipe = parsed.recipe;
  const img = recipe.images ?? {};
  const u = (p: string | undefined): string => (p ? `${GAME}${p}` : "");
  const assets: ViewAssets = {
    board: u(img.board),
    planchette: u(img.planchette),
    cover: u(img.cover),
    ghost: { calm: u(img.ghostCalm), happy: u(img.ghostHappy), oops: u(img.ghostOops), slow: u(img.ghostSlow) },
  };
  const view = new BoardView(root, assets, recipe.theme.variant);
  view.setReps("");
  view.setQuestion({ text: recipe.title });
  view.say(LINES.welcome, "calm");
  view.setPlanchette({ x: 0, y: 0 }, { edge: false, frozen: false });

  view.showPanel((p) => {
    const g = document.createElement("div");
    g.className = "menu-ghost";
    const gi = document.createElement("img");
    gi.src = assets.ghost.calm;
    gi.alt = "";
    g.append(gi);
    const h = document.createElement("h1");
    h.textContent = recipe.title;
    const intro = document.createElement("p");
    intro.textContent = recipe.intro?.text ?? LINES.welcome;
    const small = document.createElement("p");
    small.className = "small";
    small.textContent =
      "A cozy game that turns head exercises into trivia. It is entertainment that can complement a physiotherapist's program. Your physiotherapist's prescription and judgment always come first. Camera pictures never leave your device.";
    const actions = document.createElement("div");
    actions.className = "actions";
    const cam = button("Play with camera", true, () => void begin(new MediaPipePoseSource({
      modelAssetPath: new URL("mediapipe/face_landmarker.task", location.href).href,
      wasmRoot: new URL("mediapipe/wasm", location.href).href,
    }), false));
    const mouse = button("Mouse or arrow keys", false, () => void begin(new InputPoseSource(), true));
    actions.append(cam, mouse);
    p.append(g, h, intro, small, actions);
  }, { cover: true });

  function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = primary ? "btn primary" : "btn";
    b.textContent = label;
    b.addEventListener("click", onClick);
    return b;
  }

  async function begin(pose: PoseSource, isInput: boolean): Promise<void> {
    view.hidePanel();
    const engine = new HeadMotionEngine({
      pose,
      config: { dwellMs: recipe.dwellSeconds * 1000, prescription: prescriptionMax(recipe) },
    });
    let paused = false;
    let phase: "calibrating" | "playing" | "reacting" | "rest" | "done" = "calibrating";
    let qIndex = 0;
    let reps = 0;
    let dwellFill = 0;
    let dwellAt = 0;
    let activeId: string | null = null;
    let shown = { x: 0, y: 0 };
    let edgeGlow = false;

    const nominal = { minYaw: -40, maxYaw: 40, minPitch: -30, maxPitch: 30, minRoll: -25, maxRoll: 25 };
    const range = () => (engine.calibrationResult() ? engine.safeRange() : nominal);

    engine.on((e) => {
      switch (e.type) {
        case "pause":
          paused = true;
          view.setPlanchette(shown, { edge: false, frozen: true });
          view.say(pauseLine(e.reason), "slow");
          view.showPanel((p) => {
            const h = document.createElement("h2");
            h.textContent = "Resting for a moment";
            const t = document.createElement("p");
            t.textContent = pauseLine(e.reason);
            const actions = document.createElement("div");
            actions.className = "actions";
            if (e.reason === "manual") actions.append(button("Resume", true, () => engine.resume()));
            actions.append(button("Quit", false, () => location.reload()));
            p.append(h, t, actions);
            if (pauseResumesItself(e.reason)) {
              const s = document.createElement("p");
              s.className = "small";
              s.textContent = "We'll continue by ourselves once you're back near the middle.";
              p.insertBefore(s, actions);
            }
          });
          break;
        case "resume":
          paused = false;
          view.hidePanel();
          view.say("", "calm");
          break;
        case "edge-warning":
          view.say(e.ghostCue, "slow");
          break;
        case "dwell-progress":
          dwellFill = e.fill;
          dwellAt = performance.now();
          if (activeId !== e.targetId) {
            if (activeId) view.markAnswer(activeId, null);
            activeId = e.targetId;
            view.markAnswer(activeId, "active");
          }
          break;
        case "target-selected":
          if (phase === "playing") onSelected(e.targetId);
          break;
        default:
          break;
      }
    });

    view.onPause = () => (paused ? engine.resume() : engine.pause());
    view.onLeave = () => location.reload();
    view.onAnswerClick = (id) => {
      if (!(pose instanceof InputPoseSource) || phase !== "playing") return;
      const t = engine.activeTargets().find((x) => x.id === id);
      if (t) pose.aimAt(t.angles);
    };

    await engine.start();
    requestAnimationFrame(frame);

    // ---- calibration ----
    const steps = usedSides(recipe);
    view.setReps("");
    view.setAnswers([]);
    engine.startCalibration(prescriptionMax(recipe));
    view.say(LINES.calibrationStart, "calm");
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i]!;
      view.setQuestion({ kicker: `Warm-up ${i + 1} of ${steps.length}`, text: calibrationPrompt(s.axis, s.direction), sub: isInput ? "Use the mouse or arrow keys." : undefined });
      await countdown(4500);
    }
    const cal = engine.finishCalibration();
    view.setStepProgress(null);
    const tooSmall = steps.some((s) => cal && rangeEdge(cal.range, s.axis, s.direction) < MIN_USABLE_EDGE_DEG);
    if (tooSmall) {
      view.say(LINES.calibrationTooSmall, "slow");
      view.setQuestion({ text: "Let's try the warm-up once more" });
      view.showPanel((p) => {
        const t = document.createElement("p");
        t.textContent = LINES.calibrationTooSmall;
        const actions = document.createElement("div");
        actions.className = "actions";
        actions.append(button("Try the warm-up again", true, () => location.reload()));
        p.append(t, actions);
      });
      return;
    }
    view.say(LINES.calibrationDone, "happy");
    await sleep(1800);
    nextQuestion();

    // ---- play ----
    function nextQuestion(): void {
      const q = recipe.questions[qIndex];
      if (!q) return finish();
      phase = "playing";
      activeId = null;
      const targets = targetsForQuestion(q, recipe, engine.safeRange());
      engine.setTargets(targets.specs);
      const byMv = new Map(recipe.movements.map((m) => [m.id, m] as const));
      view.clearMarks();
      view.setQuestion({ kicker: `Question ${qIndex + 1} of ${recipe.questions.length}`, text: q.prompt.text });
      view.setAnswers(
        q.options.flatMap((o) => {
          const t = targets.placed.find((p) => p.id === o.id);
          const mv = byMv.get(o.movement);
          if (!t || !mv) return [];
          return [{ id: o.id, text: o.text, point: anglesToBoard(t.angles, engine.safeRange()), cue: sideCue(mv.axis, o.direction) }];
        }),
      );
      view.say(q.hint?.text ?? "", "calm");
      view.setReps(`Reps ${reps}`);
    }

    function onSelected(id: string): void {
      const q = recipe.questions[qIndex]!;
      phase = "reacting";
      engine.setTargets([]);
      reps += 1;
      view.setReps(`Reps ${reps}`);
      const ok = id === q.answer;
      view.markAnswer(id, ok ? "right" : "wrong");
      if (!ok) view.markAnswer(q.answer, "right");
      view.say(q.onCorrect && ok ? q.onCorrect.text : q.onWrong && !ok ? q.onWrong.text : ok ? LINES.correct : LINES.wrong, ok ? "happy" : "oops");
      window.setTimeout(() => {
        phase = "rest";
        view.setDwell(0);
        view.say(LINES.rest, "calm");
        view.setQuestion({ text: "Drift back to the middle" });
        restSince = 0;
      }, 2400);
    }

    let restSince = 0;
    function checkRest(a: HeadAngles, now: number): void {
      const near = Math.abs(a.yaw) < 6 && Math.abs(a.pitch) < 6 && Math.abs(a.roll) < 6;
      if (!near || paused) {
        restSince = 0;
        return;
      }
      if (restSince === 0) restSince = now;
      if (now - restSince > 700) {
        qIndex += 1;
        restSince = 0;
        phase = "playing";
        nextQuestion();
      }
    }

    function finish(): void {
      phase = "done";
      view.setAnswers([]);
      view.say(recipe.outro?.text ?? LINES.finished, "happy");
      view.setQuestion({ text: "All done, well played!", sub: `${reps} reps today` });
      engine.dispose();
    }

    // ---- render loop ----
    function frame(now: number): void {
      const s = pose.latest();
      if (s && !paused && phase !== "done") {
        const r = range();
        const a = clampToSafeRange(s.angles, r);
        const target = anglesToBoard(a, r);
        shown = { x: shown.x + (target.x - shown.x) * 0.25, y: shown.y + (target.y - shown.y) * 0.25 };
        edgeGlow = phase !== "calibrating" && Math.max(Math.abs(target.x), Math.abs(target.y)) > 0.9;
        view.setPlanchette(shown, { edge: edgeGlow, frozen: false });
        if (phase === "rest") checkRest(a, now);
      }
      const fill = now - dwellAt < 160 && phase === "playing" ? dwellFill : 0;
      if (phase === "playing" && fill === 0 && activeId) {
        view.markAnswer(activeId, null);
        activeId = null;
      }
      view.setDwell(fill);
      if (phase !== "done") requestAnimationFrame(frame);
    }

    function countdown(ms: number): Promise<void> {
      return new Promise((resolve) => {
        const t0 = performance.now();
        const tick = (): void => {
          const f = (performance.now() - t0) / ms;
          view.setStepProgress(Math.min(1, f));
          if (f >= 1) resolve();
          else requestAnimationFrame(tick);
        };
        tick();
      });
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

main().catch((err: unknown) => {
  root.textContent = `The spirit board couldn't open. Reload the page to try again. (${err instanceof Error ? err.message : String(err)})`;
});

export type { Recipe };
