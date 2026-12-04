---
inclusion: always
---

# Tech

## Stack

- **TypeScript** everywhere, strict mode, no `any` at trust boundaries.
- **Vite** for dev server and builds.
- **Vitest** for tests, **fast-check** for property-based tests of anything
  numeric or generative (angle math, game generation, target selection).
- npm workspaces: the engine in `skeleton/`, generated games in `apps/*`.
- The player is built with `npm run build:player` and deployed as static files
  (Vercel). HTTPS is needed for the camera.

## Units and coordinates

- Work in **head angles in degrees** (yaw, pitch, roll), never in screen
  pixels. Pixel positions are a rendering detail of generated apps; all
  safety, targeting, and scoring logic is expressed in degrees.
- 0 degrees is the neutral head pose. Sign conventions live in
  `skeleton/src/angles.ts` and must not be redefined elsewhere.

## Privacy

- **Camera frames never leave the device.** All head-pose estimation runs
  locally in the browser. No frame, image, or derived video data is uploaded,
  logged, or sent anywhere.
- Only derived, non-identifying game events (score, question answered) may
  leave the page, and only if the generated app explicitly asks for it.

## Models, keys and secrets

- **Open-source models, run locally.** The game-forge (`skeleton/src/forge/`,
  `npm run forge`) writes games with local open-source models through the
  `llm-gen`, `voice-gen` and `flux-gen` commands on the author's machine. It
  needs no API key. Gemini is an optional, off-by-default provider
  (`--provider gemini`) for someone who prefers it.
- **The live site calls no model.** The player in `skeleton/player/` is static
  files: no serverless function, no API route, no key, no network call to any
  model. Nothing under `skeleton/src` outside the forge may import the forge or
  mention a key (a test enforces this).
- If the optional Gemini provider is used, `GEMINI_API_KEY` is read from the
  environment or a gitignored `.env`, only by the forge CLI. Keys are never
  shipped to a client bundle, never inlined, never committed, and never
  deployed.
- `.env` is gitignored and stays out of every commit and deployment.
