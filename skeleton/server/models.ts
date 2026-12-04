/**
 * The ONE place Gemini model names live. Verified against
 * https://aistudio.google.com/docs/models (December 2026).
 * Do not use gemini-2.5-* (deprecated) or Imagen (shut down).
 */
export interface ModelNames {
  text: string;
  judge: string;
  image: string;
  speech: string;
  transcribe: string;
  voice: string;
}

export const DEFAULT_MODELS: ModelNames = {
  text: "gemini-3.8-flash",
  judge: "gemini-3.8-flash",
  image: "gemini-3.1-flash-image",
  speech: "gemini-3.8-flash-tts",
  // Transcribe-back uses the multimodal text model with audio input.
  transcribe: "gemini-3.8-flash",
  voice: "Zephyr",
};

export function resolveModels(env: Record<string, string | undefined>): ModelNames {
  return {
    text: env.GEMINI_TEXT_MODEL || DEFAULT_MODELS.text,
    judge: env.GEMINI_JUDGE_MODEL || DEFAULT_MODELS.judge,
    image: env.GEMINI_IMAGE_MODEL || DEFAULT_MODELS.image,
    speech: env.GEMINI_TTS_MODEL || DEFAULT_MODELS.speech,
    transcribe: env.GEMINI_TRANSCRIBE_MODEL || DEFAULT_MODELS.transcribe,
    voice: env.GEMINI_VOICE || DEFAULT_MODELS.voice,
  };
}
