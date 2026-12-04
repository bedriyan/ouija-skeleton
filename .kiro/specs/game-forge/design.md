# Design Document

## Overview

The Game_Forge is a CLI pipeline in `skeleton/` that turns a plain-language
Prescription into a complete, playable game folder under `apps/<name>/`. It
has two halves with a hard boundary between them:

- A **pure, network-free core** (`skeleton/src/forge/core/`): prescription
  parsing/validation, Safe_Range derivation, question/answer validation,
  the retry/fallback state machine, transcript-similarity comparison, and
  WAV/PCM silence & truncation analysis. All of this is deterministic,
  has no I/O, and is exercised with fast-check property tests.
- A **network/I/O shell** (`skeleton/src/forge/gemini/`, `skeleton/src/forge/cli.ts`,
  `skeleton/server/api/gemini.ts`): everything that talks to Gemini or the
  filesystem. This shell is thin — it calls into the pure core for every
  decision and never embeds decision logic itself.

The shell talks to Gemini through exactly one seam, the `GeminiClient`
interface, so tests can substitute a fake client and the pure core never
needs network access to be verified.

Model names are centralized in one constants module and are overridable by
environment variable, per the verified model list from
[Gemini models documentation](https://aistudio.google.com/docs/models)
(fetched December 2026):

| Purpose | Default model | Env override |
|---|---|---|
| Text / structured JSON / image judging (multimodal) | `gemini-3.8-flash` | `GEMINI_TEXT_MODEL` / `GEMINI_JUDGE_MODEL` |
| Image generation | `gemini-3.1-flash-image` | `GEMINI_IMAGE_MODEL` |
| Speech (TTS) | `gemini-3.8-flash-tts` (fallback `gemini-3.8-flash-lite-tts`) | `GEMINI_TTS_MODEL` |
| Transcribe-back | `gemini-3.5-transcribe` (fallback: `gemini-3.8-flash` with audio input) | `GEMINI_TRANSCRIBE_MODEL` |

`gemini-2.5-*` models are deprecated and must not be used. No Imagen model
is used (the Imagen line has been shut down); all image generation goes
through `gemini-3.1-flash-image`.

## Architecture

```mermaid
graph TD
    CLI["forge CLI<br/>npm run forge -- &lt;prescription&gt; --out apps/&lt;name&gt;"]
    CLI --> Orchestrator["Forge Orchestrator<br/>skeleton/src/forge/orchestrator.ts"]

    Orchestrator --> ParseCore["Prescription Parser (core)<br/>parse + conservative-interpretation"]
    Orchestrator --> SafeRangeCore["Safe_Range Core<br/>derive + clamp (reuses angles.ts)"]
    Orchestrator --> QuestionCore["Question Validator (core)"]
    Orchestrator --> AudioCore["Audio Validator (core)<br/>similarity + PCM analysis"]
    Orchestrator --> RetryCore["Retry/Fallback State Machine (core)"]
    Orchestrator --> RecipeCore["Recipe Format + Schema Validator (core)"]
    Orchestrator --> LogCore["Forge_Log Builder (core)"]

    Orchestrator --> GeminiClient["GeminiClient interface"]
    GeminiClient --> HttpImpl["HTTP implementation<br/>(deployed/local Vercel function URL)"]
    GeminiClient --> InProcessImpl["In-process implementation<br/>(local dev, same handler)"]
    GeminiClient -.test double.-> FakeImpl["FakeGeminiClient (tests)"]

    HttpImpl --> Gateway["Gemini_Gateway<br/>skeleton/server/api/gemini.ts<br/>(single Vercel function)"]
    InProcessImpl --> Gateway
    Gateway --> GeminiAPI["Gemini API<br/>(text, image, speech, transcribe)"]
    Gateway --> EnvKey["GEMINI_API_KEY from process.env"]

    Orchestrator --> FS["Output writer<br/>recipe.json, images/, audio/, forge-log.json, DISCLAIMER.md"]
```

**Boundary rule**: everything under `skeleton/src/forge/core/` imports no
network/file-system module and is a pure function of its inputs. Everything
that performs I/O lives outside `core/` and calls into `core/` for every
accept/reject/clamp/fallback decision. This is what makes the property
tests network-free (Requirement 9) and keeps the `GeminiClient` interface
the only seam that needs faking.

## Components and Interfaces

### 1. CLI entry point — `skeleton/src/forge/cli.ts`

```ts
// npm run forge -- "<prescription>" --out apps/<name> [--env-file <path>] [--dry-run]
async function main(argv: string[]): Promise<number>; // returns process exit code
```

- Parses CLI args (`prescription` positional, `--out`, `--env-file`,
  `--dry-run` for the scratch workflow below).
- Loads environment via the env loader (below) before constructing a
  `GeminiClient`.
- On "no parseable movement instruction" (Requirement 1.4), prints a
  plain-language message to stderr and returns a non-zero exit code without
  writing any output folder.
- Otherwise calls `runForge(...)` (orchestrator) and writes the returned
  `GameFolder` to disk.

### 2. Env loader — `skeleton/src/forge/env.ts`

```ts
interface EnvLoadResult { ok: true } | { ok: false; reason: string };
function loadForgeEnv(options: { envFileArg?: string }): EnvLoadResult;
```

- Resolution order: `--env-file` CLI flag, then `FORGE_ENV_FILE` env var,
  then `../kiro-hackathon/.env` relative to the `skeleton/` package (the
  sibling workspace's env file), then whatever is already in
  `process.env`.
- Reads the file, sets `process.env.GEMINI_API_KEY` (and any other
  `GEMINI_*` override vars) if not already set, and returns `{ ok: true }`.
- **Never logs, prints, or returns the value of any loaded variable** —
  only booleans/reasons ("loaded from X", "GEMINI_API_KEY missing"). This
  satisfies Requirement 7.3's "never logged" rule from the CLI side too.

### 3. GeminiClient interface — `skeleton/src/forge/gemini/client.ts`

```ts
interface GeminiClient {
  generateStructuredJson(input: { prompt: string; schemaName: string }): Promise<unknown>;
  generateImage(input: { prompt: string; width: number; height: number }): Promise<{ pngBytes: Uint8Array }>;
  judgeImage(input: { pngBytes: Uint8Array; rubricPrompt: string }): Promise<{ passed: boolean; reason: string }>;
  synthesizeSpeech(input: { text: string; voiceId?: string }): Promise<{ pcm: Int16Array; sampleRateHz: 24000 }>;
  transcribeAudio(input: { pcm: Int16Array; sampleRateHz: number }): Promise<{ text: string }>;
}
```

- `HttpGeminiClient`: POSTs to the Gemini_Gateway URL (`GEMINI_GATEWAY_URL`,
  default `http://localhost:3000/api/gemini` in dev, or the deployed Vercel
  URL), one narrow operation per method (`op: "text-json" | "image" |
  "speech" | "judge-image" | "transcribe"`).
- `InProcessGeminiClient`: imports the same handler function used by
  `skeleton/server/api/gemini.ts` directly (for local dev without running
  `vercel dev`), reading `GEMINI_API_KEY` from `process.env` exactly the
  same way. Both implementations share one internal `callGemini(op,
  payload)` helper so the key-reading and error-shaping logic isn't
  duplicated.
- `FakeGeminiClient` (test-only, lives in `skeleton/src/forge/gemini/fake-client.ts`):
  deterministic or seeded-random responses, used by every orchestrator
  property test. Never imported by production code.

### 4. Gemini_Gateway — `skeleton/server/api/gemini.ts`

A single Vercel serverless function (one file, deployable as one Vercel
Function per the `api/*.ts` convention) exposing one POST endpoint that
dispatches on a narrow `op` field:

```ts
type GatewayRequest =
  | { op: "text-json"; prompt: string; schemaName: string }
  | { op: "image"; prompt: string; width: number; height: number }
  | { op: "judge-image"; pngBytesBase64: string; rubricPrompt: string }
  | { op: "speech"; text: string; voiceId?: string }
  | { op: "transcribe"; pcmBase64: string; sampleRateHz: number };

export default async function handler(req: Request): Promise<Response>;
```

- Reads `GEMINI_API_KEY` from `process.env` at call time (Requirement 7.2),
  never from the request body.
- If the key is absent, or the Gemini API rejects it (401/403), returns
  `{ error: "..." }` with an appropriate status and **does not log** the
  key, the raw request body, or the raw response body — only the `op` name
  and a redacted summary. See Property 12.
- Model names are read from the single constants module
  `skeleton/src/forge/gemini/models.ts`, which exports the table above and
  applies the `GEMINI_*_MODEL` overrides; the gateway imports this module
  rather than hardcoding model strings.
- This file is the *only* place in the repo that reads `GEMINI_API_KEY`.

### 5. Prescription parsing — `skeleton/src/forge/core/prescription.ts`

```ts
interface ParsedPrescription {
  movements: Movement[]; // axis, amplitudeDeg, reps, dwellSeconds
  interests: { ageDescriptor?: string; topics: string[] };
  ambiguities: AmbiguityNote[]; // { field: string; choice: string; reason: string }
}

function validateGeminiExtraction(raw: unknown): ParsedPrescription | { error: string };
function resolveAmbiguity(field: "amplitude" | "reps" | "axis", candidates: unknown): { value: number | Axis; note: AmbiguityNote };
function hasParseableMovement(prescription: ParsedPrescription): boolean;
```

- The actual "read the prescription" call goes through
  `GeminiClient.generateStructuredJson` (shell), but the *validation* of
  whatever JSON comes back — and all ambiguity resolution — is pure core
  code, so it is property-tested without the network call.
- Conservative defaults when a field is wholly unspecified: amplitude
  **15°**, reps **5**, dwell **3s** — chosen as the more conservative
  (smaller/shorter) end of a typical gentle range, consistent with
  `safety.md`'s "no forced holds at the extreme" guidance. These constants
  live in `skeleton/src/forge/core/defaults.ts`.
- `resolveAmbiguity` always picks the smaller amplitude, the smaller rep
  count, or (for an ambiguous axis) the axis explicitly named first in the
  prescription text; every call appends an `AmbiguityNote`.
- If `hasParseableMovement` is false, the CLI aborts per Requirement 1.4.

### 6. Safe_Range core — `skeleton/src/forge/core/safe-range.ts`

```ts
function deriveSafeRange(movements: Movement[]): SafeRange; // from skeleton/src/angles.ts
function clampTargetAmplitude(amplitudeDeg: number, axis: Axis, range: SafeRange): number;
```

- `SafeRange` and `clampToSafeRange` are **imported, not redefined**, from
  `skeleton/src/angles.ts` (the existing engine module). `deriveSafeRange`
  builds a `SafeRange` whose `min*`/`max*` for each axis are
  `[-amplitudeDeg, +amplitudeDeg]` (symmetric around neutral, since a
  prescription gives an amplitude, not independent left/right limits),
  which trivially keeps 0 inside every axis's range (Requirement 8.4).
- `clampTargetAmplitude` builds a one-axis `HeadAngles` and delegates to
  `clampToSafeRange` from `angles.ts`, then reads back that axis — this is
  the single call site the rest of the forge uses, so there is exactly one
  place reusing the engine's clamp function per Requirement 1.2.

### 7. Question generation & validation — `skeleton/src/forge/core/question.ts`

```ts
interface QuestionCandidate { text: string; options: string[]; correctIndex: number[]; axis: Axis }
type RejectionReason = "duplicate-options" | "wrong-correct-count" | "option-count-out-of-range";

function validateQuestionCandidate(c: QuestionCandidate): { ok: true } | { ok: false; reason: RejectionReason };
function toRecipeQuestion(c: QuestionCandidate, audioRefs: AudioRefs): RecipeQuestion;
function coversEveryMovementSet(candidates: QuestionCandidate[], movements: Movement[]): boolean;
```

- `validateQuestionCandidate` enforces 2–4 options, unique option text,
  and exactly one correct answer (Requirements 2.2, 2.3).
- `toRecipeQuestion` is the faithful recording step (Requirement 2.4):
  copies text/options/correctAnswer/axis into the `RecipeQuestion` shape
  unchanged, attaching the audio file references once synthesized.
- `coversEveryMovementSet` is the count invariant used by the orchestrator
  to decide whether to request more candidates from Gemini (Requirement
  2.1).

### 8. Audio validation — `skeleton/src/forge/core/audio.ts`

```ts
function textSimilarity(expected: string, transcribed: string): number; // 0..1, pure string function
function passesTranscriptCheck(expected: string, transcribed: string, threshold: number): boolean;
function pcmToWav(pcm: Int16Array, sampleRateHz: number): Uint8Array; // wraps raw 24kHz 16-bit mono PCM into a WAV container
function analyzePcm(pcm: Int16Array, sampleRateHz: number): { rms: number; isSilent: boolean; isCutOffAtTail: boolean };
```

- Gemini TTS returns raw 24kHz 16-bit mono PCM (not a WAV file); `pcmToWav`
  adds the 44-byte RIFF/WAVE header so the output is a playable `.wav`
  without re-encoding audio samples.
- `analyzePcm` computes RMS over the whole clip (`isSilent` when RMS stays
  below a fixed noise-floor threshold for the entire clip) and inspects the
  last ~100ms window's RMS against the clip's overall RMS to flag an abrupt
  drop indicative of a cut-off word (`isCutOffAtTail`).
- `textSimilarity` uses a normalized Levenshtein-based ratio over
  lower-cased, whitespace-collapsed text; `passesTranscriptCheck` accepts
  when similarity is at or above `threshold` (default 0.85, allows minor
  transcription noise around punctuation/casing).
- The network calls (`synthesizeSpeech`, `transcribeAudio`) stay in the
  shell; everything above is pure and property-tested with generated PCM
  buffers and string pairs.

### 9. Image generation — `skeleton/src/forge/core/image-prompt.ts` (shell: `skeleton/src/forge/gemini/images.ts`)

```ts
function buildImagePrompt(subject: string, styleBlock: string): string;
function buildStyleRubricPrompt(subject: string): string;
```

- `buildImagePrompt` always prepends the shared Ouija style sentence (from
  `.kiro/skills/make-art`: "An old wooden Ouija spirit board, warm
  candlelight, soft fog, a friendly little ghost, cute-spooky Halloween
  illustration, cozy and inviting, hand-painted texture, muted warm
  palette.") and always appends an explicit "no text, no letters, no
  numbers, no writing" instruction, mirroring
  `skeleton/assets/board-top/prompt.txt`.
- `buildStyleRubricPrompt` builds the judge prompt asking Gemini
  (multimodal `gemini-3.8-flash`) to confirm: clarity, style fit with the
  Ouija look, no text/letters/numbers present, not scary/gory. The judge
  call itself returns `{ passed, reason }` which the orchestrator treats
  as a generic validation result — this is the "orchestration treats judge
  verdict as accept/reject" property (Requirement 4.2).
- Image generation and judging are not deterministic pixel functions, so
  only the prompt-building functions and the accept/reject plumbing are
  covered by tests (see Testing Strategy); the actual pixel content is not
  property-tested.

### 10. Retry/fallback state machine — `skeleton/src/forge/core/retry.ts`

```ts
type ArtifactKind = "question" | "image" | "audio";
type AttemptResult = "accepted" | "rejected";

interface RetryState { attempts: number; outcome: "pending" | "accepted" | "fell-back" }

function nextRetryState(state: RetryState, result: AttemptResult, maxAttempts: 3): RetryState;
function isExhausted(state: RetryState): boolean; // attempts >= maxAttempts and not accepted
```

- One generic state machine used for all three artifact kinds
  (Requirements 3.3, 4.3, 5.1, 5.2): `nextRetryState` increments attempts on
  `"rejected"`, moves to `"accepted"` on `"accepted"`, and moves to
  `"fell-back"` once `attempts === maxAttempts` without acceptance.
- The orchestrator drives this machine once per artifact; when it reaches
  `"fell-back"`, the orchestrator substitutes the fallback content (see
  Fallback Content below) and proceeds — it never throws, which is what
  guarantees generation always completes (Requirement 5.4).

### 11. Forge_Log builder — `skeleton/src/forge/core/forge-log.ts`

```ts
interface ForgeLogEntry {
  stage: "prescription" | "question" | "image" | "audio";
  itemId: string;
  attempt: number;
  reason: string;
  outcome: "accepted" | "fell-back";
}
function buildForgeLog(events: ForgeLogEntry[]): { version: 1; entries: ForgeLogEntry[] };
```

- Pure accumulation function: the orchestrator appends one `ForgeLogEntry`
  per validation attempt (including the ambiguity notes from prescription
  parsing, tagged `stage: "prescription"`), and `buildForgeLog` wraps them
  with a version tag before serialization. No secrets are ever eligible
  for inclusion — the type has no field that could hold a key.

### 12. Recipe format — `skeleton/src/forge/recipe-format.ts`

```ts
export const RECIPE_FORMAT_VERSION = 1;

export interface Recipe {
  formatVersion: 1;
  title: string;
  themeVariant: string;
  safeRange: SafeRange; // from skeleton/src/angles.ts
  movements: Movement[];
  questions: RecipeQuestion[];
  disclaimer: string;
}
export interface RecipeQuestion {
  axis: Axis;
  text: string;
  options: string[];
  correctIndex: number;
  audio: { question: string | null; hint: string | null; correct: string | null; wrong: string | null };
}

export function validateRecipe(value: unknown): { ok: true; recipe: Recipe } | { ok: false; errors: string[] };
export function serializeRecipe(recipe: Recipe): string; // JSON.stringify with stable key order
export function parseRecipe(json: string): Recipe; // throws on schema mismatch
```

- This is the **one named module** defining the Recipe format end to end
  (Requirement 6.1): types, the schema validator, and the version constant
  all live here, nowhere else.
- `audio.*` fields are `string | null`. `null` means "no audio for this
  line" — see Fallback Content below for when that happens.
- **Alignment note**: at design time, no sibling runtime-owned recipe
  schema repository was found (`../kiro-hackathon-runtime` does not exist).
  This module is the authoritative source for now; before merging with any
  runtime work, re-check for a runtime-side recipe type and reconcile field
  names/shapes against it, since Requirement 6.1 requires exactly one
  format both sides agree on.

### 13. Fallback content — `skeleton/src/forge/core/fallback-content.ts`

```ts
function getFallbackQuestion(axis: Axis): QuestionCandidate; // from a small built-in bank of gentle, generic trivia
function getFallbackImageAssetPath(kind: "board" | "planchette" | "ghost"): string; // points into skeleton/assets/
```

- **Fallback questions**: a small built-in bank of general, gentle trivia
  (e.g. geography, animals, simple math) bound generically to an axis, used
  verbatim when question generation/validation exhausts its attempts.
- **Fallback images**: the corresponding shared asset already approved
  under `skeleton/assets/` (e.g. `skeleton/assets/board-top/image.png`);
  the forge copies this file into the output folder's `images/` directory
  instead of a generated one.
- **Fallback audio — explicitly defined as "no audio"**: there is no
  pre-recorded voice bank. When an audio clip exhausts its attempts, the
  corresponding `Recipe.questions[i].audio.*` field is set to `null`
  rather than pointing at a substitute clip. The runtime is expected to
  render that line as on-screen caption text when `audio` is `null` for a
  line; the forge's job ends at recording `null` and logging the fallback
  (Requirement 3.3). This is the only fallback that changes the Recipe
  shape instead of substituting a file, and it's called out here because
  it's the one place "fallback" doesn't mean "a safe default asset."

### 14. Orchestrator — `skeleton/src/forge/orchestrator.ts`

```ts
async function runForge(prescription: string, client: GeminiClient): Promise<{ recipe: Recipe; images: Record<string, Uint8Array>; audio: Record<string, Uint8Array>; log: ForgeLog } | { error: string }>;
```

Drives the pipeline end to end: parse → derive Safe_Range → generate &
validate questions (looping the retry state machine, falling back to
`fallback-content.ts` on exhaustion) → synthesize & validate audio per line
(same retry loop, `null` on exhaustion) → generate & judge images (same
retry loop, shared asset on exhaustion) → assemble and validate the
`Recipe` → build the `ForgeLog`. This function contains no decision logic
of its own beyond sequencing — every accept/reject/clamp/fallback call is
delegated to `core/`.

### 15. Output writer — `skeleton/src/forge/output-writer.ts`

Writes, under the `--out` path:
```
apps/<name>/
  recipe.json
  forge-log.json
  DISCLAIMER.md
  images/
    board.png
    planchette.png
    ghost.png
  audio/
    q1-question.wav
    q1-hint.wav
    ...
```
`DISCLAIMER.md` contains the standard non-medical disclaimer text
(Requirement 10.1): entertainment that can complement a physiotherapist's
program; the physiotherapist's prescription and judgment come first.

### 16. Scratch workflow

A `--dry-run` / default dev invocation writes to `skeleton/scratch/<name>/`
instead of `apps/<name>/` so sample games generated while iterating on the
forge don't get committed. `skeleton/scratch/` is added to the repo
`.gitignore` (alongside the existing `.env` and build-output entries); only
an explicit `--out apps/<name>` write lands in a committed app folder.

## Data Models

```mermaid
classDiagram
    class ParsedPrescription {
      +Movement[] movements
      +Interests interests
      +AmbiguityNote[] ambiguities
    }
    class Movement {
      +Axis axis
      +number amplitudeDeg
      +number reps
      +number dwellSeconds
    }
    class SafeRange {
      +number minYaw
      +number maxYaw
      +number minPitch
      +number maxPitch
      +number minRoll
      +number maxRoll
    }
    class Recipe {
      +1 formatVersion
      +string title
      +string themeVariant
      +SafeRange safeRange
      +Movement[] movements
      +RecipeQuestion[] questions
      +string disclaimer
    }
    class RecipeQuestion {
      +Axis axis
      +string text
      +string[] options
      +number correctIndex
      +AudioRefs audio
    }
    class AudioRefs {
      +string|null question
      +string|null hint
      +string|null correct
      +string|null wrong
    }
    class ForgeLogEntry {
      +string stage
      +string itemId
      +number attempt
      +string reason
      +string outcome
    }

    ParsedPrescription --> Movement
    Recipe --> SafeRange
    Recipe --> Movement
    Recipe --> RecipeQuestion
    RecipeQuestion --> AudioRefs
```

`SafeRange` and `Axis` are imported from `skeleton/src/angles.ts`, not
redefined in the Recipe module, so the whole pipeline shares one
definition of the angle/clamp vocabulary.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across
all valid executions of a system — essentially, a formal statement about
what the system should do. Properties serve as the bridge between
human-readable specifications and machine-verifiable correctness
guarantees.*

### Property 1: Safe_Range always contains neutral and bounds clamped targets

For any parsed per-axis prescribed amplitude, the derived `SafeRange` has
`min <= 0 <= max` on every axis, and for any target amplitude on that axis,
clamping it through `clampTargetAmplitude` (which delegates to
`clampToSafeRange` in `angles.ts`) never produces a value whose absolute
value exceeds the prescribed amplitude.

**Validates: Requirements 1.2, 8.4**

### Property 2: Ambiguous prescription fields resolve conservatively and are logged

For any ambiguous amplitude, rep count, or axis input (multiple candidate
values, or a vague descriptor), `resolveAmbiguity` returns a value no
larger than the smallest candidate's magnitude (for amplitude/reps) and
always produces an `AmbiguityNote` describing the field and the choice
made.

**Validates: Requirements 1.3**

### Property 3: Every movement set is covered by at least one question

For any non-empty list of Movements and any set of generated question
candidates, `coversEveryMovementSet` returns true only when every Movement
has at least one associated question candidate bound to its axis.

**Validates: Requirements 2.1**

### Property 4: Question validator accept/reject correctness

For any candidate question object, `validateQuestionCandidate` returns
`ok: true` if and only if the candidate has between 2 and 4 options
inclusive, every option's text is unique, and exactly one option is marked
correct; otherwise it returns `ok: false` with a reason matching the
specific violation (duplicate text, wrong correct-count, or option-count
out of range).

**Validates: Requirements 2.2, 2.3**

### Property 5: Valid question candidates are recorded faithfully

For any question candidate that passes `validateQuestionCandidate`,
`toRecipeQuestion` produces a `RecipeQuestion` whose `text`, `options`,
`correctIndex`, and `axis` are equal to the candidate's corresponding
fields.

**Validates: Requirements 2.4**

### Property 6: Transcript similarity check accepts matching text and rejects divergent text

For any expected text string and any transcribed text string,
`passesTranscriptCheck` returns true when the two strings are
character-identical after case/whitespace normalization, and returns false
when the transcribed string differs from the expected string by more than
a bounded edit distance proportional to the configured threshold.

**Validates: Requirements 3.2**

### Property 7: PCM analysis detects silence and tail truncation

For any generated PCM buffer, `analyzePcm` reports `isSilent: true` if and
only if every sample's magnitude stays below the fixed noise-floor
threshold across the whole buffer, and reports `isCutOffAtTail: true` if
and only if the final analysis window's RMS is both non-silent-level lower
than the clip's overall RMS by more than the configured drop ratio.

**Validates: Requirements 3.2**

### Property 8: Retry/fallback state machine bounds attempts and always resolves

For any artifact kind and any sequence of attempt results (any mix of
`"accepted"`/`"rejected"`), driving `nextRetryState` repeatedly never
produces a state with `attempts > maxAttempts`, reaches `"accepted"` if and
only if an `"accepted"` result occurs at or before `maxAttempts` attempts,
and otherwise reaches `"fell-back"` by exactly `maxAttempts` attempts.

**Validates: Requirements 3.3, 4.3, 5.1, 5.2**

### Property 9: Forge_Log faithfully records every rejection event

For any sequence of validation events (acceptances and rejections across
any artifact kind), `buildForgeLog` produces exactly one `ForgeLogEntry`
per rejection event, each with the same `stage`, `itemId`, `attempt`, and
`reason` as the source event, and an `outcome` of `"fell-back"` only for
events that exhausted `maxAttempts`.

**Validates: Requirements 5.3**

### Property 10: Recipe schema validator rejects malformed recipes

For any valid `Recipe` object that is then mutated to violate exactly one
schema constraint (e.g. `formatVersion` changed, an empty `questions`
array, an out-of-range `correctIndex`, or a `SafeRange` with `min > max` on
some axis), `validateRecipe` returns `ok: false` with at least one error
referencing the violated field.

**Validates: Requirements 6.2**

### Property 11: Recipe serialization round trip

For any valid `Recipe` object, `parseRecipe(serializeRecipe(recipe))` is
deeply equal to the original `recipe`.

**Validates: Requirements 6.3**

### Property 12: No secret leakage when the API key is absent or rejected

For any request body (including ones containing strings that look like API
keys) and any configured `GEMINI_API_KEY` state (absent, present-but-wrong),
when the gateway's key check fails, the captured log output contains
neither the configured key value nor any substring of the raw request
body.

**Validates: Requirements 7.3**

## Error Handling

- **Unparseable prescription (1.4)**: `hasParseableMovement` returns
  false → CLI prints a plain-language stderr message ("Could not find any
  movement instruction (axis, angle, reps) in the prescription text.") and
  returns exit code 1. No output folder is created or partially written.
- **Gemini call failure (network error, timeout, non-2xx from the
  gateway)**: treated by the orchestrator as a `"rejected"` result for the
  current artifact, feeding the same retry/fallback state machine as a
  content-validation failure — so a transient network blip and a bad
  generation both degrade the same way, into a logged fallback rather than
  a crash.
- **Missing or rejected `GEMINI_API_KEY`**: the gateway returns a
  structured `{ error }` response; the CLI surfaces this to the user once,
  clearly, and aborts the whole run (this failure is not retryable — no
  key means no artifacts can ever be generated, so looping would just
  burn the three attempts for every artifact). No key or request content
  is logged (Property 12).
- **Malformed Gemini response shapes** (e.g. structured JSON missing
  expected fields, image judge response missing `passed`): treated as a
  validation rejection for that attempt, same as any other content
  failure — the orchestrator never throws on a malformed upstream
  response.
- **Recipe fails schema validation after assembly**: this should be
  unreachable if every component upstream validated its own output, but
  `validateRecipe`'s failure is still checked before writing; if it ever
  fails, the CLI aborts with a non-zero exit code rather than writing an
  invalid `recipe.json`, since a schema-invalid recipe is worse than no
  output.
- **Filesystem write failure** (permissions, disk full): propagated as a
  non-zero exit code with the underlying error message; nothing partial is
  left referenced by a `recipe.json` that claims success (the writer
  assembles all file buffers first, then writes, recipe.json last).

## Testing Strategy

**Unit tests** (Vitest, example-based) cover:
- CLI argument parsing and the "no parseable movement" abort path
  (Requirement 1.4).
- Env loader resolution order and its never-log guarantee.
- The image prompt builder always includes the Ouija style sentence and
  the "no text/letters/numbers/writing" instruction (Requirement 4.1).
- The image-judgment orchestration step treats `{ passed: true/false }`
  from a fake judge client as accept/reject (Requirement 4.2) — a handful
  of concrete verdict shapes, not a property, since the judge's own
  pixel-level judgment isn't ours to generate inputs for.
- `DISCLAIMER.md` is written with the required non-medical phrasing
  (Requirement 10.1), and a banned-phrase check over all fallback question
  text and the disclaimer confirms no treat/cure/rehabilitate/assess
  language appears (Requirement 10.2).
- Gemini_Gateway routing: a single integration-style test confirms every
  `GeminiClient` implementation only ever calls the one gateway endpoint,
  and a static check (grep-based) confirms `process.env.GEMINI_API_KEY` is
  read in exactly one file in the repository (Requirements 7.1, 7.4).
- `pcmToWav` produces a valid, playable WAV header for a representative
  PCM buffer (format/byte-layout check — not a varying-input property,
  since the header format is fixed, not input-dependent).
- End-to-end orchestrator run with an all-accepting `FakeGeminiClient`
  produces a complete game folder (recipe.json, images/, audio/,
  forge-log.json, DISCLAIMER.md) (Requirement 8.1), and a second run with
  an all-rejecting `FakeGeminiClient` still completes and produces a
  playable folder with every artifact on the fallback path (Requirement
  5.4) — both as integration examples, not properties, since they assert
  a fixed end-to-end shape rather than a varying universal property.

**Property tests** (Vitest + fast-check, ≥100 iterations each, network-free
per Requirement 9.1/9.2) implement the twelve Correctness Properties above
one-to-one, each in its own `it` block tagged with a comment in the form:

```ts
// Feature: game-forge, Property 8: Retry/fallback state machine bounds attempts and always resolves
```

Generators of note:
- `Movement`/`ParsedPrescription` arbitraries constrain amplitude to
  `[1, 180]`, reps to `[1, 50]`, dwell to `[1, 30]` before exercising
  ambiguity-resolution and Safe_Range derivation, so generated inputs stay
  representative of real prescriptions.
- PCM buffers for Properties 6/7 are generated as `Int16Array`s of varying
  length and amplitude profile (all-near-zero for silence cases, a ramp or
  rectangular tail-cut for truncation cases) rather than real synthesized
  speech.
- Recipe mutation for Property 10 picks one of a fixed list of mutation
  functions (drop a field, invert a range, duplicate an option) per run,
  guaranteeing exactly one violated constraint.
- All GeminiClient-adjacent properties (3, 8, 9) exercise the orchestrator
  with `FakeGeminiClient` configured to return scripted sequences of
  accept/reject verdicts — no real network call is made in any property
  test.

Both test types run under the existing `skeleton` Vitest config
(`skeleton/vitest.config.ts`), alongside `angles.test.ts`; no network
access is available or required to run `npm run test --workspace skeleton`.
