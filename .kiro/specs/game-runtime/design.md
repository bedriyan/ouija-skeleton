# Design Document: Game Runtime

## Overview

The runtime loads a game folder, validates it, and plays it on the
head-motion engine. The code splits like the engine: a **pure core** that tests
run headlessly, and a **thin browser shell** that draws and plays sound.

Decisions:

- **One module defines the recipe** (`recipe.ts`). It is hand-written TypeScript,
  not JSON Schema plus a library, so there is no new dependency and the forge
  imports the same validator. `RECIPE.md` documents it for humans.
- **Options bind to a movement and a direction, not to coordinates.** The runtime
  derives target angles after calibration, so a recipe can never place a target
  beyond the range. The recipe says "turn, negative"; the runtime decides the degrees.
- **Targets sit at 80 percent of the calibrated edge**, never at the extreme, and
  the zone radius is 4 to 8 degrees but under half the target angle, so neutral is
  never inside a zone. Angles below 12 degrees are rejected by the schema, and a
  calibrated side below 12 degrees is not used.
- **The session is a state machine driven by `frame(now)`**, with time read from an
  injected clock. Tests drive it with `FakePoseSource`, `FakeClock` and
  `engine.tick(now)`, so there are no timers in the core.
- **Ports for everything with a side effect:** `GameView`, `SoundPort`,
  `SessionStore`, `GameSource`. The browser shell implements them.
- **Assets are checked before play.** The loader probes every referenced path, so
  a game never runs with a missing file.
- **The engine is used unchanged.** The runtime reads head-motion's public API
  (`HeadMotionEngine`, `PoseSource`, `placeTarget`, `clampToSafeRange`, events).
  The planchette is drawn from `pose.latest()` clamped to the Safe_Range, and
  freezes on pause.

## Architecture

```mermaid
flowchart LR
  subgraph Folder["Game folder"]
    R[recipe.json]
    A[images / audio]
  end
  Folder --> GS[GameSource<br/>http or memory]
  GS --> LG[loadGame<br/>validate + asset check]
  LG --> GSN[GameSession<br/>state machine]
  PS[PoseSource<br/>camera or Input_Source] --> ENG[HeadMotionEngine]
  ENG -- events --> GSN
  GSN -- layout --> LAY[layout.ts<br/>targets in degrees]
  GSN --> VIEW[GameView<br/>BoardView DOM]
  GSN --> SND[SoundPort<br/>Web Audio + speech]
  GSN --> REC[SessionRecorder]
  REC --> STORE[SessionStore<br/>IndexedDB]
  STORE --> CHART[chart.ts]
```

## File plan

```
skeleton/src/runtime/
├── recipe.ts            # types + validateRecipe/parse/serialize + asset refs (the contract)
├── RECIPE.md            # the format, for the forge team
├── game-folder.ts       # GameSource, loadGame, GameLoadError, http + memory sources
├── layout.ts            # angles -> board points, option targets, zones, whisper level
├── ghost-lines.ts       # built-in ghost lines, calibration prompts, pause lines
├── input-pose-source.ts # mouse / keys PoseSource with a speed limit
├── session-record.ts    # SessionRecord, SessionRecorder, SessionStore, memory store
├── session-store-idb.ts # IndexedDB SessionStore
├── chart.ts             # progress chart model + SVG
├── game-session.ts      # GameSession state machine, GameView and SoundPort ports
├── sounds.ts            # WebAudio SoundPort + synthesized fallback + speech
└── recipe-generators.ts # fast-check generators (tests only)
skeleton/player/         # browser shell (Vite root)
├── index.html  styles.css  main.ts  view.ts
├── vite.config.ts       # serves/copies apps/* games, wasm, games index
└── public/{games/demo, mediapipe/face_landmarker.task}
skeleton/scripts/make-demo-audio.mjs   # writes the demo's placeholder sounds
vercel.json
```

## Components

### recipe.ts

`validateRecipe(unknown): RecipeResult` returns a normalized `Recipe` (known fields
only, canonical key order) or a list of `{path, message}`. `parseRecipe(text)`,
`serializeRecipe(recipe)`, `collectAssetRefs(recipe)`, `missingAssets(recipe, available)`.

Shape (see RECIPE.md for the full table):

```jsonc
{
  "schemaVersion": 1, "title": "...", "language": "en",
  "theme": { "variant": "classic" },          // classic | kids | midnight
  "dwellSeconds": 1.5,
  "movements": [{ "id": "turn", "axis": "yaw", "angleDeg": 25, "reps": 6 }],
  "intro": { "text": "...", "audio": "audio/intro.mp3" },
  "images": { "board": "images/board.jpg", ... },
  "sounds": { "whisper": "audio/whisper.wav", ... },
  "questions": [{
    "id": "q1", "prompt": { "text": "...", "audio": "audio/q1.mp3" },
    "hint": { "text": "..." }, "onCorrect": { "text": "..." }, "onWrong": { "text": "..." },
    "options": [{ "id": "a", "text": "Black cat", "movement": "turn", "direction": "negative" }],
    "answer": "a"
  }]
}
```

Reps: each answer selected counts as one rep. `reps` on a Movement is the prescribed
number, shown in the summary next to what was done; it does not change the length of the game.
Dwell time is one value per game, because the engine has one dwell setting.

### game-folder.ts

```ts
interface GameSource { readText(path): Promise<string>; exists(path): Promise<boolean>; url(path): string }
async function loadGame(source): Promise<LoadedGame>   // { recipe, url(path) }
class GameLoadError extends Error { kind: "no-recipe"|"invalid-recipe"|"missing-assets"; issues; missing }
function describeLoadError(err): string                 // ghost voice + next step
```

`httpGameSource(baseUrl)` probes with HEAD and treats an HTML response as "missing"
(a dev server's fallback page). `memoryGameSource(files)` is for tests.

### layout.ts

- `anglesToBoard(angles, range)`: yaw to x, pitch to y, roll along the diagonal, each
  normalized by the range edge on its own side, so 1 means "at the edge".
- `optionAngles(movement, direction, range)`: `min(angleDeg, 0.8 * edge)` with the sign
  of the direction, or `null` when the edge is under 12 degrees.
- `targetsForQuestion(question, recipe, range)`: specs and `placeTarget`-clamped targets.
- `zoneRadiusFor(deg) = clamp(0.3 * deg, 4, 8)`.
- `prescriptionMax(recipe)`: largest angle per axis, 0 for unused axes.
- `whisperLevel(deg, zone)`: smoothstep from silent at 22 degrees to full inside the zone.

### game-session.ts

Phases: `calibrating` → `calibration-retry` | `calibration-done` → `asking` →
`reacting` → `resting` → (`asking` | `finished`).

```ts
interface GameView { setQuestion; setStepProgress; setAnswers; markAnswer; clearMarks;
  setPlanchette; setDwell; say; setReps; showPause(reason, canResume); hidePause();
  showRetryCalibration(); showSummary(summary) }
interface SoundPort { unlock(); slot(name); whisper(level); speak(line); stopSpeech(); silence(); setMuted(b) }
class GameSession { constructor(recipe, ports, opts); start(); frame(now); pause(); resume(); quit() }
```

Responsibilities: start the engine, run calibration steps (4.5 s each, timed by the
clock), check the calibrated sides, set the question's targets, react to engine
events, hold the reaction for 2.4 s, wait for 700 ms near neutral, then continue.
Planchette position and the recorder's max angles come from `pose.latest()` clamped
to the Safe_Range, and neither updates while paused.

Dwell ring: `dwell-progress` events carry a fill; if no event arrived for 160 ms the
ring shows 0 (the engine emits nothing when the head leaves the zone).

### session-record.ts and session-store-idb.ts

```ts
interface SessionRecord { gameId; title; date /* ISO */; reps; maxAngles: {yaw:{negative,positive}, pitch:{...}, roll:{...}};
  prescribedReps; answers: {questionId; optionId; correct}[] }
class SessionRecorder { sample(angles, range); rep(); answer(...); toRecord(date) }
interface SessionStore { save(r); list(gameId?) }
```

`maxAngles` holds magnitudes in degrees, rounded to 0.1. IndexedDB database
`ouija-sessions`, object store `sessions` with an auto-increment key. A failed save
returns the error to the session, which shows a note and keeps the summary.

### chart.ts

`chartModel(records)` picks the last 12 records and returns bars (reps) and points
(largest angle). `renderChartSvg(model)` returns an SVG string with escaped text.
The UI wraps it with the label "Progress indicator, not a clinical measurement".

### sounds.ts

`WebAudioSounds` loads each slot's file (or builds a synthesized buffer) into an
`AudioBuffer`. Whisper is a looped source through a gain node, set with
`setTargetAtTime` (about 0.3 s time constant) and a 0.3 maximum. One-shots use a short
attack and release. Lines play from their file with `Audio`, or through
`speechSynthesis` (rate 0.9, pitch 1.15, recipe language). Nothing starts before
`unlock()`, which the start button calls.

### input-pose-source.ts

Mouse position maps to angles (screen edge = 40 degrees yaw, 30 pitch). Arrow keys move
the target at 40 degrees per second, Q and E tilt. The virtual head follows its target
at no more than 45 degrees per second (`stepToward`), well under the engine's 120
degrees per second ceiling.

### Player shell

`view.ts` builds the DOM (`BoardView`), `styles.css` holds the look. `main.ts` shows the
start panel (cover art, disclaimer, game choice, camera or mouse, "My progress"), creates
the engine and `GameSession`, and runs `requestAnimationFrame`. `?game=<id>` selects a game
(default `demo`). `vite.config.ts` serves `apps/<name>/` at `/games/<name>/`, writes
`/games/index.json`, serves the wasm at `/mediapipe/wasm/`, and copies all of it into
`dist/`.

## Correctness properties

1. **Recipe round trip**: for every valid recipe `r`, `parse(serialize(r))` equals `r`
   and `serialize(parse(serialize(r))) === serialize(r)`.
2. **No missing asset**: `loadGame` succeeds iff `collectAssetRefs(recipe)` is a subset of
   the files; on failure `missing` equals the set difference.
3. **Targets inside range**: for every range and movement, a placed target is inside the
   range, at most `0.8 * edge`, and the zone never contains neutral.
4. **Max angle**: the recorded max per direction equals the largest clamped magnitude and is
   at most the range edge.
5. **Input speed**: one `stepToward` never moves more than the step; `InputPoseSource.step`
   moves at most `45 * dt` degrees per axis.
6. **Unsafe paths rejected**: any path with `..`, a leading `/`, a backslash or a scheme fails
   validation.
7. **Session integration (example based)**: with a scripted pose source the session calibrates,
   asks, selects after the dwell, rests, finishes, and saves one record; a jerk pauses and no
   answer is selected while paused.

## Error handling

| Situation | Behaviour |
|---|---|
| `recipe.json` missing or invalid | Load error panel with the problems and "pick a game again" |
| Referenced file missing | Load error panel listing each path |
| Camera denied | Engine pauses with `no-camera`; ghost says to allow the camera or use mouse or keys |
| Face lost | Engine pauses; ghost asks to sit facing the screen; resumes by itself |
| Calibrated side under 12 degrees | Ghost explains; "Try the warm-up again" |
| IndexedDB unavailable | Note "progress could not be saved"; summary still shown |
| Speech synthesis unavailable | Text only |

## Testing

Vitest with fast-check, no network, no browser: recipe (unit and properties), game-folder
(properties with a memory source), layout (properties), session-record, chart, input source,
sounds' pure helpers, and the session integration test. A test reads the demo folder from
disk and checks it validates and has all files.
