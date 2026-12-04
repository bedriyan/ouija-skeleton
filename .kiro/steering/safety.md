---
description: Movement safety rules — safe range, jerk pause, edge warnings. Always applies, in every file
alwaysApply: true
---

# Safety

These rules apply to every file in the repo, engine and apps alike. They are
non-negotiable and outrank gameplay, fun, and performance.

## Calibrated safe range

- Every game starts with (or ships with) a calibrated safe range per axis,
  in degrees, defined by the physiotherapist's prescription.
- **No target beyond the calibrated range.** Every planchette target,
  question answer zone, and scoring threshold is clamped inside the safe
  range via the engine's clamping function. Apps never widen the range.
- Neutral (0 degrees) is always reachable, so the player can always rest.

## Jerky movement

- **Pause on jerky movement.** The engine tracks angular velocity; when head
  movement exceeds a comfortable speed threshold, the game pauses
  immediately, the planchette freezes, and play resumes only after the head
  is back near neutral and moving smoothly.
- A pause is never framed as the player's failure.

## Edge warning

- **Soft warning near the edge.** When the player's head approaches the
  calibrated limit, the UI shows a gentle, non-alarming cue (the planchette
  glows, a ghost says to come back toward the middle) well before the limit.
  No sudden sounds, no flashing, no startle.

## General

- No forced holds at the extreme of the range; prescribed hold times happen
  at targets comfortably inside it.
- The player can always pause or quit with a plain, reachable control.
- If head-pose data is missing or unreliable, the game pauses rather than
  guessing.
