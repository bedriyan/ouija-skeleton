/**
 * Built-in ghost lines the runtime uses when a recipe does not supply its
 * own. Voice rules (see ux-voice.md): cute, never scary, and every line
 * says what to do next. A pause is never framed as the player's failure.
 */

import type { Direction, RecipeAxis } from "./recipe.js";

export type PauseReason = "jerk" | "stale-pose" | "unreliable-pose" | "no-camera" | "manual";

/** Short cue drawn above an answer so the player knows which way to go. */
export function sideCue(axis: RecipeAxis, dir: Direction): string {
  switch (axis) {
    case "yaw":
      return dir === "negative" ? "\u2190 turn left" : "turn right \u2192";
    case "pitch":
      return dir === "negative" ? "\u2193 nod down" : "\u2191 look up";
    case "roll":
      return dir === "negative" ? "\u21B6 tilt left" : "tilt right \u21B7";
  }
}

/** Calibration instruction for one side of an axis. */
export function calibrationPrompt(axis: RecipeAxis, dir: Direction): string {
  switch (axis) {
    case "yaw":
      return dir === "negative"
        ? "Slowly turn your head to the left, only as far as is comfortable."
        : "Now slowly turn your head to the right, only as far as is comfortable.";
    case "pitch":
      return dir === "negative"
        ? "Gently nod your chin down, only as far as is comfortable."
        : "Gently lift your chin up, only as far as is comfortable.";
    case "roll":
      return dir === "negative"
        ? "Softly tilt your head toward your left shoulder, only as far as is comfortable."
        : "Softly tilt your head toward your right shoulder, only as far as is comfortable.";
  }
}

export const LINES = {
  welcome: "Ooooh, hello! I'm your little spirit guide. Press a button to begin and we'll warm up together.",
  calibrationStart: "First, let's find your comfortable range. Move slowly and stop whenever you like.",
  calibrationDone: "Lovely! The board now fits your range. Here comes the first question.",
  calibrationTooSmall:
    "The board needs a little more room to play safely. Move a bit further, but only where it feels comfortable, and we'll try the warm-up again.",
  rest: "Wonderful! Drift back to the middle and the next question will appear.",
  correct: "Ooooh, yes! The spirits agree with you.",
  wrong: "Oh, not this time, and that's perfectly fine. Drift back to the middle for the next one.",
  edge: "Come back toward the middle, friend. Gently, gently.",
  finished: "That was spooktacular! You can rest now. Your progress is saved on this device only.",
  loadError: "The spirit board couldn't open this game. Check that the game folder is complete, then pick a game again.",
} as const;

export function pauseLine(reason: PauseReason): string {
  switch (reason) {
    case "jerk":
      return "Let's slow down together. Drift back toward the middle and move smoothly, then we'll carry on.";
    case "stale-pose":
    case "unreliable-pose":
      return "I can't quite see you. Sit facing the screen with your face in the light, and we'll carry on by ourselves.";
    case "no-camera":
      return "The camera is asleep. Allow camera access in your browser, or choose \"Mouse or arrow keys\" to play without it.";
    case "manual":
      return "Taking a rest is wise. Press Resume whenever you're ready.";
  }
}

/** Safety pauses clear themselves; only a manual pause needs a button. */
export function pauseResumesItself(reason: PauseReason): boolean {
  return reason !== "manual" && reason !== "no-camera";
}
