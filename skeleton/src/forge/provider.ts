/** Seam between the forge and whatever generates content. Local open-source models are the default. */

export interface GeneratedImage {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
}

/** The kinds of ghost line. A provider may voice each with its own emotion. */
export type SpeechKind = "question" | "hint" | "correct" | "wrong" | "intro" | "outro" | "warning";

export type JsonTask = "extract" | "questions" | "verify";

export interface ForgeProvider {
  readonly name: string;
  generateStructuredJson(input: { prompt: string; task: JsonTask }): Promise<unknown>;
  generateImage(input: { prompt: string; aspectRatio: "3:2" | "1:1" }): Promise<GeneratedImage>;
  judgeImage(input: { image: GeneratedImage; rubricPrompt: string }): Promise<{ passed: boolean; reason: string }>;
  synthesizeSpeech(input: { text: string; kind: SpeechKind }): Promise<{ pcm: Int16Array; sampleRateHz: number }>;
  transcribeAudio(input: { pcm: Int16Array; sampleRateHz: number }): Promise<{ text: string }>;
}
