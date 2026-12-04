/**
 * Conservative defaults and limits for the forge. When a prescription is
 * silent or ambiguous the smaller / shorter / gentler value wins.
 */
export const DEFAULT_AMPLITUDE_DEG = 15;
/** Smallest angle the runtime recipe supports (LIMITS.angleDegMin). Smaller prescriptions are refused, never widened. */
export const MIN_AMPLITUDE_DEG = 12;
/** Forge never prescribes a rotation larger than this, whatever the text says. */
export const MAX_AMPLITUDE_DEG = 45;
export const DEFAULT_REPS = 5;
export const MIN_REPS = 1;
export const MAX_REPS = 30;
export const DEFAULT_DWELL_SECONDS = 3;
export const MIN_DWELL_SECONDS = 0.5;
export const MAX_DWELL_SECONDS = 10;
export const MAX_MOVEMENTS = 3;

export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_ATTEMPTS = 3;
export const DEFAULT_QUESTION_CAP = 10;

export const TRANSCRIPT_SIMILARITY_THRESHOLD = 0.8;
export const DEFAULT_TITLE = "Spirit Board Quiz";

export const DISCLAIMER =
  "This game is entertainment that can complement a physiotherapist's program. " +
  "It is not a medical device and does not diagnose, treat, or assess any condition. " +
  "The physiotherapist's prescription and judgment always come first.";
