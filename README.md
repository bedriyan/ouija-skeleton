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

MIT licensed. Not a medical device, and not a replacement for a
physiotherapist.
