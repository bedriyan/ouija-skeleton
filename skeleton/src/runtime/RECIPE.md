# The recipe format (schema version 1)

A game is a self-contained folder. The game-forge writes it; the runtime
(the player in `skeleton/player/`) loads and plays it.

```
<game>/
├── recipe.json      required, this format
├── images/...       optional, any path inside the folder
└── audio/...        optional, any path inside the folder
```

The single definition of the format is
[`recipe.ts`](./recipe.ts): its types, and `validateRecipe`, which is the
schema. The runtime validates every game with it when the game loads, and
the forge validates with the same function before writing. If this document
and `recipe.ts` ever disagree, `recipe.ts` wins.

Games are entertainment that can complement a physiotherapist's program.
The physiotherapist's prescription and judgment always come first.

## Loading rules

1. `recipe.json` is parsed and validated. Any problem stops the game, and the
   player is shown each problem with its JSON path.
2. Every file the recipe references is checked. If one is missing, the game
   does not start and the player sees the missing paths
   (`collectAssetRefs`, `missingAssets`).
3. A line without `audio` is not missing anything: the runtime reads its text
   with the browser's speech synthesis. A missing image or sound slot falls
   back to the art and soft sounds bundled with the player.

Serialization is canonical: `serializeRecipe(recipe)` is 2-space JSON plus a
final newline, with keys in the order below. For any valid recipe,
`parseRecipe(serializeRecipe(r))` gives back `r`, and serializing again gives
the same text (tested as a property).

## Top level

| Field | Type | Required | Rules |
| --- | --- | --- | --- |
| `schemaVersion` | `1` | yes | Exactly `1`. |
| `title` | string | yes | 1 to 80 characters. Drawn by the UI. |
| `language` | string | no | BCP-47 tag (`en`, `tr`, `pt-BR`). Voice for speech synthesis. Default `en`. |
| `theme` | `{ variant }` | yes | `variant`: `classic`, `kids` or `midnight`. Adjusts the page colours around the same village scene. |
| `dwellSeconds` | number | yes | 0.5 to 10. How long the head must stay on an answer to choose it. One value per game. |
| `movements` | Movement[] | yes | 1 to 6. |
| `questions` | Question[] | yes | 1 to 100. |
| `intro` | Line | no | Read aloud as the warm-up starts. |
| `outro` | Line | no | Shown and read at the end. |
| `images` | Images | no | See below. |
| `sounds` | Sounds | no | See below. |
| `conservativeChoices` | string[] | no | Up to 50 strings, each up to 400 characters. Every conservative interpretation the forge made of an ambiguous prescription. Shown on the start screen. |

Unknown fields anywhere are rejected.

## Movement

```json
{ "id": "turn", "axis": "yaw", "angleDeg": 25, "reps": 6 }
```

| Field | Rules |
| --- | --- |
| `id` | 1 to 40 characters: letters, digits, `-`, `_`; starts with a letter or digit. Unique among movements. |
| `axis` | `yaw` (turn), `pitch` (nod) or `roll` (tilt). |
| `angleDeg` | 12 to 60. The prescribed angle, a magnitude in degrees. |
| `reps` | Whole number, 1 to 100. The prescribed reps, shown against what was done. |

The prescribed angle is an upper bound, never a demand. The runtime caps the
calibration at the largest `angleDeg` per axis; axes with no movement are capped at 0.
Each target then sits at the smallest of:

- the prescribed angle,
- 80 percent of the calibrated range on that side,
- where the engine's own margin puts it (`placeTarget` with twice the
  edge-band fraction, so holds stay out of the edge-warning band).

A side that ends up under 8 degrees is not used, and the player is asked to
repeat the warm-up. An angle under 12 degrees is rejected by the schema
rather than rounded up. The forge leaves such a movement out and records why
in `conservativeChoices`.

Each answer selected counts as one rep of its movement. `reps` does not
change the length of the game.

## Question

```json
{
  "id": "q1",
  "prompt": { "text": "Which writer gave us the raven?", "audio": "audio/q1.wav" },
  "hint": { "text": "He also wrote of a heart beneath the floorboards." },
  "options": [
    { "id": "poe", "text": "Edgar Allan Poe", "movement": "turn", "direction": "negative" },
    { "id": "shelley", "text": "Mary Shelley", "movement": "turn", "direction": "positive" }
  ],
  "answer": "poe",
  "onCorrect": { "text": "Correct. Return to the middle." },
  "onWrong": { "text": "Not that one. Return to the middle." }
}
```

| Field | Rules |
| --- | --- |
| `id` | Id rules as above. Unique among questions. |
| `prompt` | Line. Shown in large text and read aloud. |
| `hint` | Optional Line. Shown as the ghost's line while the question is up. |
| `options` | 2 to 4 options. |
| `answer` | The `id` of exactly one option. |
| `onCorrect`, `onWrong` | Optional Lines. Without them the runtime uses its own lines. |

### Option

| Field | Rules |
| --- | --- |
| `id` | Id rules. Unique within the question. |
| `text` | 1 to 40 characters. Drawn by the UI, never part of an image. Unique within the question, ignoring case. |
| `movement` | The `id` of a movement. |
| `direction` | `negative` or `positive`: which way along that movement's axis. |

Options bind to a movement and a direction, never to coordinates. The
runtime turns them into angles after calibration, so a recipe cannot place a
target beyond the player's range. Two options of a question may not share an
axis and direction.

Sign conventions come from `skeleton/src/angles.ts`. Left and right are the
player's own:

| Axis | `negative` | `positive` | Board spot |
| --- | --- | --- | --- |
| `yaw` | turn left | turn right | left, right |
| `pitch` | chin down | chin up | bottom, top |
| `roll` | tilt toward the left shoulder | tilt toward the right shoulder | drawn on the diagonal |

The scene has four answer spots (left, right, top, bottom). A yaw plus pitch
game fills them exactly. Roll options still work, but sit between the spots.

## Line

```json
{ "text": "Return to the middle.", "audio": "audio/rest.wav" }
```

`text` has 1 to 200 characters. `audio` is optional; without it the line is
read with speech synthesis in the recipe's `language`. Lines follow
`.kiro/steering/ux-voice.md`: eerie, dry-witted and kind, and every line
says what to do next.

## Images

All optional. The format accepts these slots; what the current player does
with them:

| Slot | Current player |
| --- | --- |
| `board` | Replaces the village with this board, laid down in isometric view (the fallback scene). |
| `cover` | Accepted, not shown. |
| `planchette`, `ghostCalm`, `ghostHappy`, `ghostOops`, `ghostSlow` | Accepted, not shown (the planchette is drawn by the UI). |

Without `board`, the game plays on the village diorama, which is one master
image cut into layers and not part of the game folder. Images must be
`.png`, `.jpg`, `.jpeg` or `.webp` and contain no text.

## Sounds

All optional. A missing slot plays a built-in soft synthesized sound.

| Slot | Plays |
| --- | --- |
| `whisper` | A loop that grows louder as the head nears the closest answer. |
| `correct` | Once, when the correct answer is chosen. |
| `wrong` | Once, when another answer is chosen. Gentle, never a buzzer. |
| `edgeWarning` | Once, as the head nears the calibrated limit. Soft, never startling. |

Sounds must be `.mp3`, `.wav`, `.ogg` or `.m4a`. The runtime fades every sound
in, but files should still start and end quietly.

## Paths

Every path is relative to the game folder. It may not:

- start with `/`,
- contain `\`, `:` (so no URLs or drive letters), `?` or `#`,
- contain an empty, `.` or `..` segment,
- contain control characters,
- be longer than 200 characters.

## Example

See the demo game:
[`skeleton/player/public/games/demo/recipe.json`](../../player/public/games/demo/recipe.json).
