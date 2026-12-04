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

## Playing a game (the runtime)

```sh
npm install
npm run player          # then open the URL it prints
```

The start screen offers **Play with camera** or **Mouse or arrow keys**. With
the mouse or keys you can play the whole game without a camera: the warm-up
shows each movement by itself, then move the mouse (or use the arrow keys, Q
and E to tilt) toward an answer, or click it, and hold while the ring fills.
Escape pauses.

- `?game=<name>` picks a game. The default is the built-in demo
  (`skeleton/player/public/games/demo/`), which needs no API key. Any folder
  `apps/<name>/` with a `recipe.json` is served at `?game=<name>` and listed
  on the start screen.
- The recipe format, the contract with the game-forge, is documented in
  [`skeleton/src/runtime/RECIPE.md`](skeleton/src/runtime/RECIPE.md) and defined
  in `skeleton/src/runtime/recipe.ts`. Every game is validated when it loads,
  and a game that references a missing file does not start.
- Sessions are saved in the browser's IndexedDB on this device only, and shown
  as a progress indicator. They are not a clinical measurement.
- Head-pose estimation runs in the browser (MediaPipe, served from the app).
  Camera frames never leave the device.

The scene is the isometric village diorama from the scene branch, cut into
layers by `skeleton/scripts/cut_scene.py`. The player reads
`skeleton/assets/village-layers/scene.json` once the scene branch has cut it.
Until then it uses a preview snapshot in `skeleton/player/public/scene/`.

## Deploying (Vercel)

`vercel.json` at the repository root builds the player as a static site:
`npm ci`, then `npm run typecheck:player && npm run build:player`, publishing
`skeleton/player/dist`. The build copies the `apps/*` games, the games index, the
MediaPipe wasm and the scene set into the output. No environment variables are
needed to play. The forge's Gemini gateway is a separate Vercel project rooted at
`skeleton/server`, and it is only used when generating games.

The games are entertainment that can complement a physiotherapist's program.
They are not a medical device, and they do not diagnose, treat or assess any
condition. The physiotherapist's prescription and judgment always come first.

## Credits

- The waiting orb uses [thinking-orbs](https://github.com/Jakubantalik/Libraries.dev)
  from Libraries.dev by Jakub Antalik (MIT), through its framework-free canvas
  engine.
- Head-pose estimation uses Google MediaPipe (Apache-2.0).

Details and licence texts are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

MIT licensed.
