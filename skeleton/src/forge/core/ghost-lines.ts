import type { Audience } from "./types.js";

/**
 * Fixed ghost lines every game voices. Fixed on purpose: they are safety-adjacent
 * (the edge warning), so they are reviewed text, not model output. Each says what
 * to do next, is never scary, and never frames a pause as the player's failure.
 */
export interface GhostLines {
  intro: string;
  outro: string;
  /** Played softly as the head nears the edge of the calibrated range. */
  edgeWarning: string;
}

export function ghostLines(audience: Audience): GhostLines {
  if (audience === "child") {
    return {
      intro: "Hello, little explorer! Sit comfy and look at the candle. When I ask a question, gently turn your head toward your answer. No rush at all!",
      outro: "Hooray, you did it! The ghosts loved playing with you. Sit back and have a little rest. Come back soon!",
      edgeWarning: "Easy now, friend. Come back toward the middle, nice and slow. There is no hurry.",
    };
  }
  return {
    intro: "Good evening, friend. Sit comfortably and look at the candle. I will ask a question, and you answer by turning your head gently toward your choice. Take it slowly.",
    outro: "Well done, friend. The spirits enjoyed your company. Sit back, relax, and come and visit again soon.",
    edgeWarning: "Easy now, friend. Come back toward the middle, nice and slow. There is no hurry.",
  };
}
