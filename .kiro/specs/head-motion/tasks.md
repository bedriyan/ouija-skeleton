# Implementation Plan: Head-Motion Module

## Overview

Build the head-motion core of the Ouija engine in `skeleton/src/pose/` as pure,
DOM-free TypeScript (strict mode), isolated from the browser via a
`PoseSource` port, then add the MediaPipe browser adapter, and verify with
fast-check property tests (Properties 1–7) and headless integration tests
driven by `FakePoseSource`. All logic is in head angles in degrees; sign
conventions live only in `skeleton/src/angles.ts`. Implementation order:
types/ports first, then smoothing → calibration → targeting → dwell → jerk →
edge warning → watchdog/facade, wiring each into `HeadMotionEngine` as it
lands, with its property test written immediately after each module.

## Tasks

- [x] 1. Set up module structure, shared types, clock, and pose-source port
  - [x] 1.1 Create `skeleton/src/pose/types.ts`, `clock.ts`, and `pose-source.ts`
    - Create the directory `skeleton/src/pose/` (plus `pose/browser/`).
    - Define `PoseSample`, `SmoothedSample`, `HeadMotionEvent` (pause/resume/
      edge-warning/dwell-progress/target-selected/calibration-complete),
      `CalibrationResult`, `HeadMotionConfig`, `PerAxisMax` per the design's
      core-types section.
    - Define `MonotonicClock` in `clock.ts` with a system implementation;
      core code must never call `Date.now` directly.
    - Define the `PoseSource` interface (start/stop/latest/onSample) and
      `FakePoseSource` that replays scripted `PoseSample` arrays with
      controllable `faceSpread` and `reliable` flags.
    - Add `distanceFromSpread(spread)` helper: spreads outside [0.02, 0.35]
      yield the nominal distance; pure, in `pose-source.ts` or `types.ts`.
    - Re-export new public API from `skeleton/src/index.ts`; do not redefine
      `HeadAngles`/`SafeRange` — import from `../angles.js`.
    - _Requirements: 1.2, 5.2, 5.3, 10.1, 10.2, 10.4_

- [x] 2. Envelope-preserving smoothing
  - [x] 2.1 Implement `skeleton/src/pose/smoothing.ts`
    - One-euro filter per axis (`alpha = 1 / (1 + tau/te)`, cutoff scaled by
      `beta * |dx|`), time constant documented in the file header.
    - Maintain a trailing `windowMs` ring buffer of raw per-axis min/max;
      clamp the filtered value into `[rawMin, rawMax]` so output never leaves
      the raw-input envelope.
    - Pure functions: `createSmoothing(cfg)`, `smooth(s, raw)`,
      `resetSmoothing(s)`. No DOM, no clock (timestamps come from samples).
    - _Requirements: 2.1, 2.4_

  - [x] 2.2 Write property test for smoothing envelope
    - **Property 3: Smoothing never leaves the raw-input envelope**
    - Generators: `sampleStreamArb` (monotonic timestamps, arbitrary angles
      with large amplitude swings), plus a constant-stream case.
    - Assert each smoothed axis lies within the trailing-window raw min/max,
      and a constant input stream yields the constant.
    - **Validates: Requirements 2.1, 2.4**
    - File: `skeleton/src/pose/smoothing.test.ts`, fast-check, ≥ 100 runs,
      tagged `// Feature: head-motion, Property 3: ...`.

- [x] 3. Calibration state machine
  - [x] 3.1 Implement `skeleton/src/pose/calibration.ts`
    - `startCalibration(prescription?)`, `feedCalibration(st, s)`,
      `finishCalibration(st)` as pure functions.
    - Feed folds reliable samples into per-axis min/max envelopes.
    - Finish: include neutral (`min ≤ 0 ≤ max`), cap at prescription
      magnitudes choosing the more conservative value (record each capping in
      `conservativeChoices`), fall back to yaw ±20°/pitch ±15°/roll ±10° for
      axes with no usable samples (recorded in `fallbackAxes`), normalize
      `min ≤ max`.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 11.2_

  - [x] 3.2 Write property test for calibration conservatism
    - **Property 6: Calibration produces a conservative, neutral-inclusive range**
    - Generators: sample streams (including empty per-axis degenerate
      streams), optional prescriptions with varying magnitudes.
    - Assert `min ≤ 0 ≤ max`, `min ≤ max`, measured envelope ⊆ result,
      result ⊆ fallback range and ⊆ prescription-capped envelope,
      fallback axes flagged with the default range.
    - **Validates: Requirements 3.1–3.6, 11.2**
    - File: `skeleton/src/pose/calibration.test.ts`, ≥ 100 runs.

- [x] 4. Targeting, clamping, and distance handling
  - [x] 4.1 Implement `skeleton/src/pose/targeting.ts`
    - `TargetSpec`/`PlacedTarget` types; `placeTarget(spec, range)` routes
      through `clampToSafeRange` from `angles.ts`.
    - `angleToTarget(angles, targets)`: Chebyshev-style per-axis zone test
      within `zoneRadiusDeg`; depends only on `HeadAngles` and targets.
    - `insideActivationZone(angles, target)`; `canvasScaleForDistance(dist)`
      as a pure rendering-scale helper never used in selection.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 5.1, 5.3_

  - [x] 4.2 Write property test for target placement
    - **Property 1: Clamped targets never exceed the calibrated range**
    - Generators: `targetSpecArb` (angles unbounded, zone radius 2–20°),
      `safeRangeArb` (min ≤ 0 ≤ max per axis).
    - Assert every placed axis satisfies `range.min ≤ axis ≤ range.max`, and
      clamping is idempotent.
    - **Validates: Requirements 4.1, 4.2**
    - File: `skeleton/src/pose/targeting.test.ts`, ≥ 100 runs.

  - [x] 4.3 Write property test for distance invariance
    - **Property 2: Angle-to-target mapping is invariant under distance**
    - Assert `angleToTarget`'s dependency set excludes distance (pure
      signature check), and behavioral equality of selections when the same
      angle script is run with two extreme `faceSpread` values (deferred
      engine-level half to the integration test in 9.2; assert the pure
      function here).
    - **Validates: Requirements 5.1, 5.3**
    - File: `skeleton/src/pose/targeting.test.ts`.

- [x] 5. Dwell timer
  - [x] 5.1 Implement `skeleton/src/pose/dwell.ts`
    - `createDwell(dwellMs)`, `tickDwell(st, now, inZone, paused)` returning
      `DwellOutcome { fill, selected }`.
    - Accumulate only while `inZone && !paused`; `fill` clamped to [0, 1];
      zone exit resets; fire exactly once per episode when accumulated ≥
      `dwellMs`; disarm until exit + re-entry; all time from the injected
      clock.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 9.3_

  - [x] 5.2 Write property test for dwell firing
    - **Property 4: Dwell never fires early, and fires exactly once per episode**
    - Generators: `dwellEpisodeArb` (in-zone/out/pause tick sequences with
      monotonic `now`); independent oracle sums un-paused in-zone intervals.
    - **Validates: Requirements 6.1–6.5, 9.3**
    - File: `skeleton/src/pose/dwell.test.ts`, ≥ 100 runs.

- [x] 6. Jerk/velocity detector
  - [x] 6.1 Implement `skeleton/src/pose/jerk.ts`
    - `createJerk(cfg)`, `feedJerk(st, s)` returning
      `{ pause, resumeEligible }`.
    - Velocity per axis = Δangle/Δt (deg/s); jerk = Δvelocity/Δt (deg/s²);
      any axis over threshold → `pause: true`.
    - `resumeEligible` only when every axis is within 5° of neutral and
      velocity has been under threshold for ≥ 1000 ms of consecutive ticks;
      carry that slow-streak in `JerkState.slowForMs`.
    - _Requirements: 7.1, 7.2, 7.4, 7.5_

  - [x] 6.2 Write property test for jerk step-change coverage
    - **Property 5: The jerk detector never misses a step change above threshold**
    - Generate consecutive sample pairs with per-axis Δangle straddling the
      threshold at random Δt; assert pause fires exactly when
      Δangle > velocityDegPerSec × Δt; generate below-threshold streams and
      assert no spurious pauses; assert resume gating (5°, 1 s).
    - **Validates: Requirements 7.1, 7.2, 7.4**
    - File: `skeleton/src/pose/jerk.test.ts`, ≥ 100 runs.

- [x] 7. Edge warning
  - [x] 7.1 Implement `skeleton/src/pose/edge-warning.ts`
    - `edgeBands(range, fraction = 0.10)`, `inEdgeBand(angles, bands)`,
      `nextEdgeEvent(prev, current, paused)` — latched one-event-per-entry,
      suppressed while paused, payload only
      `{ axis, glow: true, ghostCue }`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [x] 7.2 Write property test for edge warnings
    - **Property 7: Edge warnings are correct, latched, and pause-suppressed**
    - Assert band membership matches the outer-10% definition exactly on
      generated ranges/angles; at most one event per continuous occupancy;
      none while paused.
    - **Validates: Requirements 8.1–8.4**
    - File: `skeleton/src/pose/edge-warning.test.ts`, ≥ 100 runs.

- [x] 8. HeadMotionEngine facade with staleness watchdog
  - [x] 8.1 Implement `skeleton/src/pose/head-motion.ts`
    - `HeadMotionEngine` facade per the design: `on`, `startCalibration`,
      `calibrationResult`, `setTargets`, `activeTargets`, `pause`, `quit`,
      `start`, `dispose`.
    - Engine tick at `config.tickHz` (≥ 20 Hz) via `setInterval` on the
      bootstrap side; the tick body is a pure `processTick(state, sample,
      now)` reducer composing smoothing → jerk → calibration fold →
      targeting/dwell → edge warning, emitting accumulated typed events.
    - Watchdog: if `now − latestSample.t > stalenessMs` or sample unreliable,
      emit pause with matching reason and freeze dwell, target motion, and
      scoring; ticks with no fresh sample are skipped, never interpolated.
    - Jerk pause and resume wiring: freeze play on `pause: true`; resume only
      when `resumeEligible` (near-neutral + 1 s slow). Pause events carry
      neutral reason codes with no failure language.
    - `start()` catches adapter rejection and emits `pause { reason:
      "no-camera" }`.
    - _Requirements: 1.3, 2.2, 2.3, 9.1, 9.2, 9.3, 7.1, 7.2, 7.3, 11.1_

- [x] 9. Checkpoint - Core complete, tests green
  - Ensure all tests pass (`npx vitest --run` in `skeleton/`), ask the user
    if questions arise.

- [x] 10. Headless integration tests with FakePoseSource
  - [x] 10.1 Write end-to-end engine integration test
    - Drive `HeadMotionEngine` with `FakePoseSource` scripted streams through
      calibration → target placement → dwell selection → jerk pause →
      resume, asserting event ordering and freeze behavior (dwell frozen and
      no scoring while paused).
    - Use the fake clock for staleness (exact 500 ms boundary), camera-denied
      pause path (source whose `start()` rejects), resume boundaries (exact
      1 s, exact 5°).
    - _Requirements: 1.3, 2.3, 3.1, 6.2, 7.1, 7.2, 9.1, 9.3_

  - [x] 10.2 Write distance-invariance integration test
    - Run the same angle script through the engine twice with two different
      `faceSpread` values; assert identical emitted selections and target
      identities; assert implausible spreads fall back to nominal distance
      without pausing.
    - **Validates: Requirements 5.1, 5.3** (completes Property 2's
      engine-level half)
    - _Requirements: 5.1, 5.3_

- [x] 11. MediaPipe browser adapter
  - [x] 11.1 Implement `skeleton/src/pose/browser/mediapipe-pose-source.ts`
    - Add `@mediapipe/tasks-vision` to `skeleton/package.json`.
    - `getUserMedia({ video })`; `FaceLandmarker.createFromOptions`,
      `runningMode: "VIDEO"`.
    - Per frame: roll from eye-line tilt, yaw from nose-to-eye asymmetry
      scaled by spread, pitch from nose vertical offset vs eye line, all
      normalized by `faceSpread` then mapped to degrees with a documented
      calibration constant; sign conventions follow `angles.ts`.
    - `faceSpread` = interocular distance / frame width; frames stay in the
      adapter closure; only `PoseSample` (angles, faceSpread, reliable)
      crosses the port. No key, no upload, no logging of frames.
    - _Requirements: 1.1, 1.2, 5.2, 10.2_

  - [x] 11.2 Write landmark-fixture example test for adapter math
    - Small hand-built landmark fixtures (face centered, turned left, tilted)
      asserting expected angle signs/magnitudes and the distance mapping;
      MediaPipe runtime itself is not exercised in CI (needs a camera).
    - _Requirements: 1.1, 5.2_

- [x] 12. Static purity checks and dev bootstrap
  - [x] 12.1 Add purity guard test and dev wiring
    - Test (or lint rule) asserting no core file under `src/pose/` excluding
      `browser/` imports DOM globals or `@mediapipe/tasks-vision`, and that
      sign conventions appear only in `angles.ts` (grep check).
    - Wire the engine into `skeleton/src/dev.ts` demo bootstrap: tick
      interval, calibration prompts via ghost cues, visible pause/quit
      control, disclaimer metadata per Requirement 11.1. (Dev server run
      manually by the user: `npm run dev`.)
    - _Requirements: 9.2, 10.1, 10.2, 10.4, 11.1_

- [x] 13. Final checkpoint - All tests and purity checks pass
  - Ensure all tests pass (`npx vitest --run`), the purity guard is green,
    and `tsc` strict build is clean; ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional (all are test sub-tasks) and can be
  skipped for a faster MVP, but Properties 1–7 are the primary verification
  layer of this safety-critical module and are strongly recommended.
- Each property test carries the tag
  `// Feature: head-motion, Property N: ...` and runs ≥ 100 fast-check
  iterations, per the design's testing strategy.
- All code is TypeScript strict; no `any` at trust boundaries; core has no
  DOM/browser/MediaPipe imports (guarded by task 12.1).
- Camera frames never leave the device; only derived, non-identifying
  events cross the `PoseSource` port.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "5.1"] },
    { "id": 5, "tasks": ["5.2", "6.1"] },
    { "id": 6, "tasks": ["6.2", "7.1"] },
    { "id": 7, "tasks": ["7.2", "8.1"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10.1", "10.2"] },
    { "id": 10, "tasks": ["11.1"] },
    { "id": 11, "tasks": ["11.2", "12.1"] },
    { "id": 12, "tasks": ["13"] }
  ]
}
```
