# Design Document: Game Runtime

## Overview

The runtime loads a game folder, validates it, and plays it on the head-motion
engine. Like the engine, the code is split into a **pure core**
(`skeleton/src/runtime/`) that tests run headlessly, and a **thin browser shell**
(`skeleton/player/`) that draws, plays sound and stores sessions.

Revision 2 followed play-testing of the first look: a live angle readout,
rest-pose centring, a warm-up that guides the mouse and keys by itself, and two
engine fixes. Revision 3 replaces the séance look with a calm, clean web app around
the scene branch's isometric village diorama: a rounded bottom sheet, one amber
accent, focus by light, dusk and night lighting, and a thinking orb for waiting
moments.

Decisions:

- **One module defines the recipe** (`recipe.ts`), hand-written with no schema
  library. The forge vendors the same file verbatim (`recipe-format.ts`, from
  commit `56dd943`; unchanged since) and re-exports it after the merge.
  `RECIPE.md` documents it.
- **Options bind to a movement and a direction, not to coordinates.** The runtime
  derives target angles after calibration, so a recipe cannot place a target beyond
  the range.
- **The engine's placement is the truth.** `targetsForQuestion` places targets with
  the same `placeTarget` and margin the engine uses (twice the edge band), and the
  session draws, whispers and reports from `engine.activeTargets()`. A property
  test checks that the two agree.
- **The session is a state machine driven by `frame(now)`**, with time from the
  engine's injected clock. Tests drive it with `FakePoseSource`, `FakeClock`,
  `engine.tick(now)` and no timers.
- **Ports for every side effect:** `GameView`, `SoundPort`, `SessionStore`,
  `GameSource`. The browser shell implements them.
- **Pixels only in the view.** The core speaks degrees and board units (0 = centre,
  1 = an answer spot). The view maps board units to the Scene's answer spots, in
  percent of the scene.
- **The diorama moves as one rigid object.** The village pieces are cut from the
  master but not painted out of the base, so moving them apart would show doubled
  edges. Parallax tilts and shifts the whole diorama a little, and the backdrop glow
  moves the other way.
- **Focus is progress, not nearness.** At the middle every answer is about equally
  near, so lighting the nearest one would always light something. The light follows
  how far the head has come toward an answer.
- **No UI framework.** `thinking-orbs` is used through its framework-free
  `thinking-orbs/engine` entry. `border-beam` exists only as a React component, so
  it is not used; the dwell line around the held answer is the player's own CSS.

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
  CAM[MediaPipe camera] --> CEN[CenteredPoseSource<br/>rest-pose offset]
  INP[InputPoseSource<br/>mouse / keys] --> ENG
  CEN --> ENG[HeadMotionEngine]
  ENG -- events --> GSN
  GSN -- placement --> LAY[layout.ts<br/>targets in degrees]
  GSN --> HUD[hud.ts<br/>readout model]
  GSN --> VIEW[GameView = BoardView<br/>layer stack]
  SC[scene.json or fallback] --> VIEW
  GSN --> SND[SoundPort<br/>Web Audio + speech]
  GSN --> REC[SessionRecorder]
  REC --> STORE[SessionStore<br/>IndexedDB]
  STORE --> CHART[chart.ts]
```

## File plan

```
skeleton/src/runtime/
├── recipe.ts             # the contract: types, validateRecipe, parse/serialize, asset refs
├── RECIPE.md             # the format, for the forge team
├── game-folder.ts        # GameSource, loadGame, GameLoadError, http + memory sources
├── layout.ts             # targets (engine-identical placement), board units, anchors, whisper level
├── scene.ts              # Scene model, scene.json parser (lighting variants), planchette placement, fallback, parallax
├── hud.ts                # readout model: current, target, best, reps per axis
├── centering.ts          # rest-pose measurement and CenteredPoseSource
├── ghost-lines.ts        # the ghost's lines, prompts, pause lines, angle formatting
├── input-pose-source.ts  # mouse/keys PoseSource with a speed limit and a guided mode
├── game-session.ts       # GameSession state machine; GameView and SoundPort ports
├── session-record.ts     # SessionRecord, SessionRecorder, SessionStore, memory store
├── session-store-idb.ts  # IndexedDB store
├── chart.ts              # progress chart model and SVG
├── sounds.ts             # Web Audio SoundPort, speech fallback, mute
├── synth.ts              # soft synthesized fallback sounds and WAV encoding
└── recipe-generators.ts  # fast-check generators (tests only)
skeleton/player/          # browser shell (Vite root)
├── index.html  styles.css  main.ts  view.ts  defaults.ts
├── vite.config.ts        # serves/copies apps/* games, games index, wasm, scene set
└── public/{art, games/demo, mediapipe/face_landmarker.task}
skeleton/scripts/make-demo-audio.mjs
vercel.json
.kiro/specs/game-runtime/head-motion-fixes.patch
```

## Components

### recipe.ts

`validateRecipe(unknown)` returns a normalized `Recipe` (known fields only, canonical
key order) or a list of `{ path, message }`. Also `parseRecipe`, `serializeRecipe`,
`collectAssetRefs`, `missingAssets` and `isSafeRelativePath`. The full field
reference is in `RECIPE.md`.

### game-folder.ts

```ts
interface GameSource { readText(path): Promise<string>; exists(path): Promise<boolean>; url(path): string }
async function loadGame(source): Promise<LoadedGame>   // { recipe, url(path) }
class GameLoadError extends Error { kind: "no-recipe" | "invalid-recipe" | "missing-assets"; issues; missing }
function describeLoadError(err): string                 // the ghost's voice, ends with a next step
```

`httpGameSource` probes with HEAD (falling back to GET on 405/501) and treats an
HTML response as missing, because a dev server answers unknown paths with its page.

### layout.ts

- `optionAngles(movement, direction, range)`: `min(angleDeg, 0.8 * edge)` with the
  sign of the direction, or `null` when the edge is under 12 degrees.
- `targetsForQuestion(q, recipe, range, margin)`: places each option's angle with
  `placeTarget(…, margin)`. A placed angle under 8 degrees is unusable. The zone
  radius is `min(clamp(0.3·deg, 4, 8), 0.45·deg)`, so neutral is never in a zone.
  The specs are already placed, so the engine's placement leaves them unchanged.
- `rangeFitsRecipe(recipe, range, margin)`: every option of every question is usable.
- `anglesToBoard(angles, range, anchors)`: board units per axis, where each side's
  anchor is that side's target angle (or 0.8 of the edge when no target is there).
  The planchette therefore sits on an answer spot exactly when the head is on target.
  Clamped to ±1.3.
- `prescriptionMax`, `usedSides`, `distanceToNearest`, `whisperLevel`.

### centering.ts

`restPose(samples)` averages samples whose spread is at most 6 degrees per axis and
whose mean is at most 12 degrees off zero, and returns null otherwise.
`CenteredPoseSource` wraps the camera source. It subtracts an offset that moves
toward the measured rest pose at no more than 10 degrees per second, so the
correction can never trip the jerk detector. Timestamps and reliability pass through
unchanged.

### game-session.ts

Phases:

```
centring → calibrating → (calibration-retry | resting) → asking → reacting → resting → … → finished
```

- **centring**: camera play collects raw samples and adopts the rest pose after 1.2 s
  of stillness, or carries on uncentred after 9 s, with a reminder at 4.5 s. Mouse
  and keys skip straight on after 1.2 s.
- **calibrating**: one step per used side. A step ends after 8 s, or after at least
  1.5 s once the prescribed angle (minus 1 degree) has been held for 0.6 s. With
  mouse and keys, `guide(angles)` makes the virtual head demonstrate each step and
  ignores input until calibration ends.
- After calibration, `rangeFitsRecipe` decides between `calibration-retry` and play.
- **asking**: sets targets, draws answers, reads the prompt, updates the dwell
  progress (a fill older than 160 ms reads as 0), and sets the focus and the whisper
  from `focusOf` (layout.ts): progress toward a target is
  `1 − (d − zone) / (reach − zone)` with `d` the Chebyshev distance to the target and
  `reach` its distance from neutral; nothing is lit at or below one third.
- **reacting**: counts a rep for the answer's movement, marks right or wrong, plays
  the slot, speaks the reaction, and holds for 2.6 s.
- **resting**: waits until the head has been near neutral (under 6 degrees per axis)
  for 0.7 s.
- **Pause**: phase deadlines slide while paused, and the planchette, parallax and
  readout freeze. Engine events drive pause and resume.
- **Recording**: from the first question on, every frame folds the clamped angle into
  `SessionRecorder`.

`GameView` gains `setParallax(head)`, `setHud(model)`, `setFocus(id, level)`,
`setWaiting("camera" | "warmup" | "next" | null)` and `setAct("warmup" | "questions" |
"finished")`. `SessionSummary` carries the final `HudModel`. With mouse or keys the
session also glides the virtual head back to the middle after each answer.

### hud.ts

`hudModel(input)` gives one row per used axis: `current` (signed degrees, clamped),
`currentText` ("15° left"), `targets` per side from the active targets, `best` per
side, `edge` per side from the Safe_Range, `prescribedAngle`, and `reps` against
`prescribedReps`. The view draws each row as a big current angle, a gauge and three
facts (target, best tonight, reps).

### scene.ts

`parseScene(json, url)` accepts the format written by `cut_scene.py`:
`{ aspect, lighting?: { default, variants }, base: { file, variants? }, pieces: [{ id,
role, z, file, litFile?, x, y, w, h, variants?: { <name>: { file, litFile? } } }] }`,
with boxes in percent of the master image. File names must be plain image names in
the scene folder. All four answer spots are required, a board floor and planchette
are optional, and every declared lighting must have a base image.

- `lightingFor(scene, act)`: dusk (the default) for the warm-up and the end, night
  (the second variant) for the questions.
- `planchettePosition(scene, point)`: on the board floor, an isometric rhombus
  inscribed in the `board` box. Each axis moves from the board centre toward its
  landmark, board unit 1 sits at 72 percent of the rhombus, and the result is capped
  at 94 percent, so the planchette never leaves the floor.
- `sceneParallax(head)`: diorama shift ≤ 0.6 % / 0.36 %, tilt ≤ 2.5° / 1.5°, backdrop
  shift ≤ 1.2 % the other way.
- `fallbackScene({ board })`: the board image as a square plane, laid down with
  `rotateX(58deg) rotateZ(45deg)` so its corners face left, right, top and bottom, with
  drawn plaques at those corners (`flatBoardPosition` maps board units into it).

The player loads `scene/scene.json`. Dev serves it from
`skeleton/assets/village-layers/` when that folder has a `scene.json`, otherwise from
the preview snapshot in `skeleton/player/public/scene/` (a WebP copy of a cut made
with the scene branch's script). The build copies the real set over the snapshot.
A game that sets its own `board` image uses the fallback.

### Waiting orb (player/orb.ts)

`ThinkingOrbCanvas` draws `MODE_FRAMES[mode](64, t, opts)` with
`paintFrame(ctx, frame, dark = true, tint = amber)` from `thinking-orbs/engine`, on a
requestAnimationFrame loop. It uses one still frame under reduced motion. States:
camera → `searching`, warm-up → `listening`, next question → `breathing`.

### session-record.ts, session-store-idb.ts, chart.ts

`SessionRecord` holds `date`, `reps`, `prescribedReps`, `maxAngles` (magnitudes per
direction, 0.1-degree resolution, from clamped angles), `answers` (with the
movement used) and `movements` (prescription plus reps done). IndexedDB database
`ouija-sessions`, object store `sessions`. The chart shows the last 12 sessions:
bars for reps and a line for the largest angle, labelled "Progress indicator, not a
clinical measurement".

### sounds.ts and synth.ts

Slots load from the recipe's files and fall back to synthesized buffers (peak 0.4 or
lower, with faded edges). The whisper is a looped source whose gain follows
`setTargetAtTime` with a 0.35 s time constant, up to 0.6. One-shots fade in over
40 ms. A line plays its file, falls back to `speechSynthesis` if the file will not
play, and shows text only if speech is unavailable. Nothing starts before `unlock()`,
which runs on the start-button click.

### Player shell

`main.ts` loads the game (`?game=<id>`, default `demo`) and the scene. It shows the
start card (title, intro, a large amber "Start with camera" button, "Mouse or arrow
keys", "My progress", other games, disclaimer, conservative choices). Then it wires
the engine (camera through `CenteredPoseSource`, or `InputPoseSource` mapped to the
scene and ignoring the sheet, buttons and readout), sounds, the IndexedDB store and
the view into a `GameSession` run by `requestAnimationFrame`. Escape toggles the
pause. A denied camera offers mouse and keys in place.

The view (`view.ts`, `styles.css`) lays the page out as a grid: a slim top bar with
pill controls, the diorama centred at its aspect ratio, the readout card beside it on
wide screens (below it otherwise), the rounded bottom sheet, and the permanent note.
The sheet holds the kicker, the question, one card per answer (ordered left, top,
bottom, right, each with its direction cue), the waiting orb and the ghost's line.
Each landmark that holds an answer gets a small label pill. The focused answer's
card, pill and lit layer take `--lit`; the scene dims with `--focus`; the held card
draws a conic-gradient line from `--dwell`. Lighting crossfades between one image
per lighting.

## Engine fixes (head-motion-fixes.patch)

Both defects came from playing the first look and are confirmed by tests that fail
on the unpatched module (`engine-guards.test.ts`):

1. **Mirrored yaw and roll.** In the unmirrored camera image, landmark 33 is the
   player's right eye, on the image's left. The adapter computed yaw and roll in
   image space and used them with the wrong sign. The fix negates both, and the
   adapter's fixture test now names the landmarks correctly.
2. **Constant slow-down pause.** The engine ticks at 30 Hz, independent of camera
   frames, so the same sample often arrives twice. The one-euro filter saw `dt = 0`
   and reset to the raw value, which made the smoothed angle jump. With a few degrees
   of landmark noise, that read as a speed of hundreds of degrees per second. The
   fix: a repeated or older sample returns the previous output.

## Correctness properties

1. **Recipe round trip**: for every valid recipe `r`, `parse(serialize(r))` equals
   `r`, and serializing again gives the same text.
2. **No missing asset**: `loadGame` succeeds iff `collectAssetRefs(recipe)` is a subset
   of the files; on failure, `missing` is exactly the difference.
3. **Targets inside range**: every placed target is inside the range, at most 0.8 of
   the edge and the prescribed angle, at least 8 degrees, equal to the engine's
   placement, with a zone that excludes neutral and stays within the range.
4. **Planchette on target**: at each placed target, `anglesToBoard` with that
   question's anchors gives exactly an answer spot, and `planchettePosition` heads
   for that spot's landmark and never leaves the board floor.
10. **Focus**: nothing is lit at the middle, a target is lit fully, and progress
    never falls as the head moves toward a target.
11. **Scene**: the village set parses with both lightings; unsafe file names and
    missing spots are rejected; parallax stays within its limits.
5. **Max angle**: the recorded max per direction equals the largest clamped magnitude,
   and never exceeds the range edge.
6. **Input speed**: the virtual head never moves faster than 45 degrees per second,
   under the engine's 120 degrees per second ceiling.
7. **Unsafe paths rejected**: any path with `..`, a leading `/`, a backslash or a
   scheme fails validation.
8. **Engine guards**: gentle movement with up to 3.5 degrees of noise never pauses, a
   snap does, and a turn to the player's right is positive yaw.
9. **Session (example based)**: mouse and keys complete the warm-up without input and
   finish all questions; a camera rest pose off by 8 degrees is centred; a jerk
   pauses, selects nothing while paused, and resumes on the same question; a too-small
   range offers the warm-up again; a manual pause holds until Resume.

## Error handling

| Situation | Behaviour |
|---|---|
| `recipe.json` missing or invalid | Load-error panel with the problems and "Choose another game" or "Reload" |
| Referenced file missing | Load-error panel listing the paths |
| Camera denied | Engine pauses with `no-camera`; the panel offers "Mouse or arrow keys" |
| Face lost | Engine pauses; "The board has lost sight of you…"; resumes by itself |
| No steady rest pose | Reminder at 4.5 s; continues uncentred at 9 s |
| Range too small for the recipe | "The board needs a little more room…"; "Warm up again" |
| `scene.json` absent or invalid | Fallback scene (a warning in the console if invalid) |
| IndexedDB unavailable | Summary still shown, with a note that progress could not be saved |
| Speech synthesis unavailable | Text only |

## Testing

Vitest with fast-check, with no network and no browser:

- recipe: unit tests and properties
- game-folder: properties with a memory source
- layout: properties
- session-record, chart
- input source
- synth
- engine guards
- session integration

The demo folder is read from disk in the session test. Browser checks (not part of
the suite) drive Chrome with Playwright through mouse play at three viewport sizes
(focus, dwell, orb, lighting, layout), a fake camera with no face, a denied camera,
parallax and reduced motion.
