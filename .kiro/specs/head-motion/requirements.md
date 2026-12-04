# Requirements Document

## Introduction

This feature defines the head-motion module of the Ouija neck-exercise game engine
(`skeleton/`). The module reads the player's head pose from the browser camera,
estimates yaw, pitch, and roll in degrees, calibrates a per-player safe range,
places targets inside that range, selects targets by dwell, and enforces the
safety rules (jerk pause, edge warning, pause on unreliable data). The core
logic is pure and UI-independent; the MediaPipe Face Landmarker integration is
isolated behind an interface so the core is unit-testable and property-testable.

All angles are head angles in degrees. No screen-pixel values enter the core
logic; pixel positions are a rendering detail of generated apps.

## Glossary

- **HeadMotion_Module**: The pure, UI-independent core in `skeleton/src/` that
  consumes head-pose samples and emits calibration results, targets, safety
  events, and selection events.
- **Pose_Source**: The isolated adapter that wraps MediaPipe Face Landmarker,
  runs locally in the browser, and delivers raw pose samples to the
  HeadMotion_Module.
- **Head_Angles**: yaw, pitch, roll in degrees as defined by `HeadAngles` in
  `skeleton/src/angles.ts` (yaw -90..90, pitch -90..90, roll -90..90, 0 neutral).
- **Safe_Range**: Per-axis calibrated min/max in degrees, as defined by
  `SafeRange` in `skeleton/src/angles.ts`.
- **Pose_Sample**: A timestamped, raw (unsmoothed) Head_Angles reading produced
  by the Pose_Source.
- **Smoothed_Sample**: A Head_Angles reading produced by the smoothing filter
  from Pose_Samples, delivered at a fixed engine tick rate.
- **Distance_Estimate**: An estimate of the player's distance from the camera,
  derived from apparent face size, used only by the angle-to-target mapping.
- **Target**: A game object placed at a prescribed head angle, clamped inside
  the Safe_Range, that the player selects by dwell.
- **Dwell_Timer**: The component that tracks how long the player's head stays
  within a target's activation zone and fires selection after the full dwell
  duration.
- **Jerk_Detector**: The component that computes angular velocity and jerk from
  Smoothed_Samples and raises unsafe-movement events.
- **Pause_Event**: An event emitted by the HeadMotion_Module that instructs the
  game to freeze play; pause is never framed as player failure.
- **Edge_Warning_Event**: A gentle, non-alarming cue event emitted when the
  player's head approaches the calibrated limit.
- **Angular_Velocity**: The first derivative of Head_Angles over time, in
  degrees per second.
- **Angular_Jerk**: The second derivative of Head_Angles over time, in degrees
  per second squared.
- **Calibration_Result**: The Safe_Range produced by the calibration phase.

## Requirements

### Requirement 1: Local Head-Pose Estimation

**User Story:** As a patient, I want my head position read locally in my
browser, so that my camera frames never leave my device.

#### Acceptance Criteria

1. WHEN the Pose_Source is active, THE Pose_Source SHALL run MediaPipe Face
   Landmarker entirely in the browser and SHALL deliver Pose_Samples to the
   HeadMotion_Module.
2. THE Pose_Source SHALL transmit only Head_Angles, Distance_Estimate, and
   derived events out of the pose pipeline; THE Pose_Source SHALL retain camera
   frames, images, and derived video data on the device.
3. IF the camera stream is unavailable or permission is denied, THEN THE
   HeadMotion_Module SHALL emit a Pause_Event with a reason identifying the
   missing pose source.

### Requirement 2: Smoothing and Steady Delivery Rate

**User Story:** As a player, I want the game to react to my head smoothly at a
steady rate, so that play feels stable regardless of camera timing.

#### Acceptance Criteria

1. WHEN a Pose_Sample arrives, THE HeadMotion_Module SHALL produce a
   Smoothed_Sample by applying a smoothing filter with a documented time
   constant.
2. THE HeadMotion_Module SHALL deliver Smoothed_Samples at a fixed engine tick
   rate (at least 20 Hz) decoupled from camera frame timing, using the most
   recent available Pose_Sample.
3. WHILE no new Pose_Sample has arrived within a staleness window of 500 ms,
   THE HeadMotion_Module SHALL emit a Pause_Event with reason
   unreliable-pose-data.
4. FOR ALL Pose_Sample sequences, each axis of each Smoothed_Sample SHALL lie
   within the minimum and maximum of the raw Pose_Sample values of that axis
   observed over the smoothing window (smoothing never extrapolates beyond
   raw input).

### Requirement 3: Calibration Phase

**User Story:** As a physiotherapist, I want the safe range calibrated to what
the patient can comfortably do, so that no target ever asks for more.

#### Acceptance Criteria

1. WHEN the calibration phase starts, THE HeadMotion_Module SHALL prompt the
   player, via ghost cues supplied by the caller, to turn gently left, right,
   up, and down, and SHALL record the per-axis minimum and maximum in degrees.
2. THE HeadMotion_Module SHALL produce a Calibration_Result matching the
   `SafeRange` type in `skeleton/src/angles.ts` (per-axis min/max in degrees).
3. THE Calibration_Result SHALL include 0 degrees on every axis (neutral is
   always reachable), clamping each axis minimum to at most 0 and each axis
   maximum to at least 0.
4. WHERE the physiotherapist's prescription specifies per-axis maximum
   magnitudes, THE HeadMotion_Module SHALL cap each calibrated axis limit at
   the prescribed magnitude, choosing the more conservative value when the
   prescription and the measured comfortable range disagree.
5. IF the calibration phase produces no usable samples for an axis, THEN THE
   HeadMotion_Module SHALL fall back to a conservative default range for that
   axis and record the fallback in the Calibration_Result.
6. WHEN calibration completes, THE HeadMotion_Module SHALL normalize the
   Calibration_Result so that each axis minimum is less than or equal to its
   axis maximum.

### Requirement 4: Target Placement and Clamping

**User Story:** As a patient, I want every target within my calibrated range,
so that chasing points never takes me past what is safe.

#### Acceptance Criteria

1. WHEN the HeadMotion_Module places a Target at a prescribed angle, THE
   HeadMotion_Module SHALL clamp the prescribed angle inside the Safe_Range
   using the clamping function in `skeleton/src/angles.ts`.
2. FOR ALL prescribed angles and all Safe_Range values, every axis of a
   clamped Target SHALL satisfy `range.min <= axis <= range.max` (a clamped
   target never exceeds the calibrated range).
3. THE HeadMotion_Module SHALL express all Targets, activation zones, scoring
   thresholds, and safety logic in head angles in degrees; THE HeadMotion_Module
   SHALL contain no screen-pixel values in core logic.
4. WHERE an app supplies target styling or rendering, THE app SHALL receive
   Targets as head angles and perform rendering itself.

### Requirement 5: Distance-Aware Angle-to-Target Mapping

**User Story:** As a player, I want targets to sit at sensible screen positions
whether I lean in or sit back, so that the same head angle always means the
same target.

#### Acceptance Criteria

1. WHEN a Distance_Estimate changes, THE HeadMotion_Module SHALL keep the
   mapping from Head_Angles to Targets invariant: FOR ALL Head_Angles values
   and all Distance_Estimate values, the same Head_Angles value SHALL map to
   the same Target (identity of the angle-to-target function under distance).
2. WHEN the Pose_Source observes the face, THE Pose_Source SHALL estimate
   distance from apparent face size and deliver it as part of the pose data.
3. IF the Distance_Estimate is unavailable or outside plausible bounds, THEN
   THE HeadMotion_Module SHALL use a default nominal distance for mapping and
   continue operation.

### Requirement 6: Dwell Selection

**User Story:** As a player, I want to answer by holding my head on a target,
so that I never need sudden movements to select.

#### Acceptance Criteria

1. WHILE the player's head stays within a Target's activation zone, THE
   Dwell_Timer SHALL accumulate dwell progress and report it as a fill value
   in the interval [0, 1] for progressive ring rendering.
2. WHEN the accumulated dwell reaches the configured dwell duration, THE
   Dwell_Timer SHALL fire exactly one selection event for that Target.
3. IF the player's head leaves the activation zone before the dwell duration
   is reached, THEN THE Dwell_Timer SHALL reset the accumulated dwell.
4. FOR ALL dwell sequences, the Dwell_Timer SHALL fire selection only when
   the total time spent inside the activation zone, accumulated over the
   current attempt, is greater than or equal to the configured dwell duration
   (dwell never fires early).
5. WHEN a selection event has fired for a Target, THE Dwell_Timer SHALL
   require the head to leave and re-enter the activation zone before another
   selection can fire for the same Target.

### Requirement 7: Jerk and Velocity Safety

**User Story:** As a patient, I want the game to pause when I move too fast,
so that I cannot hurt myself by chasing a score.

#### Acceptance Criteria

1. WHEN Angular_Velocity or Angular_Jerk on any axis exceeds its configured
   comfortable threshold, THE Jerk_Detector SHALL emit a Pause_Event
   immediately, freezing play and any Target motion.
2. WHILE a jerk-triggered pause is active, THE HeadMotion_Module SHALL resume
   only after the head is within 5 degrees of neutral on every axis and
   Angular_Velocity is below the threshold for 1 continuous second.
3. THE HeadMotion_Module SHALL frame every pause as a neutral rest state with
   no failure language, no sudden sounds, and no flashing cues.
4. FOR ALL Smoothed_Sample sequences, WHEN a step change larger than the
   velocity threshold occurs between consecutive samples, THE Jerk_Detector
   SHALL emit a Pause_Event (the detector never misses a step change above the
   threshold).
5. THE Jerk_Detector SHALL compute Angular_Velocity and Angular_Jerk in
   degrees per second and degrees per second squared respectively, never in
   pixel units.

### Requirement 8: Soft Edge Warning

**User Story:** As a patient, I want a gentle cue before I reach my limit, so
that I am never startled at the edge of my range.

#### Acceptance Criteria

1. WHEN a Smoothed_Sample enters an edge-warning band defined as the outer 10%
   of the Safe_Range on any axis, THE HeadMotion_Module SHALL emit an
   Edge_Warning_Event.
2. WHEN an Edge_Warning_Event is emitted, THE HeadMotion_Module SHALL
   carry only gentle cue data (a glow flag and a ghost cue key); the event
   SHALL carry no loud-sound, flash, or startle directives.
3. WHILE the head remains inside the edge-warning band, THE HeadMotion_Module
   SHALL emit at most one Edge_Warning_Event per entry into the band.
4. WHILE a pause is active, THE HeadMotion_Module SHALL suppress
   Edge_Warning_Events.

### Requirement 9: Pause and Missing Data

**User Story:** As a patient, I want the game to stop rather than guess when
it cannot see me, so that nothing unsafe happens on stale data.

#### Acceptance Criteria

1. IF head-pose data is missing, stale beyond the 500 ms staleness window, or
   marked unreliable by the Pose_Source, THEN THE HeadMotion_Module SHALL emit
   a Pause_Event rather than extrapolating or guessing.
2. THE HeadMotion_Module SHALL provide a pause/quit control reachable by the
   player at all times, exposed as a plain pause command that the game UI
   binds to a visible, reachable control.
3. WHILE any Pause_Event is active, THE HeadMotion_Module SHALL freeze dwell
   accumulation, Target motion, and scoring.

### Requirement 10: Pure, Testable Core

**User Story:** As a developer, I want the core head-motion logic free of DOM
and MediaPipe dependencies, so that it is unit-testable and
property-testable with fast-check.

#### Acceptance Criteria

1. THE HeadMotion_Module SHALL contain no DOM access, no browser API calls,
   and no MediaPipe imports in core logic files.
2. THE Pose_Source SHALL be defined as an interface delivering
   Pose_Samples and Distance_Estimates, with the MediaPipe implementation in
   a separate adapter file.
3. WHERE property-based tests exercise the core, THE HeadMotion_Module SHALL
   expose pure functions for clamping, smoothing, dwell timing, jerk
   detection, and angle-to-target mapping, testable via fast-check.
4. THE angle sign conventions SHALL be defined only in
   `skeleton/src/angles.ts` and referenced, not redefined, elsewhere.

### Requirement 11: No Medical Claims

**User Story:** As the project owner, I want the module described as
entertainment that complements a physiotherapist's program, so that the game
is never mistaken for a medical device.

#### Acceptance Criteria

1. WHEN the HeadMotion_Module surfaces any user-facing text or metadata, THE
   HeadMotion_Module SHALL treat the game as entertainment complementary to a
   physiotherapist's program, and the prescription and physiotherapist
   judgment SHALL take precedence over any game logic in the event of a
   conflict.
2. WHERE a prescription input is ambiguous, THE HeadMotion_Module SHALL apply
   the more conservative interpretation and record that interpretation in
   the Calibration_Result metadata.
