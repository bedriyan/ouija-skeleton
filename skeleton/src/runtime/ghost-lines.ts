/**
 * Built-in lines of the ghost, used when a recipe does not supply its own.
 * Voice rules (ux-voice.md): mysterious, dry-witted, kind, and every line
 * says what to do next. A pause is never framed as the player's failure.
 */

import type { Direction, RecipeAxis } from "./recipe.js";

export type PauseReason = "jerk" | "stale-pose" | "unreliable-pose" | "no-camera" | "manual";

/** Short cue drawn with an answer so the player knows which way to go. */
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

/** Plain name of a movement axis, for the angle readout. */
export function axisLabel(axis: RecipeAxis): string {
  switch (axis) {
    case "yaw":
      return "Turn";
    case "pitch":
      return "Nod";
    case "roll":
      return "Tilt";
  }
}

/** Direction word for a signed angle on an axis (player's own left and right). */
export function directionWord(axis: RecipeAxis, dir: Direction): string {
  switch (axis) {
    case "yaw":
      return dir === "negative" ? "left" : "right";
    case "pitch":
      return dir === "negative" ? "down" : "up";
    case "roll":
      return dir === "negative" ? "left" : "right";
  }
}

/** "18° right", "9° up", "0°". Whole degrees. */
export function formatAngle(axis: RecipeAxis, value: number): string {
  const r = Math.round(Math.abs(value));
  if (r === 0) return "0\u00B0";
  return `${r}\u00B0 ${directionWord(axis, value < 0 ? "negative" : "positive")}`;
}

/** Warm-up instruction for one side of an axis. */
export function calibrationPrompt(axis: RecipeAxis, dir: Direction): string {
  switch (axis) {
    case "yaw":
      return dir === "negative"
        ? "Slowly turn your head to the left, only as far as is comfortable."
        : "Now slowly turn your head to the right, only as far as is comfortable.";
    case "pitch":
      return dir === "negative"
        ? "Gently lower your chin, only as far as is comfortable."
        : "Gently lift your chin, only as far as is comfortable.";
    case "roll":
      return dir === "negative"
        ? "Tilt your head toward your left shoulder, only as far as is comfortable."
        : "Tilt your head toward your right shoulder, only as far as is comfortable.";
  }
}

export const LINES = {
  welcome: "Good evening. The village has been expecting you. Choose how you'll play, and we'll start with a short warm-up.",
  cameraStarting: "Waking the camera. The spirits are patient, and so is the board.",
  centre: "Sit comfortably and look at the middle of the board. Hold still a moment while I find your centre.",
  centreRetry: "I can't find your centre yet. Face the screen, keep your face in the light, and hold still.",
  calibrationStart: "First, the board learns your range. Move slowly, and stop wherever it feels comfortable.",
  reached: "That's far enough. The board has noted it.",
  calibrationDone: "The board knows your range now. Return to the middle, and the first question will appear.",
  calibrationTooSmall:
    "The board needs a little more room to play safely. Move a touch further, only where it's comfortable, and we'll warm up again.",
  holdStill: "Turn toward the answer you believe, then hold still while the ring fills.",
  rest: "Return to the middle. The next question is on its way.",
  correct: "Correct. The spirits are impressed, which is rare.",
  wrong: "Not that one. The board forgives you. Return to the middle for the next question.",
  edge: "That's the edge of your range. Ease back toward the middle.",
  finished: "That's all for tonight. Rest your neck. Your progress stays on this device.",
  loadError: "This game would not open. Check that its folder is complete, then choose a game again.",
  // Onboarding, one line at a time.
  welcome1: "Welcome to the Spirit Board",
  startCamera: "Let's start your camera",
  ready: "Today we'll exercise safely within this range, and play a little game together. There may be a few spooky sounds.",
  // Short lines for the full-screen game: at most a few words on screen.
  returnMiddle: "Return to the middle",
  correctShort: "Correct",
  hintSlower: "A little slower",
  hintEdge: "Back toward the middle",
} as const;

export function pauseLine(reason: PauseReason): string {
  switch (reason) {
    case "jerk":
      return "Slowly, now. The spirits prefer a gentle pace. Ease back toward the middle and we'll carry on.";
    case "stale-pose":
    case "unreliable-pose":
      return "The board has lost sight of you. Sit facing the screen, with your face in the light, and we'll carry on.";
    case "no-camera":
      return "The camera is asleep. Allow camera access in your browser, or choose \"Mouse or arrow keys\" to play without it.";
    case "manual":
      return "The board will wait. Press Resume when you're ready.";
  }
}

/** Safety pauses clear themselves; only a manual pause needs a button. */
export function pauseResumesItself(reason: PauseReason): boolean {
  return reason !== "manual" && reason !== "no-camera";
}

/** One short on-screen line for a pause; the voice (or a panel) carries any more. */
export function pauseShort(reason: PauseReason): string {
  switch (reason) {
    case "jerk":
      return "Slowly. Ease back toward the middle.";
    case "stale-pose":
    case "unreliable-pose":
      return "Face the screen, with your face in the light.";
    case "no-camera":
      return "The camera is asleep.";
    case "manual":
      return "Paused";
  }
}

/** The recorded warm-up line for one side, by its recipe voice id. */
export function warmupVoiceId(axis: RecipeAxis, dir: Direction): "warmupLeft" | "warmupRight" | "warmupDown" | "warmupUp" | "warmupTiltLeft" | "warmupTiltRight" {
  switch (axis) {
    case "yaw":
      return dir === "negative" ? "warmupLeft" : "warmupRight";
    case "pitch":
      return dir === "negative" ? "warmupDown" : "warmupUp";
    case "roll":
      return dir === "negative" ? "warmupTiltLeft" : "warmupTiltRight";
  }
}
