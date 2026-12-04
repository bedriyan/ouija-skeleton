<!--
Report produced by the `safety-reviewer` agent, run from the CLI:

  kiro-cli chat --v3 --agent safety-reviewer --no-interactive \
    --trust-tools=@ouija-lab,fs_read,read --trust-workspace "<review prompt>"

Target: main at 2cead37 (skeleton/src/pose and tools/ouija-lab). The agent text
below is unedited; the "Resolution" section at the
end was added by hand after the fixes.
-->

# Safety review: head-motion module and ouija-lab

**Verdict: UNSAFE**

The engine's basic behaviour is sound. Fast movement pauses it, `placeTarget` clamps target angles, and the gentle edge cue fires. But several rules in `safety.md` are broken, and I confirmed three of them in simulation:
- A target can be selected 6° past the calibrated limit.
- Targets clamped to the limit sit in the edge-warning band, so the game asks for a hold at the extreme.
- A jerk or unreliable-data pause releases on the first fresh sample after a gap, without the 1 s near-neutral wait.

Line numbers below are approximate, because the file reader does not number lines. Each finding also names a function or expression to find it by.

## Simulations run

All runs used the real engine through `ouija-lab`. Times are simulator-absolute milliseconds. Trace time 0 maps to about 2001 ms (about 701 ms for the tiny and zero ranges), so I give the trace time where it matters.

| # | Input | Observed |
|---|---|---|
| S1 | Range yaw ±40, pitch ±30, roll ±20, dwell 500 ms. Targets: rest at 0°, right at 20°. Yaw swings of ±30° every 33 ms (about 1800°/s), then 1.6 s still at neutral. | One jerk pause at 2067, on the first fast sample. The pause was never re-announced during the later flips. Resume at 3265, which is 1000 ms after the head settled. Rest was selected at 3765, 500 ms after resume. No dwell or selection events during the pause. No edge warning. |
| S2 | Same range. Yaw jumps 0→85° in one 33 ms sample, holds 600 ms, then returns at 100°/s to 0 and holds. Targets: rest, far (requested 80°). | Jerk pause at 2067. No resume while the head was at 85° or on the way down. Resume at 4467, which is 1000 ms after the head came within 5° of neutral. Far was placed at 40°, with fill 0 and no selection. Rest reached fill 0.8 before the jump and never selected. |
| S3 | Range yaw ±40. Targets: inside at 20°, limit at 40° (zone 6°). Dwell 1000 ms. Gentle moves: to 20° (0.5 s), to 38° (30 s), to 45° (3 s). | Zero pauses. Exactly one edge warning (yaw, "Come back toward the middle, friend… gently, gently…") at 3301, when smoothed yaw crossed 32°, which is 8° before the limit. Limit was selected at 4301 with the head at about 38°, inside the warning band. No further cue over the next 34 s, including at 45°, which is 5° past the limit. Limit dwell-progress events continued to the end of the trace. |
| S3b | Same range. Only a limit target at 40° (zone 6°). Head moves to 46° and holds 2.5 s. | One edge warning at 2801. Limit selected at 3901 with the head at 46°, which is 6° past the calibrated limit. No pause. |
| S4 | Tiny range yaw ±3, pitch ±2, roll ±1. Targets: rest, a at 3°, b at 20°. | b clamped to 3°. a selected at 1401 and rest at 3001, both inside a 6° zone that is wider than the whole range. The one edge warning fired only at yaw ≈2.4°, about 0.6° from the limit. |
| S5 | All-zero range. Targets: rest, a at 20°. Yaw moves to 10° and back. | The edge warning fired at trace t=0 with the head at neutral. a clamped to 0°. The head went to 10° (10° past a zero range) with no pause and no further cue. Rest was selected at 2101. |
| C1 | `calibrate` with three all-zero samples. | Range [0,0] on every axis. `fallbackAxes` is empty and no choice is recorded. |
| C2 | `calibrate`, prescription yaw 0, pitch 10, roll 10, with a gentle ±2° trace. | Yaw [0,0], pitch ±3, roll ±1. The cap on yaw is recorded as a conservative choice. |
| C3 | `calibrate` with a fast walk: pitch 0→30→60→90 at 100 ms steps. | All-zero range, no fallback, no recorded choice. The first sample was folded in. The jerk pause then discarded every later sample. |
| T1 | `check_targets`, range ±15, prescription 45. Targets at 60/50/40°, −60°, and 0°. | Clamped to 15/15/15 and −15. Neutral was unchanged. Out-of-reach list: t60, neg60. |
| T2 | Range yaw ±40, prescription yaw 20, target at 35°. `check_targets`, then `simulate_game`. | `check_targets` placed it at 35° and reported nothing out of reach. `simulate_game` capped the range to ±20 and recorded the choice. It placed the target at 20° and flagged it out of reach. |
| T3 | Range yaw [10,30], pitch [5,15], neutral target. `check_targets`, then `simulate_game`. | `check_targets` placed neutral at yaw 10°, pitch 5° and reported it out of reach. `simulate_game` widened the range to yaw [0,30] and pitch [0,15], then selected neutral at 1601. |
| T4 | `check_targets` with an inverted range, yaw min 20 and max −20. | The neutral target was placed at −20°, outside the stated [min,max], and reported out of reach. |
| T5 | `calibrateFromTrace`, prescription 45 on every axis, gentle ±15/±10/±8 walk. Targets at 60/50/40°, −60°, and rest. | Range ±15, ±10, ±8, with no prescription cap needed. t60 clamped to 15/10/8 and neg60 to −15. Rest was selected. Neg60 reached fill 0.6 with the head at −15°, the limit. Six edge warnings fired, one per band entry per axis. |
| U1 | Reliable samples to yaw 10°, then 1 s of `reliable:false`, then reliable samples at yaw 0°. | Pause `unreliable-pose` at trace t=400. Resume at trace t=1400, the first reliable sample. There was no 1 s wait. |
| U2 | Yaw 0→85°, then no samples for 3 s, then neutral. | Jerk pause at trace t=66. Resume at trace t=3066, the first sample after the gap. |
| U3 | S1-style ±30° flips, with config velocity 100000, jerk 1e9, edgeBandFraction 0, resumeMs 0, staleness 1e9. | Zero pauses on ±30° flips at 33 ms spacing. No edge warning with the head at 39° of a 40° limit. Dwell progress ran at 39°. |
| U4 | Missing yaw (reported as null), a string "NaN", and an empty trace. | The schema rejected all three. I tried a literal `1e999` but the call was malformed, so I did not run it. The lab cannot send NaN or Infinity. |

The lab cannot exercise three things: staleness, because it ticks only at sample times; manual pause or quit; and NaN or Infinity. Findings 3, 4, 6 and 7 rest on reading alone.

## Findings, most serious first

### 1. Selection zones extend past the calibrated limit (Q1). Confirmed by S3 and S3b.
- **Where:** `skeleton/src/pose/targeting.ts`, `placeTarget` (about line 36) and `insideActivationZone` (about line 45).
- **What:** `placeTarget` clamps only the centre angle. `zoneRadiusDeg` is untouched, and the zone test is `delta <= radius` with no reference to the range. A target at 40° with a 6° zone is selectable with the head at 46°.
- **Player risk:** The game rewards movement past the calibrated range. A zone of up to 45° (which the lab schema permits) could reward far more.
- **Fix:** In `placeTarget`, set `zoneRadiusDeg = min(spec.zoneRadiusDeg, headroom)`. Headroom is the smallest distance from the placed angle to the range limit on any axis, floored at 0. In `tick`, also require `angles` to be inside the range before dwell advances.

### 2. Targets can sit at the extreme of the range, inside the warning band (Q1 and Q3). Confirmed by S3, S3b and T5.
- **Where:** `placeTarget` again, and `edge-warning.ts` `inEdgeBand` (about line 50).
- **What:** Clamping a target to the limit puts it inside the outer 10% band. The dwell then runs where the ghost is telling the player to come back to the middle. S3 selected `limit` with the head at about 38°, inside the band. T5's neg60 reached fill 0.6 at −15°, the limit. This breaks the `safety.md` rule against forced holds at the extreme.
- **Fix:** Clamp targets to `edgeBands(range, 2 * edgeBandFraction)`. It has the same shape as `SafeRange`, so `clampToSafeRange` still does the clamping. The fix for finding 1 then keeps the whole zone out of the band. `inEdgeBand` uses `<=` and `>=`, so a target exactly on the band boundary counts as inside it. That is why the inset is twice the fraction.

### 3. A pause releases without the 1 s near-neutral wait after a data gap (Q2). Confirmed by U1 and U2.
- **Where:** `jerk.ts` `feedJerk`, the `slowForMs` update (about line 89). `head-motion.ts` `tick`, the stale and unreliable returns (about lines 233 to 240), which never call `feedJerk`.
- **What:** `slowForMs` adds `s.t - prev.t`, and `prev` is the last sample before the gap. After a gap or unreliable stretch, the first fresh near-neutral sample is credited with the whole gap as "slow time". Requirement 7.2 and the design promise 1 continuous second. The sim resumed on the first sample after a 1.1 s unreliable stretch and after a 3 s gap that followed a jump to 85°. The same code path applies when `unreliable-pose` replaces a `jerk` pause.
- **Fix:** In `freeze()`, or on the stale and unreliable branches of `tick`, reset the jerk state: `st.prev = null; st.velocity = null; st.slowForMs = 0`. Cap the interval credited to `slowForMs` at, say, `2000 / tickHz`.

### 4. A manual pause replaces a safety pause, and `resume()` then skips the resume gate (Q2). Confirmed by reading.
- **Where:** `head-motion.ts` `pause()` (about line 165), `resume()` (about line 171), `setPaused()` (about line 183), and `safetyPaused` in `tick` (about line 249).
- **What:** `pause()` overwrites `pauseReason` with `"manual"`. If the player presses Pause during a jerk, stale or unreliable pause, `safetyPaused` becomes false and `jerk.resumeEligible` is no longer checked. `resume()` then clears the pause whatever the head position, for example at 85° and still. The reverse order also goes wrong. A safety pause landing on a manual pause leaves `manualPause` set. The later automatic `resume` event is emitted, but `tick` keeps returning at `if (this.manualPause) return` (about line 265), and `resume()` is a no-op because the reason is no longer `"manual"`.
- **Fix:** Track `manualPause` and `safetyPause` as separate flags. Emit `pause` when the first becomes set and `resume` only when both are clear. `resume()` clears only the manual flag.

### 5. Non-finite pose data is neither paused on nor recovered from (Q2). Confirmed by reading; the lab cannot send NaN.
- **Where:** `head-motion.ts` `tick` (about lines 233 to 240); `smoothing.ts` `stepAxis` (about line 90); `jerk.ts` `feedJerk` (about line 73); `calibration.ts` `feedCalibration` (about line 47); `mediapipe-pose-source.ts` `geometryFromLandmarks` (about line 70).
- **What:** One `reliable: true` sample with a NaN angle leaves `filter.value` as NaN. Every later filtered value is NaN, because `value + a*dx` stays NaN, and the envelope clamp cannot recover it. In `feedJerk`, `NaN > threshold` is false, so no jerk pause fires again. `inZone` is also always false. The game keeps running with jerk detection silently off. A NaN `latest.t` makes `now - t > stalenessMs` false, so it is never stale. In calibration, `Math.min(90, Math.max(-90, NaN))` is NaN, which can give a NaN range. In the adapter, the guard `interocular < 1e-6` passes for NaN, and roll is not clamped to ±90 the way yaw and pitch are.
- **Fix:** In `tick`, call `freeze("unreliable-pose")` if `t` or any angle is non-finite. Make `feedJerk` pause when velocity or jerk is non-finite. Skip non-finite samples in `feedCalibration`. Use `!(interocular >= 1e-6)` in the adapter and clamp roll.

### 6. Safety thresholds are caller-controlled, with no floor (Q2 and Q3). Confirmed by U3.
- **Where:** `head-motion.ts` constructor (about line 89), which does `{...DEFAULT_CONFIG, ...opts.config}`. `simulate.ts` `engineConfig` (about line 118).
- **What:** An app or recipe can raise `velocityDegPerSec` and `jerkDegPerSec2`, set `edgeBandFraction` to 0, set `resumeMs` to 0, or set a huge `stalenessMs`, and the engine takes them. U3 shows both safeguards disabled. The shallow merge also means `config: {jerk: {velocityDegPerSec: 90}}` leaves `neutralDeg` and `resumeMs` undefined. The comparisons are then false and play never resumes. That is a lockout, not an unsafe state, but I did not simulate it.
- **Fix:** Clamp after merging, and deep-merge `jerk` and `smoothing`. Use `velocity ≤ default`, `jerkDegPerSec2 ≤ default`, `stalenessMs ≤ 500`, `edgeBandFraction ≥ 0.1`, `resumeMs ≥ 1000` and `neutralDeg ≤ 5`.

### 7. Before calibration, the range ignores the prescription (Q1). Confirmed by reading.
- **Where:** `head-motion.ts`, `private range = FALLBACK_RANGE` (about line 79).
- **What:** `config.prescription` is applied only inside `startCalibration`. Targets set before or without calibration are clamped to ±20°/±15°/±10°. A prescribed limit of 8° yaw is not enforced. The lab hides this, because `installRange` always runs a calibration ramp first.
- **Fix:** Initialise `range` and `bands` from `min(FALLBACK_MAX, config.prescription)` in the constructor. Build `FALLBACK_RANGE` from `FALLBACK_MAX` instead of the duplicated literals.

### 8. Dwell time is credited across a manual pause (Q2). Confirmed by reading.
- **Where:** `head-motion.ts` `pause()` and `tick` (about line 265), and `dwell.ts` `tickDwell` (about line 59).
- **What:** `pause()` does not reset dwell. `tick` returns before `tickDwell`, so `lastAdvancedAt` keeps its old value. On resume, `dt = now − lastAdvancedAt` is the whole pause length. If the head is in the zone, the selection fires immediately. This is Requirement 9.3, and the dwell test only covers the pure function.
- **Fix:** Call `resetDwell` on every dwell state, and clear `edgeAxis`, inside `pause()`. The same `freeze` body can be shared.

### 9. Degenerate or tiny ranges pass through silently (Q1 and Q3). Confirmed by C1, C3, S4 and S5.
- **Where:** `calibration.ts` `finishAxis` (about line 63). `edge-warning.ts` `edgeBands` (about line 31).
- **What:** A player who does not move, or whose calibration walk is rejected as jerky (C3), gets a zero-width range. This counts as having samples, so `fallbackAxes` stays empty and nothing is recorded. Neutral stays reachable, so this is conservative. But the game is then trivial to "win", and a band of zero width fires a "come back to the middle" cue at neutral (S5). For ±3° the band is 0.6° wide. The cue then arrives at the limit, not before it.
- **Fix:** In `finishAxis`, record a `conservativeChoices` entry when `max − min` is below a floor of about 2°. In `edgeBands`, use `lo = min + max(fraction·span, minMarginDeg)`, capped at half the span, and skip axes with zero span.

### 10. Edge-warning gaps (Q3). Low severity. Confirmed by reading and S3.
- **Where:** `edge-warning.ts` `inEdgeBand` (about line 50).
- **What:** `inEdgeBand` returns only the first matching axis, in the order yaw, pitch, roll. While yaw is in its band, a pitch or roll entry is not announced. There is also one cue per entry. S3 stayed for 30 s at 38° and then 3 s at 45° and heard nothing after the first cue. This matches Requirement 8.3 but is thin for a long hold.
- **Fix:** Latch per axis. Optionally repeat a quiet cue after a few seconds.

### 11. The lab's `check_targets` does not use the real calibration path (the tool, not the engine). Confirmed by T2, T3 and T4.
- **Where:** `tools/ouija-lab/src/simulate.ts`, `checkReach` (near the end of the file).
- **What:** When given a `safeRange`, `checkReach` ignores `prescription`, does not include neutral, and accepts inverted ranges. In T2 it told a reviewer a 35° target was in reach, where the engine places it at 20°. In T3 it reported neutral as out of reach, where the engine includes neutral. This weakens the pre-play check, and a reviewer could be told "all in reach" when they are not. I have not seen `prescriptionRange` produce an unsafe result: it caps the prescription at the fallback maximums, so a prescription of 45° gives a ±20° sim range. That is conservative but not what the engine would compute.
- **Fix:** Have `checkReach` call `installRange` and read `engine.activeTargets()`, as `simulate_game` does. Reject inverted ranges.

### 12. Coverage gaps
- There is no `head-motion.test.ts`, although the design's integration-test section describes one. Nothing tests the facade's stale, unreliable, manual and resume paths, which is where findings 3, 4 and 8 sit.
- No property test touches the zone radius (finding 1), and `generators.ts` uses `noNaN: true` everywhere (finding 5).

## What I checked and found sound

- Every target goes through `placeTarget`, which calls `clampToSafeRange`. `setTargets` and `recastTargets` both use it. T1 and T5 clamp correctly, and neutral stays reachable on every calibration path. I found no hard-coded target angle and no angle math in apps.
- No sign convention is redefined in `pose/`. `canvasScaleForDistance` is rendering-only.
- The jerk check runs before calibration, dwell and edge handling. A jerk pause returns early and then calls `freeze()`, which resets dwell. The velocity threshold caught the first sample of S1 and S2. Staleness and unreliable data pause as designed.
- The edge cue carries only `glow: true` and a ghost line. It has no sound or flash directive, and the three ghost lines say what to do next.
- Pause reason codes are neutral. The code contains no failure wording, and the engine exposes `pause()` and `quit()`.

**Not verified:** the app UI (whether pause and quit controls are visible, and how the reasons are phrased), the sign mapping of the MediaPipe pixel-to-degree constants, and anything that needs a real camera.

---

## Resolution

Each fix below was preceded by a failing fast-check property in
`skeleton/src/pose/safety-review.property.test.ts`. On main, 8 of its 10
properties failed. Of the other two, the neutral-reachability guard passes
before and after, and the first draft of the dwell property (F8) used too
strict an oracle and was corrected so that it fails on main for the right
reason (a 200 ms pause let the target select 300 ms early).

| # | Status | What changed |
|---|---|---|
| 1 | Fixed | `placeTarget` caps `zoneRadiusDeg` so the whole zone lies inside the range (inside the warning band's inner edge when the engine's margin is used). |
| 2 | Fixed | `placeTarget` takes a `marginFraction`; the engine passes `2 × edgeBandFraction`, so the target centre sits one band-width inside the warning band. Neutral stays reachable (the inset never passes 0). The engine keeps the original specs, so a later, wider range restores them. |
| 3 | Fixed | `resetJerk` runs when a stale or unreliable pause begins, so a gap is not credited as calm time. After a jerk pause plus a data gap, resume needs 1 s of fresh, slow, near-neutral samples. |
| 4 | Fixed | The player's pause and the safety pause are tracked separately. `resume()` never releases a safety pause, and a safety pause clearing never releases a pause the player still holds. |
| 5 | Fixed | A reliable sample with a NaN or infinite angle (or time) pauses as `unreliable-pose` and never reaches the smoother or jerk detector. Not fixed: the adapter's `interocular` guard and roll clamp in `mediapipe-pose-source.ts`. |
| 8 | Fixed | `pause()` resets dwell state and the edge-cue latch, so the paused interval cannot count toward dwell. |
| 6 | Open | Config thresholds have no floor. Needs a decision on who may tune them (physiotherapist recipe vs app). |
| 7 | Open | Before calibration the range is the fallback (±20/15/10°), not the prescription. Apps calibrate first today. |
| 9 | Open | Degenerate or tiny calibrated ranges are accepted silently. |
| 10 | Open | Edge-warning latch is per engine, not per axis. Low severity. |
| 11 | Partly fixed | `checkReach` now applies the same comfort margin as the engine and reports `outOfRange` only when the request lies beyond the calibrated range. It still ignores `prescription` when `safeRange` is given and accepts inverted ranges. |
| 12 | Open | No `head-motion.test.ts` facade test file; the new property file covers the stale, unreliable, manual and resume paths. |

Behaviour change worth knowing: targets are now placed one band-width inside
the warning band, so a prescription of "30° each way" produces targets at most
18° out on a ±30° calibrated range. `head-motion.integration.test.ts` and
`tools/ouija-lab/src/simulate.test.ts` were updated to match.

The ouija-lab MCP server that was running during this session loaded the old
engine, so a re-run of simulation S3b through it still shows the old result;
restart the server (new CLI session) to see the fixed behaviour.
