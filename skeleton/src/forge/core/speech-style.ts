import type { SpeechKind } from "../provider.js";

/** Emotion for each kind of ghost line, in plain words for the TTS model. */
export const EMOTION: Record<SpeechKind, string> = {
  question: "calm, mysterious, slow and hushed, curious",
  hint: "gentle, conspiratorial, soft whisper, encouraging",
  correct: "warm, delighted, kind and proud, a little brighter",
  wrong: "teasing but kind, playful and soft, never mocking",
};

/** Same seed for every line so the ghost sounds like one character. */
export const VOICE_SEED = 7;
