# Design Document: Head-Motion Module

## Overview

The head-motion module is the safety-critical core of the Ouija engine. It
turns a stream of raw head-pose samples into: a calibrated safe range,
targets clamped inside that range, dwell-based selections, jerk/velocity
pauses, edge warnings, and staleness pauses. All of it is expressed in
head angles in degrees, never pixels.

The design splits the module into a **pure core** (`skeleton/src/pose/`)
with no DOM, browser, or MediaPipe dependencies, and a **thin browser
adapter** (`skeleton/src/pose/browser/`) that owns the camera and
MediaPipe Face Landmarker. Games consume the core through a small
imperative facade (`HeadMotionEngine`) plus a typed event emitter; they
never see the adapter's internals.

Key decisions, with rationale:

- **Port/adapter for pose.** The core defines a `PoseSource` interface;
  the MediaPipe implementation is one file. This keeps the core
  testable headlessly under Vitest with fast-check (Requirement 10).
- **Envelope-preserving smoothing.** A one-euro filter tuned for
  low-latency head tracking, with output clamped to the min/max of raw
  inputs seen over the current smoothing window. The clamp guarantees
  requirement 2.4 (smoothing never extrapolates) as a structural
  property rather than a tuning hope.
- **Angle-only target identity.** `angleToTarget` is a function of
  `HeadAngles` alone. Distance feeds only the rendering scale the adapter
  computes for the canvas, so requirement 5.1 ("same angle → same target
  at any distance") holds by construction.
- **Monotonic clock injection.** Dwell timing, staleness windows, and
  the 1-second resume window all read an injected `now()` clock, so
  tests drive them deterministically with a fake clock.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (adapter only)"]
    Cam[getUserMedia] --> MP[MediaPipe Face Landmarker]
    MP --> PS[MediaPipePoseSource<br/>adapter]
  end
  PS -- PoseSample + distance --> Tick[Engine tick<br/>20-30 Hz]
  Tick --> SM[Smoothing]
  SM --> CORE
  subgraph CORE["Pure core (skeleton/src/pose/)"]
    SM[smoothing.ts] --> CAL[calibration.ts]
    SM --> JK[jerk.ts]
    SM --> TG[targeting.ts]
    CAL -- SafeRange --> TG
    SM --> DW[dwell.ts]
    TG -- activation zones --> DW
    SM --> EW[edge-warning band]
    SM -- staleness watchdog --> ALLPAUSE[Pause events]
  end
  CORE -- typed events --> GAME[Generated game app<br/>apps/*]
  GAME -- render, pixels are its own detail --> UI[Canvas / DOM]
  GAME -- pause/quit command --> CORE
```

Control flow per engine tick:

1. The tick reads the most recent `PoseSample` (or marks stale if older
   than 500 ms and pauses).
2. The smoother produces a `SmoothedSample`.
3. The jerk detector runs on consecutive smoothed samples; on breach it
   raises a pause and freeze.
4. Calibration (if active) folds the sample into the running envelope.
5. Targeting evaluates the sample against active targets; the dwell
   timer accumulates or resets.
6. Edge-warning band check emits/suppresses warning events.
7. Events accumulated during the tick are emitted to the game.

## Components and Interfaces

### File plan

```
skeleton/src/pose/
├── types.ts          # PoseSample, SmoothedSample, events, config types
├── clock.ts          # MonotonicClock interface + system implementation
├── smoothing.ts      # Envelope-preserving one-euro filter (pure)
├── calibration.ts    # Calibration state machine (pure)
├── targeting.ts      # placeTarget, angleToTarget, activation zones (pure)
├── dwell.ts          # DwellTimer (pure, clock-injected)
├── jerk.ts           # velocity/jerk detector (pure)
├── edge-warning.ts   # band computation + emission logic (pure)
├── head-motion.ts    # HeadMotionEngine facade + event emitter
├── pose-source.ts    # PoseSource port (interface + FakePoseSource for tests)
└── browser/
    └── mediapipe-pose-source.ts  # tasks-vision FaceLandmarker adapter
```

`src/index.ts` re-exports the public API; `src/angles.ts` remains the
single home of `HeadAngles`, `SafeRange`, `clampToSafeRange` and sign
conventions (Requirement 10.4).

### Core types (`types.ts`)

```ts
import type { HeadAngles, SafeRange } from "../angles.js";

export interface PoseSample {
  /** Monotonic milliseconds. */
  readonly t: number;
  readonly angles: HeadAngles;
  /** Normalized interocular spread; null when unavailable. */
  readonly faceSpread: number | null;
  readonly reliable: boolean;
}

export interface SmoothedSample {
  readonly t: number;
  readonly angles: HeadAngles;
  readonly distanceEstimate: number; // meters, nominal default when unknown
}

export type HeadMotionEvent =
  | { type: "pause"; reason: "jerk" | "stale-pose" | "unreliable-pose" | "no-camera" | "manual" }
  | { type: "resume" }
  | { type: "edge-warning"; axis: "yaw" | "pitch" | "roll"; glow: true; ghostCue: string }
  | { type: "target-selected"; targetId: string; fill: 1 }
  | { type: "dwell-progress"; targetId: string; fill: number } // fill ∈ [0,1]
  | { type: "calibration-complete"; result: CalibrationResult };

export interface CalibrationResult {
  readonly range: SafeRange;
  readonly fallbackAxes: ReadonlyArray<"yaw" | "pitch" | "roll">;
  readonly conservativeChoices: ReadonlyArray<string>; // recorded ambiguity resolutions
}

export interface HeadMotionConfig {
  readonly tickHz: number;              // ≥ 20
  readonly stalenessMs: number;         // 500
  readonly smoothing: { readonly windowMs: number; readonly oneEuro: { minCutoff: number; beta: number } };
  readonly jerk: { readonly velocityDegPerSec: number; readonly jerkDegPerSec2: number };
  readonly dwellMs: number;
  readonly edgeBandFraction: number;   // 0.10
  readonly prescription?: Partial<PerAxisMax>;
  readonly nominalDistanceM: number;   // default 0.6
}
```

`PerAxisMax` is `{ yaw: number; pitch: number; roll: number }` in
degrees, supplied by the physiotherapist's planchette-config step.

### Pose source port (`pose-source.ts`)

```ts
export interface PoseSource {
  start(): Promise<void>;
  stop(): void;
  /** Most recent sample, or null before the first one. */
  latest(): PoseSample | null;
  /** Subscribes to per-frame samples; returns unsubscribe. */
  onSample(cb: (s: PoseSample) => void): () => void;
}
```

`FakePoseSource` (same file) replays scripted arrays and is what tests
and the calibration dry-run use. The MediaPipe adapter implements the
interface; it is the only file that imports `@mediapipe/tasks-vision`
or touches `getUserMedia`. It keeps frames in the adapter closure and
emits only `PoseSample` (angles, `faceSpread`, `reliable`) — no frame
or image data crosses the port (Requirement 1.2).

### Engine facade (`head-motion.ts`)

```ts
export class HeadMotionEngine {
  constructor(opts: { pose: PoseSource; clock?: MonotonicClock; config: HeadMotionConfig });
  on(cb: (e: HeadMotionEvent) => void): () => void;   // event subscribe
  startCalibration(): void;
  calibrationResult(): CalibrationResult | null;
  setTargets(targets: ReadonlyArray<TargetSpec>): void;   // prescribed angles in degrees
  activeTargets(): ReadonlyArray<PlacedTarget>;
  pause(reason?: "manual"): void;
  quit(): void;
  start(): Promise<void>;
  dispose(): void;
}
```

Games bind `pause`/`quit` to visible controls (Requirement 9.2),
receive targets as `PlacedTarget` (angles + activation-zone radius in
degrees), and do all rendering themselves (Requirement 4.4). The
engine never touches the DOM, so a generated app is just config plus a
render loop (structure rule for `apps/*`).

### Browser adapter (`browser/mediapipe-pose-source.ts`)

- `getUserMedia({ video })`, `FaceLandmarker.createFromOptions` from
  `@mediapipe/tasks-vision` (npm), `runningMode: "VIDEO"`.
- Per frame: compute yaw/pitch/roll from landmark geometry (roll from
  eye-line tilt; yaw from nose-to-eye horizontal asymmetry scaled by
  spread; pitch from nose vertical offset relative to eye line, all
  normalized by `faceSpread` then mapped to degrees with a documented
  calibration constant). Sign conventions follow `angles.ts`; the
  adapter contains the only pixel→degree math, and it is calibration
  data, not a redefinition.
- `faceSpread` = interocular distance / frame width, a normalized
  ratio. The core converts it to a `DistanceEstimate` via a fixed
  `distanceFromSpread(spread)` mapping; implausible spreads
  (outside [0.02, 0.35]) yield the nominal distance (Requirement 5.3).
- The engine tick (`setInterval` at `config.tickHz`, minimum 20 Hz)
  lives in the adapter-side bootstrap, decoupled camera frame timing
  from core processing (Requirement 2.2). The core itself exposes a
  pure `processTick(state, sample, now)` reducer used by the facade, so
  tests drive ticks directly.

## Data Models

### Smoothing (`smoothing.ts`)

One-euro filter per axis, then envelope clamp:

```ts
export interface SmoothingState { /* per-axis filter state + window ring buffer */ }
export function createSmoothing(cfg): SmoothingState;
export function smooth(s: SmoothingState, raw: PoseSample): HeadAngles;
export function resetSmoothing(s: SmoothingState): void;
```

- One-euro: `alpha = 1 / (1 + (tau / te))` with cutoff scaled by
  `beta * |dx|`; time constant documented in the file header.
- Envelope: the state keeps raw min/max per axis over the trailing
  `windowMs`. Final output = `clampToSafeRange`-style clamp of the
  filtered value into `[rawMin, rawMax]` of the window. This makes
  requirement 2.4 (Property 3) hold by construction, independent of
  filter tuning.

### Calibration (`calibration.ts`)

```ts
export interface CalibrationState { /* per-axis envelope, phase, fallback flags */ }
export function startCalibration(prescription?: Partial<PerAxisMax>): CalibrationState;
export function feedCalibration(st: CalibrationState, s: PoseSample): CalibrationState;
export function finishCalibration(st: CalibrationState): CalibrationResult;
```

Flow: prompts (driven by the game's ghost cues, supplied by the caller)
walk the player through left/right/up/down; every accepted sample folds
into the per-axis min/max envelope. `finishCalibration` then:

1. **Include neutral:** `min = Math.min(min, 0)`, `max = Math.max(max, 0)`
   (Requirement 3.3).
2. **Prescription cap:** per axis, `min = Math.max(min, -prescribedMax)`,
   `max = Math.min(max, prescribedMax)` — the more conservative value
   wins (Requirements 3.4, 11.2); each capping is recorded in
   `conservativeChoices`.
3. **Fallback:** any axis with zero accepted samples gets the default
   conservative range (yaw ±20°, pitch ±15°, roll ±10°) and is listed
   in `fallbackAxes` (Requirement 3.5).
4. **Normalize:** `min <= max` (guaranteed by 1–3, asserted).

### Targeting (`targeting.ts`)

```ts
export interface TargetSpec { id: string; angles: HeadAngles; zoneRadiusDeg: number; }
export interface PlacedTarget { id: string; angles: HeadAngles; zoneRadiusDeg: number; }
export function placeTarget(spec: TargetSpec, range: SafeRange): PlacedTarget;
export function angleToTarget(angles: HeadAngles, targets: ReadonlyArray<PlacedTarget>): PlacedTarget | null;
export function insideActivationZone(angles: HeadAngles, target: PlacedTarget): boolean;
```

- `placeTarget` routes through `clampToSafeRange` from `angles.ts`
  (Requirement 4.1/4.2).
- `angleToTarget` selects the target whose angular distance (max of
  per-axis deltas, Chebyshev-style zone test) is within
  `zoneRadiusDeg`. It depends **only** on `HeadAngles` and the target
  list — distance is not a parameter (Requirement 5.1).
- The adapter separately computes `canvasScaleForDistance(distance)` —
  a pure helper in `targeting.ts` — used by games only to scale
  spacing/size of the rendered board. It never feeds selection.

### Dwell (`dwell.ts`)

```ts
export interface DwellState { /* per-target accumulated ms, armed flag */ }
export function createDwell(dwellMs: number): DwellState;
export function tickDwell(st: DwellState, now: number, inZone: boolean, paused: boolean): DwellOutcome;
```

`DwellOutcome` carries `fill` (accumulated / dwellMs, clamped to
[0,1]), `selected: boolean`, and event candidates. Rules:
accumulation only advances while `inZone && !paused` (Requirements
6.1, 9.3); leaving the zone resets the accumulator (6.3); firing
happens exactly once per continuous in-zone episode when accumulated
time ≥ `dwellMs` (6.2, 6.4); after firing, the state disarms until a
zone exit + re-entry is observed (6.5). All time from the injected
monotonic clock, never `Date.now` in core.

### Jerk detector (`jerk.ts`)

```ts
export interface JerkState { prev?: { t: number; angles: HeadAngles }; velocity?: HeadAngles; slowForMs: number; }
export function createJerk(cfg): JerkState;
export function feedJerk(st: JerkState, s: SmoothedSample): { pause: boolean; resumeEligible: boolean };
```

- Velocity per axis: `Δangle / Δt` (deg/s); jerk: `Δvelocity / Δt`
  (deg/s²). Any axis exceeding its threshold → `pause: true`
  (Requirement 7.1).
- Step-change coverage: a step change is a large `Δangle` between
  consecutive smoothed samples; because the smoother's envelope clamp
  permits the output to reach the raw value, any raw step above the
  velocity threshold (Δangle > velocityDegPerSec · Δt) surfaces in the
  smoothed stream and the per-axis velocity check fires (7.4, Property 5).
  The detector therefore never needs a separate raw channel.
- Resume: `resumeEligible` only when every axis is within 5° of
  neutral and velocity has been under threshold for 1 continuous
  second (Requirement 7.2). Pause reasons are neutral rest codes; the
  pause event carries no failure language (7.3).

### Edge warning (`edge-warning.ts`)

```ts
export function edgeBands(range: SafeRange, fraction = 0.10): SafeRange;
export function inEdgeBand(angles: HeadAngles, bands: SafeRange): Axis | null;
export function nextEdgeEvent(prev: Axis | null, current: Axis | null, paused: boolean): EdgeEventCandidate | null;
```

Band = outer `fraction` of the Safe_Range per axis: e.g. yaw low band is
`[minYaw, minYaw + 0.10 * (maxYaw - minYaw)]`. One event per entry
(latched `prev` axis), suppressed while paused (Requirements 8.1–8.4).
Payload is only `{ axis, glow: true, ghostCue }`.

### Watchdog (inside `head-motion.ts`)

Each tick, if `now - latestSample.t > stalenessMs` or
`latestSample.reliable === false`, emit `pause` with the matching
reason and freeze dwell/targets/scoring (Requirements 2.3, 9.1, 9.3).
No extrapolation: ticks with no fresh sample are skipped, not
interpolated.

## Correctness Properties

*A property is a characteristic or behavior that should hold true
across all valid executions of a system — essentially, a formal
statement about what system should do. Properties serve as the bridge
between human-readable specifications and machine-verifiable
correctness guarantees.*

The module is pure, numeric, and generative, so property-based testing
with fast-check is the primary test layer. Generators shared by the
properties:

- `anglesArb` — `HeadAngles` with each axis drawn from doubles in
  [-90, 90] (plus an integer variant reusing the existing
  `angles.test.ts` style for clamping).
- `safeRangeArb` — valid `SafeRange` with `min <= 0 <= max` per axis
  (extend the existing generator).
- `sampleStreamArb` — non-empty arrays of `PoseSample` with
  monotonically increasing timestamps (generated by drawing positive
  inter-arrival deltas) and arbitrary angles.
- `targetSpecArb` — arbitrary prescribed angles (unbounded, can exceed
  any range) + zone radius in [2°, 20°] + id.
- `dwellEpisodeArb` — sequences of `{ now, inZone, paused }` ticks with
  increasing `now`.

### Property 1: Clamped targets never exceed the calibrated range

*For all* `TargetSpec` values and `SafeRange` values, every axis of
`placeTarget(spec, range).angles` satisfies `range.min ≤ axis ≤
range.max`, and the placement is the closest point in the range when
the spec is outside it (idempotence: clamping twice equals clamping
once).

**Validates: Requirements 4.1, 4.2** (extends the existing
`clampToSafeRange` property to the target-placement path).

### Property 2: Angle-to-target mapping is invariant under distance

*For all* `HeadAngles` values, all `PlacedTarget` lists, and all
distance estimates (including the nominal default and implausible
values), `angleToTarget(angles, targets)` returns the same target; the
`DistanceEstimate` is not a parameter of the function, and
`canvasScaleForDistance` never appears in the selection path.

**Validates: Requirements 5.1, 5.3.** Oracle: run selection with
distance ignored; assert equality across a generated list of
distances by verifying the selection function's dependency set
(pure-function signature) plus behavioral equality on emitted
selections in a headless engine driven at two extreme distances.

### Property 3: Smoothing never leaves the raw-input envelope

*For all* `PoseSample` streams, each axis of each `smooth(state,
raw).angles` lies within `[min, max]` of the raw values of that axis
over the trailing `windowMs` (the smoothing window), and the filter is
a no-op on a constant stream (steady state equals the constant).

**Validates: Requirements 2.1, 2.4.**

### Property 4: Dwell never fires early, and fires exactly once per episode

*For all* dwell tick sequences, a selection event is emitted only when
the total un-paused in-zone time of the current episode is ≥
`dwellMs`; `fill` is always in [0, 1]; leaving the zone resets the
accumulation to 0; a second selection on the same target requires an
observed exit and re-entry; no accumulation happens while paused.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 9.3.**

### Property 5: The jerk detector never misses a step change above threshold

*For all* pairs of consecutive smoothed samples whose per-axis angle
delta exceeds `velocityDegPerSec × Δt`, `feedJerk` returns
`pause: true`; conversely, `resumeEligible` becomes true only after
every axis is within 5° of neutral and velocity is under threshold for
≥ 1000 ms of consecutive ticks. Additionally, for all streams
generated with all deltas below the threshold, no spurious pause is
raised beyond the documented boundary tolerance.

**Validates: Requirements 7.1, 7.2, 7.4.**

### Property 6: Calibration produces a conservative, neutral-inclusive range

*For all* calibration sample streams (including empty per-axis
degenerate streams) and all optional prescriptions, `finishCalibration`
yields a `CalibrationResult` whose range satisfies `min ≤ 0 ≤ max` on
every axis, `min ≤ max`, each limit is at least as conservative as
both the measured envelope and the prescription (measured envelope is
a subset of the result, result is a subset of the fallback and of the
prescription-capped envelope), and axes without usable samples appear
in `fallbackAxes` with the default conservative range.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 11.2.**

### Property 7: Edge warnings are correct, latched, and pause-suppressed

*For all* smoothed samples and ranges, band membership computed by
`inEdgeBand` matches the outer-10% definition exactly; for all
sequences of band states, at most one `edge-warning` event is emitted
per continuous band occupancy; and no event is emitted while any pause
is active.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4.**

## Error Handling

- **No camera / permission denied:** the adapter's `start()` rejects;
  the facade catches and emits `pause { reason: "no-camera" }` (Req 1.3).
- **Stale or unreliable pose:** watchdog pause with reason
  `stale-pose` / `unreliable-pose`; play frozen; resume requires fresh
  reliable samples plus the resume-near-neutral rule (Req 2.3, 9.1).
- **Implausible distance:** clamp to nominal, log nothing user-facing,
  continue (Req 5.3).
- **Calibration degenerate input:** per-axis fallback ranges,
  explicitly recorded (Req 3.5).
- **Ambiguous prescription:** conservative interpretation recorded in
  `conservativeChoices` (Req 11.2).
- All failure paths surface as typed events; core code never throws
  for expected runtime conditions, only for programmer errors
  (asserts). Pauses carry neutral reason codes with no failure
  language (Req 7.3), and the module metadata carries the
  entertainment/physiotherapist-precedence disclaimer (Req 11.1).

## Testing Strategy

**Dual approach.** Fast-check properties are the main layer for the
pure core; example and integration tests cover the adapter wiring and
event plumbing. All property tests run ≥ 100 iterations
(`fc.assert(..., { numRuns: 100 })` or more) and each carries a tag:

`// Feature: head-motion, Property 1: clamped targets never exceed the calibrated range`

- **Unit (example) tests:** angle-mapping constants, `edgeBands` on a
  fixed range, staleness window at exactly 500 ms, resume boundary at
  exactly 1 s and exactly 5° from neutral, fake-clock dwell at exact
  `dwellMs`, camera-denied pause path with `FakePoseSource`.
- **Property tests (fast-check, in `skeleton/src/pose/*.test.ts`):**
  the seven properties above, using the shared generators. Property 3
  uses `sampleStreamArb` with arbitrary amplitude swings and asserts
  the envelope invariant over a rolling window oracle. Property 4 uses
  a monotonic fake clock (`tickCounter`), generating in-zone/out/pause
  sequences and an independent oracle that sums un-paused in-zone
  intervals. Property 5 generates consecutive sample pairs with a
  controlled `Δangle` straddling the threshold (both sides) at random
  `Δt`.
- **Integration (headless, Vitest):** drive `HeadMotionEngine` with
  `FakePoseSource` scripted streams — full calibration → target
  placement → dwell selection → jerk pause → resume — asserting event
  ordering and freeze behavior. A separate integration test verifies
  the distance-invariance of emitted selections by running the same
  angle script with two different `faceSpread` values.
- **Static/smoke checks:** a test (or lint rule) asserting no core file
  under `src/pose/` (excluding `browser/`) imports DOM globals or
  `@mediapipe/tasks-vision`; sign conventions appear only in
  `angles.ts` (grep check) (Req 10.1, 10.2, 10.4).
- **Browser adapter:** manual smoke (`vite dev`) plus a small
  landmark-fixture example test for the angle/distance math; the
  MediaPipe runtime itself is exercised manually since it needs a
  real camera. Long-running dev/test commands are run by the user, not
  the agent.
