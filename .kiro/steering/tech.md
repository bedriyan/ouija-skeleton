---
description: Stack, units, on-device privacy, and key handling rules
alwaysApply: true
---

# Tech

## Stack

- **TypeScript** everywhere, strict mode, no `any` at trust boundaries.
- **Vite** for dev server and builds.
- **Vitest** for tests, **fast-check** for property-based tests of anything
  numeric or generative (angle math, game generation, target selection).
- npm workspaces: the engine in `skeleton/`, generated games in `apps/*`.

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

## Keys and secrets

- API keys only in the **serverless function** (e.g. Netlify/Vercel function
  under `skeleton/server/` or the generated app's `api/`), read from
  environment variables. Keys are never shipped to the client bundle, never
  inlined, and never committed.
- `.env` is gitignored. If a key is ever needed client-side through a
  function, the client calls the function; it never sees the key.
