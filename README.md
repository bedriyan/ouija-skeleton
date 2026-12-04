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
(`recipe.json`, `images/`, `audio/`, `forge-log.json`, `DISCLAIMER.md`) that
the runtime plays offline.

```sh
npm run forge -- "neck rotation about 30 degrees each side, 10 reps, 68-year-old woman who loves Ottoman history" --out apps/ottoman-quiz
```

Options: `--questions N`, `--env-file path`, `--gateway-url url`, `--force`.
Without `--out` the game goes to `skeleton/scratch/game` (gitignored).

- Gemini is reached only through the serverless function in
  `skeleton/server/` (deploy with `skeleton/server` as the Vercel root). It
  reads `GEMINI_API_KEY` from the environment. The CLI runs the same handler
  in-process and loads the key from `.env` (never printed, never committed).
  Set `FORGE_GATEWAY_TOKEN` on a deployed function to require a token.
- Every question, image and audio line is checked and regenerated up to three
  times, then replaced by a safe default (generic question, the player's
  bundled art, or the player's own speech synthesis). `forge-log.json` lists
  every rejection and why.
- An angle below the game's 12 degree minimum is left out, never widened.
- The recipe format is the runtime's. See
  `skeleton/src/forge/RECIPE-ALIGNMENT.md`.

Generated games make no API calls when played.

## Disclaimer

The games are entertainment that can complement a physiotherapist's program.
They are not a medical device and do not diagnose, treat, or assess any
condition. The physiotherapist's prescription and judgment always come first.

MIT licensed. Not a medical device, and not a replacement for a
physiotherapist.
