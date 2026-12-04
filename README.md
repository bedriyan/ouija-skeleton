# Ouija Skeleton

Kiroween 2026 entry, Skeleton Crew category.

A Halloween Ouija spirit-board game generator, played with head movements
through the webcam. A physiotherapist writes a neck-exercise prescription in
plain words plus the patient's interests, and the skeleton in `/skeleton`
generates a complete little trivia game in which answering questions means
doing the prescribed head movements, never beyond the patient's safe range.

## Layout

- `skeleton/` — the game-generation engine
- `apps/neck-quiz/` — generated game (adults, general trivia)
- `apps/kids-true-false/` — generated game (kids, true/false)

Games are played in the browser; camera frames never leave the device.

## Status

Work in progress. See `.kiro/steering/` for product, tech, structure, safety,
and voice decisions.

## Development

```sh
npm install
npm test
```

## Game forge

`game-forge` turns a plain-language prescription into a finished game folder
(`recipe.json`, `audio/`, `images/`, `forge-log.json`, `DISCLAIMER.md`) that
the runtime plays offline. Games are made from the codebase, with
`npm run forge` or the Kiro "new game" hook. **The live site only plays
games: it has no create page, calls no API, and needs no key.**

```sh
npm run forge -- "neck rotation 30 degrees each side and gentle nods 15 degrees, 10 reps each, adult who likes world geography" --out apps/geography --questions 4 --own-art board
```

Options: `--questions N`, `--own-art board,cover,...`, `--provider local|gemini`,
`--env-file path` (gemini only), `--force`. Without `--out` the game goes to
`skeleton/scratch/game` (gitignored).

### Default: open-source models on your own machine

| Job | Command |
| --- | --- |
| Read the prescription, write questions, double-check each answer | `llm-gen` (Qwen3.5 9B) |
| Ghost voice, one emotion per line kind, same voice and seed throughout | `voice-gen` |
| "Does the clip say the right text?" | `voice-gen --transcribe` (Whisper) |
| A game's own image, only when asked for with `--own-art` | `flux-gen` |

The commands run one job at a time and wait their turn, so the forge uses
long timeouts (20 minutes for text and voice, 40 for an image) and prints
progress with elapsed time. Emotions: questions calm and mysterious, hints
gentle, "correct" warm, "wrong" teasing but kind. Set `FORGE_VOICE` to
describe a different voice.

By default a game **reuses the skeleton's shared scene art** (`skeleton/assets/`)
and paints nothing. Slots with no shared art are left out, and the player uses
its bundled art. Use `--own-art` for slots this game needs to paint itself.

### Checks, retries and the log

Every output is checked; a rejected one is regenerated up to three times, then
replaced by a safe default (a generic question, shared art, or no audio so the
player speaks the line itself). `forge-log.json` lists every rejection and why.

- **Questions:** exactly one correct answer, no duplicate options or
  questions, text within the format's limits, and a second `llm-gen` pass
  that solves the question without seeing the key and must pick exactly it.
- **Audio:** not silent, not too short, not cut off at the end, and
  `voice-gen --transcribe` must give back the intended text.
- **Images (own art only):** with local models the check only catches broken
  output (not a PNG, too small, blank). There is no vision model on this path,
  so clarity and style fit are not judged. `--provider gemini` has that judge.
- An angle below the game's 12 degree minimum is left out, never widened.

### Optional: Gemini

`--provider gemini` (or `FORGE_PROVIDER=gemini`) runs the same pipeline on
Gemini, called from the CLI with `GEMINI_API_KEY` from `.env`. It is not
deployed anywhere. The recipe format is the runtime's; see
`skeleton/src/forge/RECIPE-ALIGNMENT.md`.

## Disclaimer

The games are entertainment that can complement a physiotherapist's program.
They are not a medical device and do not diagnose, treat, or assess any
condition. The physiotherapist's prescription and judgment always come first.

MIT licensed. Not a medical device, and not a replacement for a
physiotherapist.
