# Implementation Plan: Game Runtime

## Overview

Built on the first-look screen. Revision 2 tasks (from play-testing the first
look) are marked "rev 2". Each task names the requirements it covers.

## Tasks

- [x] 1. First look: board screen with the demo game, planchette, candles, fog, apparition, mouse and key fallback (commit "first look")
  - _Requirements: 8.1, 8.2, 8.3, 9.1, 9.2, 11.1_

- [x] 2. Recipe contract
  - [x] 2.1 `recipe.ts`: types, `validateRecipe`, `parseRecipe`, `serializeRecipe`, `collectAssetRefs`, `missingAssets`
    - _Requirements: 1.1 to 1.7_
  - [x] 2.2 `RECIPE.md` documenting every field, limit, sign convention and loading rule
    - _Requirements: 1.8_
  - [x] 2.3 Unit tests and generators; property: round trip; property: unsafe paths rejected
    - _Requirements: 1.4, 1.5, 1.6, 12.1_

- [x] 3. Game folder loading
  - [x] 3.1 `game-folder.ts`: `GameSource`, `loadGame`, `GameLoadError`, `describeLoadError`, http and memory sources
    - _Requirements: 2.1 to 2.6_
  - [x] 3.2 Property: loads iff no asset is missing, and `missing` is exact
    - _Requirements: 2.3, 12.2_

- [x] 4. Layout and safety geometry
  - [x] 4.1 `layout.ts`: targets, zones, prescription max, used sides, whisper level
    - _Requirements: 3.1, 3.3, 3.4, 3.6_
  - [x] 4.2 rev 2: placement identical to the engine (`placeTarget` with its margin), minimum 8° target, `rangeFitsRecipe`, side anchors so the planchette lands on the answer spot
    - _Requirements: 3.4, 3.5, 3.7_
  - [x] 4.3 Properties: inside range, ≤ 80 % of the edge, engine-identical, neutral outside every zone, planchette on target; lopsided-range example
    - _Requirements: 3.3 to 3.7, 12.3_

- [x] 5. Input source
  - [x] 5.1 `input-pose-source.ts` with speed limit
    - _Requirements: 9.2, 9.3, 9.4_
  - [x] 5.2 rev 2: guided mode so the warm-up demonstrates itself
    - _Requirements: 9.6_
  - [x] 5.3 Properties: step never exceeds the limit; pointer mapping within full scale; top speed under the jerk ceiling
    - _Requirements: 12.5_

- [x] 6. Sessions and progress
  - [x] 6.1 `session-record.ts`: recorder, store port, memory store; rev 2: per-movement reps and best angles
    - _Requirements: 7.1, 7.2, 16.4_
  - [x] 6.2 `session-store-idb.ts`
    - _Requirements: 7.1, 7.3, 7.5_
  - [x] 6.3 `chart.ts` with the required label
    - _Requirements: 7.4, 7.6_
  - [x] 6.4 Property: recorded max equals the largest clamped magnitude and stays within the range
    - _Requirements: 12.4_

- [x] 7. Sound
  - [x] 7.1 `sounds.ts` and `synth.ts`: slots, synthesized fallbacks, whisper gain, speech fallback, mute
    - _Requirements: 6.1 to 6.6_
  - [x] 7.2 `make-demo-audio.mjs` and the demo's placeholder sounds
    - _Requirements: 11.1, 11.3_

- [x] 8. Game session
  - [x] 8.1 `game-session.ts`: state machine, calibration, questions, pause and edge handling, recording
    - _Requirements: 3, 4, 5, 6.2, 7.1_
  - [x] 8.2 rev 2: rest-pose centring (`centering.ts`), reach-to-finish warm-up steps, engine targets as truth, intro line, parallax and readout feeds
    - _Requirements: 3.2, 3.9, 9.6, 15.5, 16.1, 16.3_
  - [x] 8.3 Integration tests: mouse play end to end, off-centre rest pose, jerk pause, too-small range, manual pause
    - _Requirements: 4, 5, 9.6, 12.6_

- [x] 9. Look, layers and readout (rev 2)
  - [x] 9.1 Rewrite `ux-voice.md` steering and the apparition's lines for adults: eerie, dry-witted, kind, always a next step
    - _Requirements: 8.9_
  - [x] 9.2 `scene.ts`: scene.json parser for the cut set, fallback scene, parallax shift; Vite serves and copies the set; tests against the cut_scene.py format and a parallax-bound property
    - _Requirements: 15.1, 15.2, 15.4_
  - [x] 9.3 `view.ts` and `styles.css`: layer stack, lit spots, smoke, moonlight, candles, apparition, parallax with a fixed board plane, label placement, reduced motion
    - _Requirements: 8.1 to 8.7, 15.3 to 15.6_
  - [x] 9.4 `hud.ts` and the readout in the scene, plus the summary table
    - _Requirements: 16.1 to 16.5_
  - [x] 9.5 Demo game rewritten for adults; art moved to `public/art/`
    - _Requirements: 11.1 to 11.3_
  - [x] 9.6 Commit "first look 2"

- [x] 10. Engine fixes found in play (rev 2)
  - [x] 10.1 Correct the yaw and roll sign in the camera adapter, and its fixture test
    - _Requirements: 14.1_
  - [x] 10.2 Smoothing: a repeated sample returns the previous output
    - _Requirements: 14.2_
  - [x] 10.3 `engine-guards.test.ts`, confirmed failing on the unpatched module; `head-motion-fixes.patch`
    - _Requirements: 14.3, 14.4_

- [x] 11. Deployment and docs
  - [x] 11.1 `vercel.json`; build copies `apps/*` games, the index, the wasm and the scene set
    - _Requirements: 13.1 to 13.4_
  - [x] 11.2 README section: run, build, deploy, recipe contract, disclaimer; `MERGE-NOTES.md`
    - _Requirements: 8.8_

- [x] 12. Final check
  - [x] 12.1 Typecheck, all tests, production build, browser checks; commit on `runtime`
    - _Requirements: 12.6_

- [x] 13. Calm village look (rev 3)
  - [x] 13.1 Rewrite `ux-voice.md` and `product.md` for the calm, clean, premium direction; ghost lines updated
    - _Requirements: 8.9_
  - [x] 13.2 `scene.ts`: lighting variants, board floor, planchette placement on the floor, isometric fallback, rigid diorama parallax, `lightingFor`; tests against the village cut format
    - _Requirements: 15.1 to 15.6_
  - [x] 13.3 Preview snapshot of the village cut in `player/public/scene/`; Vite prefers `skeleton/assets/village-layers/`
    - _Requirements: 15.2_
  - [x] 13.4 `view.ts` and `styles.css`: dark page, centred diorama, rounded bottom sheet with answer cards, landmark pills, readout card, sans-serif, one amber accent
    - _Requirements: 8.1 to 8.8, 16.5_
  - [x] 13.5 Focus by light: `focusOf` in `layout.ts`, `setFocus` in the session and view, dwell line on the held card; property tests
    - _Requirements: 17.1 to 17.5_
  - [x] 13.6 Waiting orb from `thinking-orbs/engine` (`player/orb.ts`), tinted amber; border-beam not used (React only)
    - _Requirements: 18.1 to 18.4_
  - [x] 13.7 Mouse play: pointer mapped to the scene, sheet and buttons ignored, auto-return to the middle after each answer
    - _Requirements: 9.2, 9.4_
  - [x] 13.8 README credits, `THIRD_PARTY_NOTICES.md`, `RECIPE.md` image slots; browser checks at three sizes
    - _Requirements: 18.4, 12.6_

