/**
 * Browser shell: loads a game folder, shows the start screen, then wires the
 * head-motion engine, the pose source (camera or mouse and keys), sounds, storage
 * and the board view to a GameSession. No game logic lives here.
 */
import { HeadMotionEngine } from "../src/pose/head-motion.js";
import { systemClock } from "../src/pose/clock.js";
import type { PoseSource } from "../src/pose/pose-source.js";
import { MediaPipePoseSource } from "../src/pose/browser/mediapipe-pose-source.js";
import { CenteredPoseSource } from "../src/runtime/centering.js";
import { GameSession } from "../src/runtime/game-session.js";
import { describeLoadError, httpGameSource, loadGame, type LoadedGame } from "../src/runtime/game-folder.js";
import { LINES } from "../src/runtime/ghost-lines.js";
import { InputPoseSource } from "../src/runtime/input-pose-source.js";
import { prescriptionMax } from "../src/runtime/layout.js";
import { ENGINE_MOTION } from "../src/runtime/motion-tuning.js";
import { IndexedDbSessionStore } from "../src/runtime/session-store-idb.js";
import { WebAudioSounds } from "../src/runtime/sounds.js";
import { DEFAULT_ART, loadScene, resolveArt } from "./defaults.js";
import { BoardView } from "./view.js";

const root = document.getElementById("root") as HTMLElement;
const store = new IndexedDbSessionStore();

interface GameListing {
  readonly id: string;
  readonly title: string;
}

async function listGames(): Promise<GameListing[]> {
  try {
    const res = await fetch("games/index.json");
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data)
      ? data.filter((g): g is GameListing => typeof g?.id === "string" && typeof g?.title === "string")
      : [];
  } catch {
    return [];
  }
}

function chooseGame(id: string): void {
  const url = new URL(location.href);
  url.searchParams.set("game", id);
  location.href = url.toString();
}

async function main(): Promise<void> {
  const requested = new URLSearchParams(location.search).get("game") ?? "demo";
  const gameId = /^[A-Za-z0-9_-]{1,40}$/.test(requested) ? requested : "demo";
  const games = await listGames();

  let game: LoadedGame;
  try {
    game = await loadGame(httpGameSource(`games/${gameId}/`));
  } catch (err) {
    const view = new BoardView(root, await loadScene(DEFAULT_ART, false), "classic");
    view.setQuestion({ text: "This game would not open" });
    view.showLoadError(describeLoadError(err), games.length > 1 ? () => chooseGame(games.find((g) => g.id !== gameId)?.id ?? "demo") : undefined);
    console.warn("Game failed to load", err);
    return;
  }

  const recipe = game.recipe;
  const art = resolveArt(recipe.images, (p) => game.url(p));
  const scene = await loadScene(art, recipe.images?.board !== undefined);
  const view = new BoardView(root, scene, recipe.theme.variant);
  const sounds = new WebAudioSounds(recipe, (p) => game.url(p));
  view.onLeave = () => location.reload();
  view.onSound = () => {
    sounds.setMuted(!sounds.isMuted);
    view.setSoundLabel(!sounds.isMuted);
  };

  let escapePause: () => void = () => undefined;
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") escapePause();
  });

  const DISCLAIMER =
    "A game for entertainment. It can complement a physiotherapist's program, and your physiotherapist's prescription and judgment always come first. Camera pictures never leave your device.";

  // Onboarding, one line at a time: welcome, then the camera.
  view.showIntro(LINES.welcome1);
  window.setTimeout(showStart, 2600);

  function showStart(): void {
    view.hidePanel();
    const links = [
      { label: "or play with mouse or arrow keys", onClick: () => void begin("input") },
      { label: "My progress", onClick: () => void showProgress() },
      ...games.filter((g) => g.id !== gameId).map((g) => ({ label: `Play ${g.title} instead`, onClick: () => chooseGame(g.id) })),
    ];
    const cautious = recipe.conservativeChoices?.length ? ` Set up cautiously: ${recipe.conservativeChoices.join(" ")}` : "";
    view.showIntro(LINES.startCamera, {
      button: { label: "Start camera", onClick: () => void begin("camera") },
      links,
      foot: DISCLAIMER + cautious,
    });
  }

  async function showProgress(): Promise<void> {
    let history: Awaited<ReturnType<typeof store.list>> = [];
    try {
      history = await store.list(gameId);
    } catch {
      view.say("I couldn't open the saved progress on this device. You can still play.");
    }
    view.showProgress(history, showStart);
  }

  async function begin(mode: "camera" | "input"): Promise<void> {
    view.hidePanel();
    view.showIntro(mode === "camera" ? "Waking the camera" : LINES.welcome1, { orb: mode === "camera" ? "searching" : null });
    const unlocking = sounds.unlock();
    const input =
      mode === "input"
        ? new InputPoseSource(systemClock, {
            ignore: (e) => e.target instanceof Element && e.target.closest(".controls, .overlay, .note, .intro-actions") !== null,
          })
        : null;
    const centering =
      mode === "camera"
        ? new CenteredPoseSource(
            new MediaPipePoseSource({
              modelAssetPath: new URL("mediapipe/face_landmarker.task", location.href).href,
              wasmRoot: new URL("mediapipe/wasm", location.href).href,
            }),
            systemClock,
          )
        : null;
    const pose: PoseSource = input ?? (centering as PoseSource);
    await unlocking;

    const engine = new HeadMotionEngine({
      pose,
      clock: systemClock,
      // Only a genuinely sudden jerk pauses; brisk movement gets a gentle hint (motion-tuning.ts).
      config: { ...ENGINE_MOTION, dwellMs: recipe.dwellSeconds * 1000, prescription: prescriptionMax(recipe) },
    });
    let ended = false;
    const session = new GameSession(recipe, {
      engine,
      pose,
      view,
      sound: sounds,
      store,
      clock: systemClock,
      gameId,
      ...(centering ? { centering } : {}),
      ...(input ? { guide: (a: Parameters<InputPoseSource["guide"]>[0]) => input.guide(a) } : {}),
      onEnd: (reason) => {
        ended = true;
        if (reason === "quit" && session.reps === 0) location.reload();
      },
      onUseKeys: () => {
        // Switch in place, inside the player's click, so audio stays allowed.
        ended = true;
        engine.dispose();
        sounds.silence();
        view.hidePanel();
        void begin("input");
      },
    });

    view.onPause = () => (session.isPaused() ? session.resume() : session.pause());
    view.onLeave = () => (ended ? location.reload() : void session.quit());
    view.onAnswerClick = (id) => {
      if (!input) return;
      const t = engine.activeTargets().find((x) => x.id === id);
      if (t) input.aimAt(t.angles);
    };
    escapePause = () => {
      if (!ended) view.onPause();
    };

    await session.start();
    const loop = (now: number): void => {
      session.frame(now);
      if (!ended) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

main().catch((err: unknown) => {
  root.textContent = `The spirit board couldn't open. Reload the page to try again. (${err instanceof Error ? err.message : String(err)})`;
});
