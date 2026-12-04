# Implementation Plan: Game Forge

## Overview

Implementation is TypeScript (strict mode), matching the design. The work is
ordered so the pure, network-free core under `skeleton/src/forge/core/` is built
and property-tested first. The I/O shell (Gemini client, gateway, env loader,
orchestrator, output writer, CLI) comes next and calls into the core for every
decision. The final tasks cover the README and disclaimer, a sample game
generation into a gitignored scratch folder, and a commit on branch `forge`.

Rules that apply to every task:

- Angle types and clamping come from `skeleton/src/angles.ts`. Do not redefine them.
- `GEMINI_API_KEY` is read in exactly one file, `skeleton/server/api/gemini.ts`.
- Never print, log, or copy any env value. Env files are never committed.
- Property tests use fast-check under Vitest, run with `vitest --run`, and need no network.

## Tasks

- [ ] 1. Set up forge module structure
  - [ ] 1.1 Create the forge directory skeleton and shared constants
    - Create `skeleton/src/forge/core/`, `skeleton/src/forge/gemini/`, `skeleton/server/api/`
    - Add `skeleton/src/forge/core/defaults.ts` with conservative defaults (amplitude 15°, reps 5, dwell 3s, max attempts 3, transcript threshold 0.85)
    - Add `skeleton/src/forge/core/types.ts` with `Movement`, `ParsedPrescription`, `AmbiguityNote`, and re-exports of `Axis` and `SafeRange` from `skeleton/src/angles.ts`
    - Confirm `fast-check` and `vitest` are available in `skeleton/package.json`; add `fast-check` if missing
    - _Requirements: 1.2, 1.3, 5.1, 9.1_

  - [ ] 1.2 Create shared fast-check generators for forge tests
    - Add `skeleton/src/forge/core/generators.ts` with arbitraries for `Movement` (amplitude 1–180, reps 1–50, dwell 1–30), `ParsedPrescription`, question candidates, and PCM buffers
    - _Requirements: 9.1_

- [ ] 2. Implement the pure core
  - [ ] 2.1 Implement prescription validation and ambiguity resolution
    - Create `skeleton/src/forge/core/prescription.ts` with `validateGeminiExtraction`, `resolveAmbiguity`, `hasParseableMovement`
    - `resolveAmbiguity` picks the smaller amplitude or rep count, picks the first-named axis, and always returns an `AmbiguityNote`
    - Malformed extraction returns `{ error }` and never throws
    - _Requirements: 1.1, 1.3, 1.4_

  - [ ] 2.2 Implement Safe_Range derivation and clamping
    - Create `skeleton/src/forge/core/safe-range.ts` with `deriveSafeRange` (symmetric `[-amp, +amp]` per axis) and `clampTargetAmplitude`
    - `clampTargetAmplitude` delegates to `clampToSafeRange` from `skeleton/src/angles.ts` and is the single forge call site for clamping
    - _Requirements: 1.2, 8.4_

  - [ ]* 2.3 Write property test for Safe_Range
    - **Property 1: Safe_Range always contains neutral and bounds clamped targets**
    - **Validates: Requirements 1.2, 8.4**

  - [ ]* 2.4 Write property test for conservative ambiguity resolution
    - **Property 2: Ambiguous prescription fields resolve conservatively and are logged**
    - **Validates: Requirements 1.3**

  - [ ]* 2.5 Write unit tests for prescription validation
    - Cover malformed extraction shapes, missing fields, and `hasParseableMovement` false for empty movements
    - _Requirements: 1.1, 1.4_

  - [ ] 2.6 Implement question validation and recording
    - Create `skeleton/src/forge/core/question.ts` with `validateQuestionCandidate`, `toRecipeQuestion`, `coversEveryMovementSet`
    - Enforce 2–4 options, unique option text, exactly one correct answer; return the specific rejection reason
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [ ]* 2.7 Write property test for movement coverage
    - **Property 3: Every movement set is covered by at least one question**
    - **Validates: Requirements 2.1**

  - [ ]* 2.8 Write property test for the answer validator
    - **Property 4: Question validator accept/reject correctness**
    - **Validates: Requirements 2.2, 2.3**

  - [ ]* 2.9 Write property test for faithful question recording
    - **Property 5: Valid question candidates are recorded faithfully**
    - **Validates: Requirements 2.4**

  - [ ] 2.10 Implement audio validation helpers
    - Create `skeleton/src/forge/core/audio.ts` with `textSimilarity` (normalized Levenshtein over lower-cased, whitespace-collapsed text), `passesTranscriptCheck`, `pcmToWav` (44-byte RIFF header, 24kHz 16-bit mono), and `analyzePcm` (RMS silence check and tail-window drop check)
    - _Requirements: 3.2_

  - [ ]* 2.11 Write property test for transcript similarity
    - **Property 6: Transcript similarity check accepts matching text and rejects divergent text**
    - **Validates: Requirements 3.2**

  - [ ]* 2.12 Write property test for PCM analysis
    - **Property 7: PCM analysis detects silence and tail truncation**
    - **Validates: Requirements 3.2**

  - [ ]* 2.13 Write unit test for `pcmToWav`
    - Check the RIFF/WAVE header bytes, sample rate, and data length for a representative buffer
    - _Requirements: 3.1_

  - [ ] 2.14 Implement the retry/fallback state machine
    - Create `skeleton/src/forge/core/retry.ts` with `nextRetryState` and `isExhausted`, shared by questions, images, and audio
    - Attempts never exceed the max, and the machine always ends in `accepted` or `fell-back`
    - _Requirements: 3.3, 4.3, 5.1, 5.2, 5.4_

  - [ ]* 2.15 Write property test for retry/fallback transitions
    - **Property 8: Retry/fallback state machine bounds attempts and always resolves**
    - **Validates: Requirements 3.3, 4.3, 5.1, 5.2**

  - [ ] 2.16 Implement the Forge_Log builder
    - Create `skeleton/src/forge/core/forge-log.ts` with `ForgeLogEntry` and `buildForgeLog` (one entry per rejection, `fell-back` only on exhaustion, ambiguity notes tagged `prescription`)
    - The entry type has no field that can hold a secret
    - _Requirements: 1.3, 3.3, 4.3, 5.3_

  - [ ]* 2.17 Write property test for the Forge_Log
    - **Property 9: Forge_Log faithfully records every rejection event**
    - **Validates: Requirements 5.3**

- [ ] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Implement the Recipe format
  - [ ] 4.1 Re-check `../kiro-hackathon-runtime` for an existing recipe format
    - From the repo root, check whether `../kiro-hackathon-runtime` exists and, if so, search it for a recipe type, schema, or `recipe.json` consumer (read-only; never modify or copy env files from it)
    - If found, reconcile field names and shapes with the design's `Recipe` and record the differences in `skeleton/src/forge/RECIPE-ALIGNMENT.md`
    - If not found, record that outcome and the date in the same file, and keep the design's format as authoritative
    - _Requirements: 6.1_

  - [ ] 4.2 Implement the Recipe module
    - Create `skeleton/src/forge/recipe-format.ts` as the single module defining `Recipe`, `RecipeQuestion`, `RECIPE_FORMAT_VERSION`, `validateRecipe`, `serializeRecipe` (stable key order), `parseRecipe`
    - `audio.*` fields are `string | null`; `SafeRange` and `Axis` are imported from `skeleton/src/angles.ts`
    - Apply any reconciliation from task 4.1
    - _Requirements: 6.1, 6.2, 8.4_

  - [ ]* 4.3 Write property test for schema rejection
    - **Property 10: Recipe schema validator rejects malformed recipes**
    - **Validates: Requirements 6.2**

  - [ ]* 4.4 Write property test for the serialization round trip
    - **Property 11: Recipe serialization round trip**
    - **Validates: Requirements 6.3**

- [ ] 5. Implement fallback content and image prompts
  - [ ] 5.1 Implement fallback content
    - Create `skeleton/src/forge/core/fallback-content.ts` with `getFallbackQuestion(axis)` (small bank of gentle generic trivia) and `getFallbackImageAssetPath(kind)` pointing into `skeleton/assets/`
    - Audio fallback is `null` in the Recipe, as the design specifies
    - _Requirements: 3.3, 4.3, 5.2, 5.4_

  - [ ] 5.2 Implement image prompt builders
    - Create `skeleton/src/forge/core/image-prompt.ts` with `buildImagePrompt` (shared cute-spooky Ouija style sentence plus "no text, no letters, no numbers, no writing") and `buildStyleRubricPrompt`
    - _Requirements: 4.1, 4.2_

  - [ ]* 5.3 Write unit tests for fallback content and image prompts
    - Prompt always contains the style sentence and the no-text instruction
    - Banned-phrase check (treat, cure, rehabilitate, assess, therapy, diagnose) over all fallback question text
    - _Requirements: 4.1, 10.2_

- [ ] 6. Implement the Gemini shell
  - [ ] 6.1 Implement model constants and the `GeminiClient` interface
    - Create `skeleton/src/forge/gemini/models.ts` with default model names and `GEMINI_*_MODEL` overrides (no `gemini-2.5-*`, no Imagen)
    - Create `skeleton/src/forge/gemini/client.ts` with the `GeminiClient` interface
    - Create `skeleton/src/forge/gemini/fake-client.ts` (test-only) returning scripted accept/reject responses
    - _Requirements: 7.1, 9.2_

  - [ ] 6.2 Implement the Gemini_Gateway serverless function
    - Create `skeleton/server/api/gemini.ts` with one handler dispatching on `op` (`text-json`, `image`, `judge-image`, `speech`, `transcribe`)
    - Read `GEMINI_API_KEY` from `process.env` at call time, and only in this file
    - On a missing or rejected key, return `{ error }` and log only the op name; never log the key or any request or response body
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [ ] 6.3 Implement the HTTP and in-process Gemini clients
    - Create `skeleton/src/forge/gemini/http-client.ts` (uses `GEMINI_GATEWAY_URL`) and `skeleton/src/forge/gemini/in-process-client.ts` (calls the gateway handler directly)
    - Both share one internal `callGemini(op, payload)` helper and neither reads the API key
    - _Requirements: 7.1, 7.4_

  - [ ]* 6.4 Write property test for secret non-leakage
    - **Property 12: No secret leakage when the API key is absent or rejected**
    - **Validates: Requirements 7.3**

  - [ ] 6.5 Implement the env loader
    - Create `skeleton/src/forge/env.ts` with `loadForgeEnv`, resolving `--env-file`, then `FORGE_ENV_FILE`, then `../kiro-hackathon/.env` relative to the repo, then existing `process.env`
    - Sets variables in `process.env` only if not already set; returns only booleans and reasons, never values
    - _Requirements: 7.3, 7.4_

  - [ ]* 6.6 Write unit tests for the env loader and key isolation
    - Resolution order is respected, no value appears in return values or console output, and a static check confirms `GEMINI_API_KEY` is read in exactly one source file
    - Tests use temporary files with dummy values, never real env files
    - _Requirements: 7.1, 7.4_

- [ ] 7. Implement orchestration and output
  - [ ] 7.1 Implement the forge orchestrator
    - Create `skeleton/src/forge/orchestrator.ts` with `runForge(prescription, client)`: parse, derive Safe_Range, generate and validate questions, synthesize and validate audio (synthesize, transcribe back, similarity, PCM analysis), generate and judge images, assemble and validate the Recipe, build the log
    - Treat Gemini call failures and malformed responses as `rejected` attempts in the retry machine; abort only on an unparseable prescription or an absent or rejected key
    - Use only the core for accept/reject/clamp/fallback decisions
    - _Requirements: 1.1, 2.1, 3.1, 3.2, 3.3, 4.1, 4.2, 4.3, 5.1, 5.2, 5.4_

  - [ ] 7.2 Implement the output writer and disclaimer
    - Create `skeleton/src/forge/output-writer.ts` writing `recipe.json`, `forge-log.json`, `DISCLAIMER.md`, `images/`, and `audio/` (WAV via `pcmToWav`); assemble buffers first and write `recipe.json` last
    - Validate the Recipe before writing; write only generated content, with no engine logic or angle math
    - `DISCLAIMER.md` states the game is entertainment that can complement a physiotherapist's program, and that the physiotherapist's prescription and judgment come first; it makes no treatment claims
    - _Requirements: 6.2, 8.1, 8.2, 8.3, 10.1, 10.2_

  - [ ]* 7.3 Write integration tests with `FakeGeminiClient`
    - All-accepting client produces a complete game folder (recipe, images, audio, log, disclaimer)
    - All-rejecting client still completes with every artifact on the fallback path and a populated log
    - Disclaimer text contains the required phrasing and none of the banned phrases
    - _Requirements: 5.4, 8.1, 10.1, 10.2_

- [ ] 8. Implement the CLI and npm script
  - [ ] 8.1 Implement the CLI entry point
    - Create `skeleton/src/forge/cli.ts` with `main(argv)` handling the positional prescription, `--out`, `--env-file`, and `--dry-run`
    - Load env first; use `InProcessGeminiClient` when no gateway URL is set
    - On an unparseable prescription, print a plain-language message to stderr, write no folder, and return a non-zero code
    - Without `--out`, or with `--dry-run`, write to `skeleton/scratch/<name>/`
    - _Requirements: 1.4, 7.3, 8.1_

  - [ ] 8.2 Add the `forge` npm script and ignore scratch output
    - Add a `forge` script to `skeleton/package.json` and a root `package.json` script so `npm run forge -- "<prescription>" --out apps/<name>` works from the repo root (use `tsx` or equivalent; add it as a dev dependency if needed)
    - Add `skeleton/scratch/` to `.gitignore` and confirm `.env` entries are already ignored
    - _Requirements: 8.1, 7.4_

  - [ ]* 8.3 Write unit tests for CLI argument parsing and abort path
    - Cover argument parsing, the no-movement abort (non-zero exit, stderr message, no folder written), and the scratch default output path
    - _Requirements: 1.4, 8.1_

- [ ] 9. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Documentation and disclaimer
  - [ ] 10.1 Update the README with forge usage and the disclaimer
    - Add a "Game Forge" section to `README.md` covering the command `npm run forge -- "<prescription>" --out apps/<name>`, the output folder layout, the `GEMINI_API_KEY` handling (set in the environment or an env file, never committed), and the scratch folder
    - Add or confirm the plain-language disclaimer: the games are entertainment that can complement a physiotherapist's program, and the physiotherapist's prescription and judgment always come first
    - Use no wording that claims the games treat, cure, rehabilitate, or assess any condition
    - _Requirements: 10.1, 10.2, 7.4_

- [ ] 11. Generate a sample game into scratch
  - [ ] 11.1 Generate a small sample game with the real key
    - Run `npm run forge -- "gentle left and right neck turns about 20 degrees, hold 3 seconds, 3 reps; 68-year-old woman who loves Ottoman history" --out skeleton/scratch/sample` from the repo root
    - The CLI loads the key from `../kiro-hackathon/.env` through the env loader. Never print, echo, `cat`, or copy that file or its values, and do not pass the key on the command line
    - Confirm `skeleton/scratch/sample/` contains `recipe.json`, `forge-log.json`, `DISCLAIMER.md`, `images/`, and `audio/`, and that `git status` shows nothing under `skeleton/scratch/`
    - Check `recipe.json` parses with `parseRecipe`, that every target amplitude is at or below 20°, and that no file in the output contains the key (search by pattern, never print the value)
    - If the key is missing or rejected, report that and stop without retrying in a loop
    - _Requirements: 1.2, 7.3, 7.4, 8.1, 8.3_

- [ ] 12. Commit on branch forge
  - [ ] 12.1 Commit the forge work on branch `forge`
    - Check out the existing `forge` branch, or create it from the current HEAD if it does not exist; do not merge into any other branch and do not push
    - Run `vitest --run` for the skeleton workspace and confirm it passes before committing
    - Stage files by explicit path under `skeleton/`, `.kiro/specs/game-forge/`, `README.md`, `.gitignore`, `package.json`, and `package-lock.json`; do not use `git add -A`
    - Check `git status` and the staged list to confirm no `.env` or other env file, no `skeleton/scratch/` content, and no key value is staged
    - Commit with a message such as "Add game-forge generation pipeline"
    - _Requirements: 7.4_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties and run with no network access
- Unit and integration tests validate specific examples and fixed end-to-end shapes
- Tasks 11.1 and 12.1 touch the real key file and the git history; they are explicit user requests

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "2.2", "2.6", "2.10", "2.14", "2.16"] },
    { "id": 2, "tasks": ["2.3", "2.4", "2.5", "2.7", "2.8", "2.9", "2.11", "2.12", "2.13", "2.15", "2.17"] },
    { "id": 3, "tasks": ["3"] },
    { "id": 4, "tasks": ["4.1", "5.1", "5.2", "6.1"] },
    { "id": 5, "tasks": ["4.2", "5.3", "6.2", "6.5"] },
    { "id": 6, "tasks": ["4.3", "4.4", "6.3", "6.4", "6.6"] },
    { "id": 7, "tasks": ["7.1"] },
    { "id": 8, "tasks": ["7.2"] },
    { "id": 9, "tasks": ["7.3", "8.1"] },
    { "id": 10, "tasks": ["8.2", "8.3"] },
    { "id": 11, "tasks": ["9"] },
    { "id": 12, "tasks": ["10.1"] },
    { "id": 13, "tasks": ["11.1"] },
    { "id": 14, "tasks": ["12.1"] }
  ]
}
```
