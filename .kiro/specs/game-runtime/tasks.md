# Implementation Plan: Game Runtime

## Overview

Tasks build on the first-look screen already committed on the `runtime` branch.
Each task names the requirements it covers.

## Tasks

- [x] 1. First look: board screen with the demo game, planchette, ghost, candles, fog, mouse and key fallback (committed as "first look")
  - _Requirements: 8.1, 8.2, 8.3, 9.1, 9.2, 11.1_

- [x] 2. Recipe contract
  - [x] 2.1 `recipe.ts`: types, `validateRecipe`, `parseRecipe`, `serializeRecipe`, `collectAssetRefs`, `missingAssets`
    - _Requirements: 1.1 to 1.7_
  - [ ] 2.2 `RECIPE.md` documenting every field, limit and sign convention
    - _Requirements: 1.8_
  - [ ] 2.3 Unit tests and generators (`recipe-generators.ts`); property: round trip; property: unsafe paths rejected
    - _Requirements: 1.4, 1.5, 1.6, 12.1_

- [ ] 3. Game folder loading
  - [ ] 3.1 `game-folder.ts`: `GameSource`, `loadGame`, `GameLoadError`, `describeLoadError`, http and memory sources
    - _Requirements: 2.1 to 2.6_
  - [ ] 3.2 Property: loads iff no asset is missing, and `missing` is exact
    - _Requirements: 2.3, 12.2_

- [ ] 4. Layout and safety geometry
  - [x] 4.1 `layout.ts`: board points, option targets, zones, prescription max, used sides, whisper level
    - _Requirements: 3.1, 3.3, 3.4, 3.6, 3.7_
  - [ ] 4.2 Properties: targets inside range, at most 80 percent of the edge, neutral outside zone; unusable sides give no target
    - _Requirements: 3.3 to 3.6, 12.3_

- [ ] 5. Input source
  - [x] 5.1 `input-pose-source.ts` with speed limit
    - _Requirements: 9.2, 9.3, 9.4_
  - [ ] 5.2 Properties: step never exceeds the limit; pointer mapping stays within full scale
    - _Requirements: 12.5_

- [ ] 6. Sessions and progress
  - [ ] 6.1 `session-record.ts`: `SessionRecorder`, `SessionStore`, memory store
    - _Requirements: 7.1, 7.2_
  - [ ] 6.2 `session-store-idb.ts`: IndexedDB store
    - _Requirements: 7.1, 7.3, 7.5_
  - [ ] 6.3 `chart.ts`: model and SVG with the required label
    - _Requirements: 7.4, 7.6_
  - [ ] 6.4 Properties: recorded max equals the largest clamped magnitude and stays within the range
    - _Requirements: 12.4_

- [ ] 7. Sound
  - [ ] 7.1 `sounds.ts`: `SoundPort`, WebAudio slots, synthesized fallbacks, whisper gain, speech fallback, mute
    - _Requirements: 6.1 to 6.6_
  - [ ] 7.2 `skeleton/scripts/make-demo-audio.mjs` and the demo's placeholder sounds
    - _Requirements: 11.1, 11.3_

- [ ] 8. Game session
  - [ ] 8.1 `game-session.ts`: state machine, calibration steps, question flow, pause and edge handling, recording
    - _Requirements: 3.1 to 3.5, 4.1 to 4.6, 5.1 to 5.7, 6.2, 7.1_
  - [ ] 8.2 Integration test with `FakePoseSource` and `FakeClock`: full flow, jerk pause blocks selection, too-small calibration, manual pause
    - _Requirements: 4, 5, 12.6_

- [ ] 9. Player shell
  - [ ] 9.1 Rewrite `main.ts` on `loadGame` and `GameSession`; start panel with game choice, camera or mouse, "My progress"; pause, quit and sound controls; `view.ts` panels (pause, retry, summary with chart, load error)
    - _Requirements: 2.4, 4.6, 5.5, 5.6, 6.6, 7.4, 7.5, 8, 9.1, 9.5_
  - [ ] 9.2 Demo game updated: placeholder sounds and one line with audio; test that it validates and has every file
    - _Requirements: 11.1 to 11.3_

- [ ] 10. Deployment and docs
  - [ ] 10.1 `vercel.json`; build copies `apps/*` games, index and wasm
    - _Requirements: 13.1 to 13.4_
  - [ ] 10.2 README section: run, build, recipe contract link, disclaimer
    - _Requirements: 8.8_

- [ ] 11. Final check
  - [ ] 11.1 Typecheck, all tests, production build; commit on `runtime`
    - _Requirements: 12.6_
