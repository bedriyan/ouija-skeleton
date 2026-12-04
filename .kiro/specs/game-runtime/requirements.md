# Requirements Document

## Introduction

The game-runtime is the player of the Ouija Skeleton. It loads a self-contained
game folder (a `recipe.json` plus its images and audio), validates it, and runs
it on top of the head-motion module: calibration first, then the questions, with
the answers placed around a spirit board at the prescribed head angles. It plays
named sound slots, saves each session on the device, and shows a simple progress
chart. It is entertainment that can complement a physiotherapist's program. It
is never a medical device, and the physiotherapist's prescription and judgment
always come first.

The Recipe format defined here is the contract with the game-forge: the forge
writes `recipe.json`, the runtime reads it. Both validate with the same module.

This spec builds on the head-motion module (`skeleton/src/pose/`). It changes
that module in only two places, both bug fixes found by playing the first look
(Requirement 14), delivered as a patch for the merge.

Revision 2 (after playing the first look): the look moved from cute-spooky to
a realistic, eerie séance for adults; the screen became a stack of layers that
shift with the head; a live angle readout was added; and three defects were
fixed: mirrored movement, an oversensitive slow-down pause, and a warm-up that
could not be completed with the mouse or keys.

Revision 3: the look changed again, from the eerie séance to a calm, clean,
modern web app around an isometric village diorama at dusk (the scene
branch's cut layers), with a rounded bottom sheet, one amber accent, focus by
light, and a thinking orb from the MIT `thinking-orbs` library for waiting
moments. Requirements 8 and 15 are replaced, and 17 and 18 are added.

## Glossary

- **Runtime**: the player in `skeleton/src/runtime/` plus its browser shell in
  `skeleton/player/`.
- **Game_Folder**: a directory holding `recipe.json` and every image and audio
  file the recipe references, addressed by paths relative to the folder.
- **Recipe**: the parsed content of `recipe.json`.
- **Recipe_Schema**: the rules in `validateRecipe` (`recipe.ts`), the single
  definition of the format.
- **Movement**: one prescribed exercise: id, axis (yaw, pitch or roll), angle in
  degrees, reps.
- **Option**: one answer of a question. It is bound to a Movement and a
  direction (negative or positive sign on that axis).
- **Line**: a line of the ghost's text plus an optional audio file path.
- **Head_Motion_Engine**: `HeadMotionEngine` from the head-motion module.
- **Safe_Range**: the calibrated per-axis range in degrees produced by the engine.
- **Target**: an answer position expressed in head angles in degrees.
- **Sound_Slot**: a named sound: `whisper`, `correct`, `wrong`, `edgeWarning`,
  and the question read aloud.
- **Session**: one play-through of a game.
- **Session_Record**: what is saved for a Session: date, reps, maximum angle per
  direction, answers.
- **Input_Source**: the mouse and arrow-key `PoseSource`, used when there is no
  camera.
- **Scene**: the village diorama as a stack of layers (base, board floor, four
  answer landmarks with lit versions, decorations), each with a box in percent
  of the scene, optionally in several lightings (dusk, night) that share one
  geometry.
- **Scene_Set**: the cut layers plus `scene.json` produced by
  `skeleton/scripts/cut_scene.py` on the scene branch.
- **Rest_Pose**: the head angles the camera reads while the player sits
  relaxed and looks at the middle of the board.
- **Readout**: the live display of the head angles, targets, best angles and
  reps in degrees.

## Requirements

### Requirement 1: Recipe Format

**User Story:** As the forge team, I want one documented recipe format, so that
generated games and the runtime agree.

#### Acceptance Criteria

1. THE Recipe_Schema SHALL define: schema version, title, theme variant, dwell
   time in seconds, 1 to 6 Movements (axis, angle in degrees, reps), questions,
   and optional language, intro and outro Lines, images, sounds and recorded
   conservative choices.
2. THE Recipe_Schema SHALL require each question to have a prompt Line, 2 to 4
   Options and exactly one correct Option id, and SHALL allow an optional hint
   Line and optional correct and wrong reaction Lines.
3. THE Recipe_Schema SHALL allow every Line to reference one audio file.
4. WHEN a question has two Options at the same axis and direction, or two
   Options with the same text, or an Option bound to an unknown Movement, THE
   Recipe_Schema SHALL reject the recipe.
5. THE Recipe_Schema SHALL reject any referenced path that is absolute, contains
   `..`, a backslash or a URL scheme, or has an extension that does not match
   its kind (image or audio).
6. THE Recipe_Schema SHALL reject unknown fields and SHALL report every problem
   with a JSON path and a plain message.
7. THE Recipe_Schema SHALL require each Movement angle to be at least 12 degrees
   and at most 60 degrees.
8. THE Runtime SHALL document the format in `skeleton/src/runtime/RECIPE.md`.

### Requirement 2: Loading and Asset Integrity

**User Story:** As a player, I want a game either to open completely or to tell
me what is wrong, so that I never meet a half-broken game.

#### Acceptance Criteria

1. WHEN the Runtime loads a Game_Folder, THE Runtime SHALL parse `recipe.json`
   and validate it against the Recipe_Schema before using any of it.
2. WHEN a Recipe references a file that does not exist in the Game_Folder, THE
   Runtime SHALL refuse to start the game and SHALL list every missing path.
3. FOR ALL recipes and all sets of available files, THE Runtime SHALL load the
   game if and only if every referenced path is in the set (the game never
   references a missing asset).
4. WHEN loading fails, THE Runtime SHALL show a message in the ghost's voice that names what is
   wrong and says what to do next.
5. IF a Line has no audio file, THEN THE Runtime SHALL NOT treat it as a missing
   asset.
6. WHEN an image slot is absent from the Recipe, THE Runtime SHALL use the art
   bundled with the player for that slot.

### Requirement 3: Calibration and Board Layout

**User Story:** As a physiotherapist, I want the game to stay inside the range I
prescribed, so that the patient only moves where it is comfortable.

#### Acceptance Criteria

1. WHEN a game starts, THE Runtime SHALL run the engine calibration with the
   per-axis maximum taken from the largest Movement angle on that axis, and 0
   for axes that have no Movement.
2. WHILE calibrating, THE Runtime SHALL guide the player through each axis
   direction the questions use, one gentle step at a time, in the ghost's
   voice. A step SHALL end after at most 8 seconds, or after at least 1.5
   seconds once the prescribed angle has been held for 0.6 seconds.
9. WHEN a camera game starts, THE Runtime SHALL measure the Rest_Pose while the
   player holds still for 1.2 seconds and SHALL treat it as neutral, limited to
   12 degrees per axis and blended in at no more than 10 degrees per second.
   IF no steady Rest_Pose is found within 9 seconds, THEN THE Runtime SHALL
   continue with the camera's own zero.
3. WHEN calibration finishes, THE Runtime SHALL place every Target through the
   engine's placement function so that no Target lies beyond the Safe_Range.
4. THE Runtime SHALL place each Target at no more than 80 percent of the Safe_Range
   edge on its side, no more than the prescribed angle, and exactly where the
   engine's own placement (with its edge margin) puts it.
5. WHEN a calibrated side that a question needs is smaller than 12 degrees, or
   its placed Target would be under 8 degrees, THE Runtime SHALL NOT place a
   Target there, SHALL say so in the ghost's voice, and SHALL offer to
   repeat the warm-up.
6. THE Runtime SHALL size each Target's activation zone so that the neutral pose
   (0 degrees) is never inside any zone.
7. THE Runtime SHALL draw the answers at the Scene's answer spots, and SHALL move
   the planchette so that it reaches an answer spot exactly when the head is at
   that answer's Target.
8. THE Runtime SHALL express all targeting, scoring and safety logic in degrees,
   and use pixels only to draw.

### Requirement 4: Question Flow

**User Story:** As a patient, I want to answer by moving my head and holding
still, so that the exercise feels like a game.

#### Acceptance Criteria

1. WHEN a question is shown, THE Runtime SHALL show its prompt in large text, show
   its 2 to 4 answers as cards with direction cues, label each answer's landmark,
   and read the prompt aloud.
2. WHILE the head is inside an answer zone, THE Runtime SHALL fill a dwell ring
   around the planchette, driven by the engine's dwell progress, and highlight
   that answer.
3. WHEN the engine selects an answer, THE Runtime SHALL count one rep, show whether
   it was the correct answer, play the matching Sound_Slot, and have the ghost
   react with a line that says what comes next.
4. WHEN an answer is wrong, THE Runtime SHALL frame it gently, show the correct
   answer, and move on.
5. WHEN a question has been answered, THE Runtime SHALL wait until the head is back
   near neutral for 700 ms before it shows the next question.
6. WHEN the last question has been answered, THE Runtime SHALL show a summary
   with the reps done and the progress chart.

### Requirement 5: Safety Behaviour

**User Story:** As a patient, I want the game to slow down when I move too fast
or too far, so that I am never pushed.

#### Acceptance Criteria

1. WHEN the engine reports a pause, THE Runtime SHALL freeze the planchette, stop
   the whisper, clear the dwell ring, and show a message in the ghost's voice with the next step
   (the Runtime SHALL NOT frame a pause as the player's failure).
2. WHEN the engine reports a resume, THE Runtime SHALL hide the pause message and
   continue the same question.
3. WHEN the engine reports an edge warning, THE Runtime SHALL make the planchette
   glow gently and have the ghost ask the player to come back toward the middle,
   using the soft `edgeWarning` slot, with no flashing and no sudden sound.
4. WHEN head-pose data is missing or unreliable, THE Runtime SHALL stay paused and
   SHALL NOT select any answer.
5. THE Runtime SHALL keep a Pause control and a Quit control reachable at all
   times during play.
6. WHEN the player chooses Pause, THE Runtime SHALL pause through the engine and
   SHALL resume only when the player chooses Resume.
7. THE Runtime SHALL NOT widen the Safe_Range or place any Target outside it.

### Requirement 6: Sound Slots and Speech Fallback

**User Story:** As a player, I want gentle sounds that help me aim, so that I can
play without staring at the screen.

#### Acceptance Criteria

1. THE Runtime SHALL provide the Sound_Slots `whisper`, `correct`, `wrong` and
   `edgeWarning`, and SHALL read each question prompt aloud.
2. WHILE a question is active and the game is not paused, THE Runtime SHALL play
   the `whisper` in a loop with a volume that rises smoothly as the head nears
   the closest answer, and is silent when it is far.
3. WHEN a Recipe supplies an audio file for a slot, THE Runtime SHALL play that
   file; WHEN it does not, THE Runtime SHALL play a built-in soft synthesized
   sound.
4. WHEN a Line has an audio file, THE Runtime SHALL play it; WHEN it has none, THE
   Runtime SHALL read the Line's text with the browser's speech synthesis in the
   Recipe's language; IF speech synthesis is unavailable, THEN THE Runtime SHALL
   show the text only.
5. THE Runtime SHALL fade every sound in and out, SHALL keep levels gentle, and
   SHALL start audio only after a player gesture.
6. THE Runtime SHALL offer a sound on/off control.

### Requirement 7: Session Storage and Progress

**User Story:** As a patient, I want to see that I keep showing up, so that I
stay motivated.

#### Acceptance Criteria

1. WHEN a Session ends, THE Runtime SHALL save a Session_Record in IndexedDB with
   the date, the number of reps, the maximum angle reached per direction (degrees),
   and the answers given.
2. THE Runtime SHALL record maximum angles only while play is active, and only from
   angles clamped to the Safe_Range.
3. THE Runtime SHALL store sessions only on the device and SHALL NOT send them anywhere.
4. THE Runtime SHALL show a simple chart of reps and of the largest angle per
   session, labelled "progress indicator, not a clinical measurement".
5. IF IndexedDB is unavailable, THEN THE Runtime SHALL keep playing, SHALL say that
   progress could not be saved, and SHALL NOT lose the current summary.
6. THE Runtime SHALL NOT describe the chart as treatment, rehabilitation, assessment
   or a measurement of any condition.

### Requirement 8: Look and Feel

**User Story:** As an adult doing my neck exercises, I want a calm, clean and
premium game, Halloween without scares, that I can read from a metre away.

#### Acceptance Criteria

1. THE Runtime SHALL show a quiet dark page with the isometric village diorama
   in the middle and generous empty space around it.
2. THE Runtime SHALL show the question and its answers in a rounded bottom sheet,
   in a crisp sans-serif typeface, using one accent colour (candle amber) on
   neutral dark surfaces.
3. THE Runtime SHALL draw every letter and number as text in the UI and SHALL NOT
   rely on text inside images.
4. THE Runtime SHALL show the question and the answers in large high-contrast text
   on the sheet, scaling with the viewport.
5. THE Runtime SHALL animate only slowly (no flashing, no sudden motion or sound, no
   jump scares), SHALL show no gore or harm imagery, and SHALL switch decorative
   animation and parallax off for players who prefer reduced motion.
6. THE Runtime SHALL support three theme variants (classic, kids, midnight) that
   change the page colours around the same scene.
7. THE Runtime SHALL keep the note "Not a substitute for your physiotherapist."
   visible on every screen.
8. THE Runtime SHALL show a plain-language disclaimer on the start screen that the game
   is entertainment that can complement a physiotherapist's program, and that the
   physiotherapist's prescription and judgment come first.
9. THE Runtime's lines SHALL follow `.kiro/steering/ux-voice.md`: calm, mysterious,
   dry-witted, kind, and each one saying what to do next.

### Requirement 9: Input Without a Camera

**User Story:** As a developer or a judge, I want to click through the game without a
camera, so that I can see all of it.

#### Acceptance Criteria

1. THE Runtime SHALL offer a start choice between the camera and mouse or arrow keys.
2. WHEN the Input_Source is used, THE Runtime SHALL feed the engine head angles derived
   from the mouse position or the arrow keys (turn, nod) and Q and E (tilt).
3. THE Input_Source SHALL limit the speed of the virtual head so that a fast mouse move
   never looks like a jerky movement, and the engine's safety logic SHALL apply unchanged.
6. WHILE warming up with the Input_Source, THE Runtime SHALL move the virtual head
   through each warm-up movement by itself, so that the warm-up always completes
   and the first question is reached without a camera.
4. WHEN the player clicks an answer while using the Input_Source, THE Runtime SHALL glide
   the virtual head to that answer's Target and still require the dwell.
5. WHEN the camera cannot start, THE Runtime SHALL tell the player, in the ghost's voice,
   to allow the camera or to choose mouse or arrow keys.

### Requirement 10: Privacy

**User Story:** As a patient, I want my camera to stay private.

#### Acceptance Criteria

1. THE Runtime SHALL run head-pose estimation in the browser, and the face model and wasm
   SHALL be served from the app itself.
2. THE Runtime SHALL NOT upload, log or store camera frames or any video-derived data
   other than the angles in a Session_Record.
3. THE Runtime SHALL NOT contain or read any API key.

### Requirement 11: Demo Game

**User Story:** As a developer, I want a tiny built-in game, so that the whole thing runs
with no API key and no forge.

#### Acceptance Criteria

1. THE Runtime SHALL ship a demo Game_Folder with three static questions with 2, 3 and 4
   options, two Movements, a cover image and placeholder sounds; the rest of its art
   comes from the player's bundled images.
2. THE demo SHALL validate against the Recipe_Schema and SHALL have every referenced file.
3. THE demo SHALL use at least one audio file for a Line and at least one Line without
   audio, so both paths are exercised.

### Requirement 12: Property-Based Tests

**User Story:** As a developer, I want properties on the pure logic, so that bad
generated games and unsafe targets cannot slip through.

#### Acceptance Criteria

1. FOR ALL valid recipes, parsing the serialized recipe SHALL give an equal recipe, and
   serializing again SHALL give the same text (round trip).
2. FOR ALL recipes and file sets, loading SHALL succeed if and only if no referenced path
   is missing, and a failure SHALL list exactly the missing paths.
3. FOR ALL ranges and movements, every placed Target SHALL lie inside the Safe_Range, SHALL
   be at most 80 percent of the edge, and SHALL keep neutral outside its zone.
4. FOR ALL recorded poses, the recorded maximum angle per direction SHALL equal the largest
   clamped magnitude seen and SHALL never exceed the Safe_Range edge.
5. FOR ALL pointer positions and times, the Input_Source speed SHALL stay at or below its limit.
6. THE test suite SHALL run with no network and no browser.

### Requirement 13: Deployment

**User Story:** As the maintainer, I want to deploy to Vercel after the merge.

#### Acceptance Criteria

1. THE repository SHALL contain `vercel.json` that builds the player and serves its output.
2. THE build SHALL copy game folders from `apps/*` that contain a `recipe.json` into the
   output, together with a `games/index.json` list.
3. THE build SHALL include the MediaPipe wasm and the face model in the output.
4. THE Runtime SHALL NOT need any environment variable to run.

### Requirement 14: Head-Motion Fixes Found in Play

**User Story:** As a player, I want the planchette to follow my head the right way
and the game to slow me down only when I really move fast.

#### Acceptance Criteria

1. WHEN the player turns their head to their own right, THE camera adapter SHALL
   report positive yaw, and WHEN they tilt toward their right shoulder, positive roll,
   as defined in `skeleton/src/angles.ts` (the camera image is not mirrored).
2. WHEN the engine receives the same pose sample more than once (it ticks faster
   than the camera delivers frames), THE smoothing SHALL return its previous output
   and SHALL NOT reset to the raw value.
3. FOR ALL gentle head movement (peak speed about 40 degrees per second) at camera
   rate with up to 3.5 degrees of landmark noise, THE engine SHALL NOT pause; a 30
   degree snap SHALL still pause.
4. THE fixes SHALL be delivered as `.kiro/specs/game-runtime/head-motion-fixes.patch`
   against the head-motion module, and guarded by `engine-guards.test.ts`.

### Requirement 15: Layered Village Scene and Parallax

**User Story:** As a player, I want the small village to feel three-dimensional and
to answer my head.

#### Acceptance Criteria

1. THE Runtime SHALL build the scene from a Scene_Set (`scene.json` from
   `cut_scene.py`): the base, then the pieces in `z` order, each placed by its box in
   percent of the scene.
2. WHEN `skeleton/assets/village-layers/scene.json` exists, THE Runtime SHALL use it;
   otherwise THE Runtime SHALL use the preview snapshot shipped with the player; WHEN
   no valid set is available, or the game sets its own `board` image, THE Runtime
   SHALL lay that board down in isometric view as a fallback.
3. WHEN the set has lighting variants, THE Runtime SHALL show the default lighting
   (dusk) for the warm-up and the end and the second (night) for the questions,
   crossfading slowly.
4. THE Runtime SHALL draw the planchette itself on the board floor, moving from the
   board centre toward each answer's landmark, and SHALL never draw it off the floor.
5. WHILE playing, THE Runtime SHALL tilt and shift the whole diorama as one rigid
   object, by at most 2.5 degrees and 1.2 percent of the scene width, with the
   backdrop moving the opposite way, driven by the head angle clamped to the
   Safe_Range; parallax SHALL freeze during a pause and SHALL NOT affect targeting
   or scoring.
6. THE Runtime SHALL keep decorative layers from receiving clicks.

### Requirement 16: Live Angle Readout

**User Story:** As a patient, I want to see my movement in degrees while I play,
so that the game also feels like my exercise programme.

#### Acceptance Criteria

1. WHILE playing, THE Runtime SHALL show for each prescribed axis: the current head
   angle in whole degrees with its direction in words, the target angle of the
   current question, the best angle reached this session in each direction, and the
   reps done against the prescribed reps.
2. THE Runtime SHALL show the same values on a small gauge per axis (calibrated
   range, targets, best, current).
3. THE Runtime SHALL compute the Readout only from angles clamped to the Safe_Range,
   SHALL count best angles from the first question on (not the warm-up), and SHALL
   freeze it during a pause.
4. WHEN the session ends, THE Runtime SHALL show the same values in the summary, and
   SHALL save the per-movement prescription and reps done in the Session_Record.
5. THE Runtime SHALL lay out the Readout as part of the scene (beside the board on
   wide screens, under it on narrow ones), in large readable text, labelled as a
   progress indicator and not a clinical measurement in the summary.

### Requirement 17: Focus by Light

**User Story:** As a player, I want the answer I am heading for to stand out, so
that I know what the board thinks I am choosing.

#### Acceptance Criteria

1. WHILE a question is shown, THE Runtime SHALL compute, from head angles in degrees,
   how far the head has come from the middle toward each answer's Target (0 at the
   middle, 1 inside its zone).
2. WHEN that progress for one answer passes one third, THE Runtime SHALL light that
   answer's card, its landmark (its lit layer) and its label in amber, in proportion
   to the progress, and SHALL dim the rest of the scene and the other cards a little.
3. WHILE the head is at the middle, THE Runtime SHALL light no answer.
4. WHILE the head is inside an answer's zone, THE Runtime SHALL show the dwell
   progress as an amber line running around that answer's card and as the ring
   around the planchette.
5. THE whisper's volume SHALL follow the same progress.

### Requirement 18: Waiting Moments

**User Story:** As a player, I want calm feedback while the game is busy, so that I
know it has not stalled.

#### Acceptance Criteria

1. WHILE the camera is starting, the warm-up is learning the range, or the game waits
   for the head to return to the middle before the next question, THE Runtime SHALL
   show a small thinking orb tinted amber with a short label saying what is happening.
2. THE Runtime SHALL draw the orb with the MIT `thinking-orbs` library's framework-free
   canvas engine and SHALL NOT add React or another UI framework to the player.
3. WHEN the player prefers reduced motion, THE Runtime SHALL show the orb as one still
   frame.
4. THE Runtime SHALL credit the library in the README and in `THIRD_PARTY_NOTICES.md`,
   and SHALL use nothing under the Libraries.dev Model License.
