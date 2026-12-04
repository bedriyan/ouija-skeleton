# Ouija Skeleton

A Halloween Ouija trivia game you answer by turning your head, generated from a physiotherapist's plain-language neck-exercise prescription.

Kiroween 2026 entry, Skeleton Crew category.

> The games are entertainment that can complement a physiotherapist's program. They are not a medical device, and they do not diagnose, treat, or assess any condition. The physiotherapist's prescription and judgment always come first.

## What it is

The player is a browser game. A planchette moves over a spirit board, a ghost asks a question, and each answer sits at a head angle: look left, right, up or down and hold. The webcam is used to read head angles. A mouse or the arrow keys work too.

The skeleton is the engine that makes new games. A physiotherapist writes a prescription ("gentle left and right turns, hold 3 seconds, 10 reps, no extension") and the patient's interests ("loves horror movies and cats"). The forge turns that into a complete game folder: questions, ghost voice lines, optional art, and a `recipe.json` that the player runs. Every target is placed inside the safe range the prescription allows.

## Try it in 30 seconds

1. Open [https://kiro-hackathon-black.vercel.app](https://kiro-hackathon-black.vercel.app).
2. Choose **Play with camera** (allow the camera when the browser asks) or **Mouse or arrow keys**.
3. Play the demo game. The warm-up shows each movement, then move toward an answer and hold while the ring fills. Escape pauses.

Mouse and keys: move the mouse or use the arrow keys (Q and E tilt) toward an answer, or click it. No sign-in, no key, no install.

To run it locally:

```sh
npm install
npm run player      # open the URL it prints
```

`?game=<name>` picks a game. The default is the built-in demo in `skeleton/player/public/games/demo/`. Any `apps/<name>/` folder with a `recipe.json` is served at `?game=<name>`. The recipe format is in [`skeleton/src/runtime/RECIPE.md`](skeleton/src/runtime/RECIPE.md).

## Make a new game

Games are made from the codebase, never from the live site. The live site only plays finished games: it has no create page, calls no API, needs no key, and never calls any model.

```sh
npm run forge -- "neck rotation 30 degrees each side and gentle nods 15 degrees, 10 reps each, adult who likes world geography" --out apps/geography --questions 4 --own-art board
```

Options: `--questions N`, `--own-art board,cover,...`, `--provider local|gemini`, `--env-file path` (gemini only), `--force`. Without `--out` the game goes to `skeleton/scratch/game` (gitignored).

In Kiro, run the **new-game** hook (`.kiro/hooks/new-game.json`, or `/new-game` in the IDE). It asks for the prescription, the patient's interests and a folder name, runs the forge, validates the recipe, and then plays the new game with simulated head movements in the ouija-lab MCP server. It reports targets out of reach, jerk pauses and edge warnings.

### Open-source models, run on my own machine

| Job | Command | Model |
| --- | --- | --- |
| Read the prescription, write questions, double-check each answer | `llm-gen` | Qwen3.5 9B |
| Ghost voice, one emotion per kind of line | `voice-gen` | Qwen3-TTS 1.7B (voice designed from a text description) |
| Check that a voice clip says the right words | `voice-gen --transcribe` | Whisper large-v3-turbo |
| A game's own image, only with `--own-art` | `flux-gen` | FLUX 3 Image Klein or Z-Image Turbo |

The commands run one job at a time, so the forge uses long timeouts (20 minutes for text and voice, 40 for an image) and prints progress. By default a game reuses the shared art in `skeleton/assets/`. `--provider gemini` runs the same pipeline on Gemini from the command line with a key from `.env`. It is optional and not deployed.

### What the forge checks and regenerates

Every output is checked. A rejected output is regenerated up to three times, then replaced with a safe default (a generic question, shared art, or no audio so the player speaks the line itself).

- **Questions:** exactly one correct answer, no duplicate options or questions, text within length limits. A second `llm-gen` pass solves the question without seeing the answer key and must pick exactly the key.
- **Audio:** not silent, not too short, not cut off at the end, and the transcript must match the intended text.
- **Images (own art only):** only broken output is caught (not a PNG, too small, blank). With local models nothing judges clarity or style.
- **Prescription:** an ambiguous field takes the more conservative reading and is recorded in the recipe's `conservativeChoices`. An angle below the game's 12 degree minimum is left out, never widened.

`forge-log.json` in each game folder lists every rejection and why. The same folder holds `recipe.json`, `audio/`, `images/` and `DISCLAIMER.md`.

## Safety

These rules are in `.kiro/steering/safety.md` and are enforced by the engine (`skeleton/src/pose/`), not by each game.

- **Calibrated comfortable range.** Each game uses a safe range per axis, in degrees, set from the prescription and a short warm-up.
- **No target beyond it.** Every target, answer zone and scoring threshold is clamped inside the range by the engine. Targets sit one edge-band width inside the warning band, so no hold is asked for at the extreme. Neutral is always reachable.
- **Pause on sudden jerks.** When angular velocity or jerk is too high, the game pauses and the planchette freezes. It resumes only after the head has been near neutral and moving smoothly for 1 second. A pause is never framed as the player's failure.
- **Soft edge warning.** Near the edge the planchette glows and the ghost asks the player to come back toward the middle. No sound, no flashing.
- **Missing or unreliable head data pauses the game.** It never guesses.
- **Pause and quit** are always reachable.
- **Camera frames never leave the device.** Head-pose estimation runs in the browser with MediaPipe. Sessions are saved only in the browser's IndexedDB on that device, and shown as a progress indicator, not a measurement.

This is not a medical device and not a substitute for a physiotherapist. It makes no claim that it reduces pain or improves any outcome.

## How Kiro was used

### Specs (`.kiro/specs/`)

| Spec | Covers |
| --- | --- |
| `head-motion` (11 requirements, 7 correctness properties) | Local head-pose estimation, smoothing, calibration, target placement and clamping, distance-aware mapping, dwell selection, jerk and velocity pause, soft edge warning, pause on missing data, a pure testable core, no medical claims. Code: `skeleton/src/pose/`. |
| `game-runtime` (18 requirements) | The player: recipe format and loading, calibration and board layout, question flow, safety behaviour, sound and speech fallback, session storage, look and feel, input without a camera, privacy, the demo game, property tests, Vercel deployment, head-motion fixes found in play, the layered village scene, the live angle readout, focus by light, waiting moments. |
| `game-forge` (10 requirements, 12 correctness properties) | Prescription parsing, question generation, ghost voice audio, theme visuals, retry and fallback, the recipe format, the optional Gemini gateway, the CLI and output layout, property tests of network-free logic, non-medical positioning. |

Each spec has `requirements.md` (EARS), `design.md` and `tasks.md`. `head-motion` also has `kiro-usage-notes.md` and `safety-review.md`.

### Steering (`.kiro/steering/`)

| File | Inclusion | What it enforces |
| --- | --- | --- |
| `product.md` | always | Who the two users are, never a medical device, the disclaimer, conservative reading of ambiguous prescriptions, no claims about pain, adherence or outcomes. |
| `safety.md` | always | Calibrated range, no target beyond it, pause on jerks, soft edge warning, no forced holds at the extreme, pause or quit always reachable. |
| `structure.md` | always | Repo layout. An app is only a generated game folder plus config, with no hand-written engine or angle math. |
| `tech.md` | always | TypeScript strict, Vite, Vitest, fast-check, degrees not pixels, sign conventions only in `skeleton/src/angles.ts`, camera frames stay on the device, keys only in server functions. |
| `ux-voice.md` | fileMatch (UI files: `**/*.tsx`, `**/*.css`, `**/*.html`, `apps/**/src/**`, `skeleton/player/**`, `skeleton/src/runtime/**`, `skeleton/src/ghost-voice/**`, `skeleton/src/forge/**`) | Calm voice, never scary, no sudden sounds or flashing, every line says what to do next, pauses are never the player's failure. |
| `new-game.md` | manual (`/new-game`) | The new-game workflow, for the IDE, which cannot run Manual hooks. |
| `demo-screenshots.md` | manual (`/demo-screenshots`) | Screenshots with a fake camera, saved to `docs/screenshots/`. |

### Property-based tests with fast-check

The numeric and generative code is tested with fast-check (`skeleton/src/pose/*.test.ts`, `skeleton/src/runtime/`, `skeleton/src/forge/`). Examples of what the properties state: clamped targets never exceed the range, smoothing never leaves the raw-input envelope, dwell never fires early, the jerk detector never misses a step above the threshold, a recipe survives a serialize and parse round trip.

They caught a real bug in the calibration fallback. fast-check shrank the failure to one reliable sample at (0, 0, 0) with prescription `{yaw: 1, pitch: 1, roll: 1}` and a degenerate stream, and the check failed with `expected -20 to be greater than or equal to -1`. The fallback range (yaw plus or minus 20) ignored the prescription cap, so a prescription of 1 degree could be given 20. The fallback is now capped by the prescription as well, and the more conservative value wins.

Two more failures were smaller. A generator produced `pitch: NaN` (`expected NaN to be greater than or equal to NaN`) and was fixed with `noNaN: true`. The first fix for the calibration bug left a test oracle that still expected exactly the old fallback (`expected -1 to be -20`), and the oracle was corrected. Notes: `.kiro/specs/head-motion/kiro-usage-notes.md`.

A separate file, `skeleton/src/pose/safety-review.property.test.ts`, holds 10 properties written from the safety review below. 8 of the 10 failed on `main` before the fixes.

### Hooks (`.kiro/hooks/`)

| Hook | Trigger | What it does |
| --- | --- | --- |
| `head-motion-tests-on-save` | file save, `skeleton/src/pose/**/*.ts` | Runs `npm run test --workspace skeleton -- src/pose`, which includes the fast-check properties. |
| `validate-recipe-on-save` | file save, `apps/**/recipe.json` | Runs `tools/hooks/validate-recipe.mjs`: valid JSON, safe range includes neutral, targets inside the range, every asset the recipe names exists. |
| `ghost-voice-check-on-save` | file save, UI text under `skeleton/src/ghost-voice/` and `apps/*` | An agent checks each ghost line against `ux-voice.md`: calm and never scary, says what to do next, no failure framing, no movement beyond a comfortable range. |
| `new-game` | manual | Asks for the prescription and interests, runs the forge, validates the recipe, simulates the game in ouija-lab. |
| `demo-screenshots` | manual | Starts each app, captures screenshots with a fake camera into `docs/screenshots/`, and never opens the images. |

File-save hooks fire on files the agent saves, not on a save typed by hand. Manual hooks cannot be run from the IDE, which is why `new-game` and `demo-screenshots` also exist as manual steering files. Details: [`docs/kiro-tooling.md`](docs/kiro-tooling.md).

### Custom agent: `safety-reviewer`

`.kiro/agents/safety-reviewer.json` is a read-only agent: it can read files and call ouija-lab, and file writes, shell and web access are denied. It checks a change for a target beyond the calibrated range, a skipped jerk pause, or a dropped edge warning. Its prompt is `.kiro/agents/prompts/safety-reviewer.md`.

Its first review of the head-motion module (`.kiro/specs/head-motion/safety-review.md`) returned **UNSAFE** with 12 findings, confirmed by simulation. The most serious:

- A target at the limit with a 6 degree zone could be selected with the head 6 degrees past the calibrated limit, because only the target's centre was clamped.
- Targets clamped to the limit sat inside the edge-warning band, so the game asked for a hold at the extreme.
- A pause after a data gap resumed on the first fresh sample, without the 1 second near-neutral wait.
- A manual pause could replace a safety pause, and resume would then skip the resume check.
- A NaN angle was neither paused on nor recovered from, and silently turned jerk detection off.
- A dwell could be credited across a manual pause, so a selection fired the moment play resumed.

Fixes for findings 1 to 5 and 8 landed, each preceded by a failing property. Finding 11 is partly fixed. Findings 6, 7, 9, 10 and 12 were still open when the report was last updated. Its Resolution section has the status of each.

### MCP server: `ouija-lab`

`tools/ouija-lab/`, configured in `.kiro/settings/mcp.json`. It lets Kiro play a game with simulated head movements before a person does, using the real engine from `skeleton/src/pose` (no copy). Tools: `simulate_game` (selections, pauses, edge warnings, per-target dwell), `check_targets` (which targets would be clamped), and `calibrate` (the safe range from a calibration walk). The `safety-reviewer` agent and the `new-game` hook both use it.

### Skill: `make-art`

`.kiro/skills/make-art/SKILL.md` covers image generation with `flux-gen`. It sets the art direction (no gore, no threatening figures, no text in board art, no logos or famous characters) and requires every image to keep its prompt, model, size and seed in a `prompt.txt` next to it, for example `skeleton/assets/board-top/prompt.txt`.

### Powers

Powers install per user, so a clone does not carry them. I tried `postman`, `neon`, `datadog`, `dynatrace`, `figma`, `stripe` and `strands`, and kept only `postman`, for testing a server function that holds API keys. The others were removed because the project has no database, payments, backend to observe or agent SDK use, and art comes from `make-art`, not Figma. The catalog had no Vercel, docs or testing power. See [`docs/kiro-tooling.md`](docs/kiro-tooling.md).

### Parallel sessions on git worktrees

Kiro CLI ran several sessions at once, each in its own git worktree on its own branch: `art`, `tooling`, `forge`, `runtime`, `head-avatar`, `scene`, `demo-voices`, `transition`, and this `readme` branch. Each session worked on one piece (art, tooling, forge, player, avatar, scene, voices, scene transition, this README). The branches were merged into `main` at the end by one more session. `.kiro/specs/game-runtime/MERGE-NOTES.md` is the hand-off note from the runtime session, listing the merge steps in order.

### Kiro on the web

Kiro on the web opened the [CI pull request](https://github.com/bedriyan/ouija-skeleton/pull/1).

## Credits

Models that run on the maker's machine to build games (none run on the live site):

| Use | Model | Licence |
| --- | --- | --- |
| Text | Qwen3.5 9B | Apache-2.0 |
| Voice | Qwen3-TTS 1.7B | Apache-2.0 |
| Voice (cloning, optional engine) | Chatterbox Turbo | MIT |
| Voice check | Whisper large-v3-turbo | MIT |
| Images | FLUX 3 Image Klein, Z-Image Turbo | See each model's own licence card |

- **MediaPipe** (`@mediapipe/tasks-vision` 1.3.0 and the Face Landmarker model), Google, Apache-2.0. Runs head-pose estimation in the browser.
- **thinking-orbs** 0.3.2 by Jakub Antalik (Libraries.dev), MIT. The small amber waiting orb, through its framework-free canvas engine.
- Full notices and licence texts: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Licences for the text and voice models are as stated by the generation tools. The FLUX and Z-Image licences are not recorded in this repository, so check each model's card before redistributing generated images.

MIT licensed (see `LICENSE`). Not a medical device, and not a replacement for a physiotherapist.
