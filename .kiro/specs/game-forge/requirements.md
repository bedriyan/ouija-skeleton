# Requirements Document

## Introduction

The game-forge is the game-generation engine of the Ouija Skeleton. It takes a
plain-language physiotherapist prescription plus the patient's interests
(e.g. "neck rotation about 30 degrees each side, 10 reps, 68-year-old woman
who loves Ottoman history") and produces a finished, playable game folder
under `apps/<name>/` containing `recipe.json`, images, and audio. Generation
uses Gemini text (prescription parsing, questions), Gemini speech (ghost
voice lines), and Gemini image (theme visuals), all reached through a single
Vercel serverless function that holds `GEMINI_API_KEY`. Generated games are
fully offline at play time: no API calls, no camera frames leaving the device.
Every output is validated with up to three regeneration attempts per item
before falling back to a safe default, and a `forge-log.json` records every
rejection and its reason.

## Glossary

- **Game_Forge**: the generation pipeline module in `skeleton/` that turns a
  Prescription into a Game_Folder.
- **Prescription**: the plain-language text supplied on the CLI, containing
  movement instructions and the patient's interests.
- **Movement**: one structured exercise directive: axis (yaw, pitch, or roll),
  amplitude in degrees, reps, and dwell time in seconds.
- **Safe_Range**: the per-axis calibrated range in degrees derived from the
  Prescription, within which all targets must be clamped by the engine's
  clamping function from `skeleton/src/pose`.
- **Recipe**: the `recipe.json` document describing a generated game: title,
  theme variant, movements, dwell time, 2 to 4 answer options, and questions
  with answers and one audio file per line.
- **Ghost_Voice**: the generated audio for each question, hint, and
  correct/wrong reaction.
- **Forge_Log**: the `forge-log.json` file in a generated game folder listing
  rejected artifacts, the validation rule each failed, and the action taken.
- **Gemini_Gateway**: the single Vercel serverless function (under
  `skeleton/server/`) that proxies all Gemini text, image, and speech calls,
  reading `GEMINI_API_KEY` from the environment.
- **Fallback_Game**: the safe default game content used when validation fails
  after three regeneration attempts.
- **Validation**: the automated checks on generated questions, images, and
  audio clips, each of which may trigger regeneration.

## Requirements

### Requirement 1: Prescription Parsing

**User Story:** As a physiotherapist, I want the forge to read my plain-word
prescription, so that I do not have to fill in structured forms.

#### Acceptance Criteria

1. WHEN the Game_Forge receives a Prescription, THE Game_Forge SHALL extract
   structured Movements (axis, amplitude in degrees, reps, dwell time) and
   patient interest metadata via the Gemini text model through the
   Gemini_Gateway.
2. WHEN the Prescription specifies an angle for an axis, THE Game_Forge SHALL
   define that axis's Safe_Range so that every generated target amplitude is
   at or below the prescribed angle, clamped by the engine's clamping function
   from `skeleton/src/pose`.
3. WHEN the Prescription is ambiguous about an amplitude, a rep count, or an
   axis, THE Game_Forge SHALL choose the more conservative interpretation
   (smaller amplitude, fewer reps) and record the ambiguity and the choice
   in the Forge_Log.
4. IF the Prescription contains no parseable movement instruction, THEN THE
   Game_Forge SHALL abort generation with a non-zero exit code and a
   plain-language error message on stderr.

### Requirement 2: Question Generation

**User Story:** As a patient, I want trivia questions about my interests at
my level, so that playing the game is worth my time.

#### Acceptance Criteria

1. WHEN Movements and patient interests are extracted, THE Game_Forge SHALL
   generate at least one question per Movement set via the Gemini text model,
   pitched to the patient's described age and interests.
2. WHEN the Game_Forge builds the Recipe, THE Game_Forge SHALL include between
   2 and 4 answer options per question, with exactly one correct answer.
3. THE Game_Forge SHALL reject any question whose options contain duplicate
   option texts, more than one correct answer, or zero correct answers, and
   regenerate that question.
4. WHEN a question passes Validation, THE Game_Forge SHALL record the
   question, its options, its correct answer, and its axis binding in the
   Recipe.

### Requirement 3: Ghost Voice Audio

**User Story:** As a player, I want the ghost to speak each question, hints,
and reactions, so that I do not have to read while moving my head.

#### Acceptance Criteria

1. WHEN a question passes Validation, THE Game_Forge SHALL synthesize one
   audio file per question line, hint line, and correct/wrong reaction line
   via the Gemini speech model through the Gemini_Gateway, and reference each
   audio file from the Recipe.
2. WHEN an audio clip is generated, THE Game_Forge SHALL verify the clip by
   transcribing the clip back via the Gemini text model and comparing against
   the intended text, and additionally checking that the clip is non-silent
   and not cut off mid-word.
3. IF an audio clip fails Validation three times, THEN THE Game_Forge SHALL
   substitute the equivalent line from the Fallback_Game and record the
   rejection, the failed check, and each attempt in the Forge_Log.

### Requirement 4: Theme Visuals

**User Story:** As a patient, I want cute-spooky Ouija artwork, so that the
game feels like a friendly spirit board.

#### Acceptance Criteria

1. WHEN a game is generated, THE Game_Forge SHALL generate theme visuals
   (board background, planchette, ghost) via the Gemini image model through
   the Gemini_Gateway in the cute-spooky Ouija style, with no letters,
   numbers, or words inside any image.
2. WHEN an image is generated, THE Game_Forge SHALL submit the image to the
   Gemini text model with a style-rubric prompt for a clarity and style-fit
   judgment.
3. IF an image fails Validation three times, THEN THE Game_Forge SHALL use
   the corresponding shared asset from `skeleton/assets/` as the safe default
   and record the rejection and reason in the Forge_Log.

### Requirement 5: Retry and Fallback Behavior

**User Story:** As a developer, I want bounded regeneration with a safe
fallback, so that generation always terminates with a playable game.

#### Acceptance Criteria

1. WHEN any generated artifact (question, image, or audio clip) fails
   Validation, THE Game_Forge SHALL regenerate that artifact, up to a total
   of three attempts per artifact.
2. IF an artifact still fails after three attempts, THEN THE Game_Forge SHALL
   substitute the corresponding Fallback_Game content and continue generation.
3. WHEN generation completes, THE Game_Forge SHALL write a Forge_Log listing
   every rejected artifact, the validation rule it failed, the attempt
   number, and the action taken.
4. THE Game_Forge SHALL complete generation for any valid Prescription even
   when every artifact falls back, producing a playable game folder.

### Requirement 6: Recipe Format

**User Story:** As the runtime team, I want a single authoritative recipe
format, so that generated games and the runtime agree.

#### Acceptance Criteria

1. THE Game_Forge SHALL define the Recipe format (title, theme variant,
   movements with axis, amplitude in degrees, reps, dwell time, 2 to 4 answer
   options, questions with answers and an audio file per line) in exactly one
   named module in `skeleton/`, so it can be aligned with the runtime team at
   merge.
2. WHEN the Game_Forge writes a Recipe, THE Game_Forge SHALL serialize the
   Recipe to `recipe.json` in the generated game folder and validate the file
   against the Recipe schema before writing.
3. FOR ALL generated Recipe documents, parsing the serialized `recipe.json`
   and re-serializing the parsed document SHALL produce an equivalent Recipe
   (round-trip property).

### Requirement 7: Gemini Gateway Security

**User Story:** As a developer, I want all Gemini calls behind one
serverless function, so that the API key never reaches a client bundle or
the repository.

#### Acceptance Criteria

1. THE Game_Forge SHALL route every Gemini text, image, and speech call
   through the Gemini_Gateway, a single Vercel serverless function under
   `skeleton/server/`.
2. THE Gemini_Gateway SHALL read the Gemini API key from the environment
   variable `GEMINI_API_KEY` at call time.
3. IF `GEMINI_API_KEY` is absent or rejected, THEN THE Gemini_Gateway SHALL
   return an error to the forge CLI without logging the key or any request
   body containing it.
4. THE Game_Forge SHALL place no API key, and no code reading an API key, in
   any client bundle, generated app, or committed file.

### Requirement 8: CLI and Output Layout

**User Story:** As a physiotherapist, I want one command to produce a
playable game, so that I can hand a finished folder to my patient.

#### Acceptance Criteria

1. WHEN the command `npm run forge -- "<prescription>" --out apps/<name>` is
   run, THE Game_Forge SHALL write a complete game folder to the given path
   containing `recipe.json`, image files, audio files, and `forge-log.json`.
2. WHEN a game folder is generated, THE Game_Forge SHALL write only generated
   content plus build configuration into `apps/<name>/`, with no hand-written
   engine logic or duplicated angle math.
3. WHEN a player opens a generated game, THE generated game SHALL play fully
   offline with no network calls, because all Gemini-dependent content was
   generated at forge time.
4. WHEN a generated game's Safe_Range is defined, THE generated Recipe SHALL
   include the neutral pose (0 degrees) as always reachable so the player can
   always rest.

### Requirement 9: Property-Based Testing of Network-Free Logic

**User Story:** As a developer, I want property tests on the deterministic
core, so that parsing, clamping, and fallback logic are verified without
network access.

#### Acceptance Criteria

1. THE Game_Forge SHALL include fast-check property tests under Vitest for
   prescription parsing, conservative-interpretation clamping, answer
   validation, and retry/fallback state transitions, covering only
   network-free code paths.
2. WHEN the forge test suite runs, THE test suite SHALL execute without any
   network access.

### Requirement 10: Non-Medical Positioning

**User Story:** As the project owner, I want the forge output to carry the
standard disclaimer, so that the games are never mistaken for a medical
device.

#### Acceptance Criteria

1. WHEN the Game_Forge writes a game folder, THE Game_Forge SHALL include a
   plain-language disclaimer file stating the game is entertainment that can
   complement a physiotherapist's program, and that the physiotherapist's
   prescription and judgment come first.
2. THE Game_Forge SHALL generate no content that claims, implies, or suggests
   that games treat, cure, rehabilitate, or assess any condition.
