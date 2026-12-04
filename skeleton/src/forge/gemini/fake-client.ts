/** Test double. Never imported by production code. */
import { FatalForgeError } from "../core/errors.js";
import type { GeminiClient, GeneratedImage } from "./client.js";

export interface FakeOptions {
  extraction?: unknown;
  questions?: (count: number, call: number) => unknown;
  /** Return true to make a call fail this time. */
  failImage?: (call: number) => boolean;
  failJudge?: (call: number) => boolean;
  failSpeech?: (call: number) => boolean;
  /** Override transcript for a spoken text. */
  transcript?: (spoken: string, call: number) => string;
  fatal?: boolean;
}

export const GOOD_EXTRACTION = {
  movements: [{ axis: "yaw", amplitudeDeg: 30, reps: 4, dwellSeconds: 3 }],
  patient: { ageDescriptor: "68-year-old woman", audience: "senior", language: "en", topics: ["Ottoman history"] },
  theme: { title: "Whispers of the Sultans", variant: "classic", visualMotifs: "tulips, domes, tiles" },
};

export function goodQuestions(count: number, offset = 0): unknown {
  return {
    questions: Array.from({ length: count }, (_, i) => ({
      text: `Question number ${offset + i + 1}?`,
      options: [
        { text: `Right ${offset + i}`, isCorrect: true },
        { text: `Wrong ${offset + i}`, isCorrect: false },
      ],
      hint: `Hint ${offset + i + 1}`,
      correctReaction: `Well done ${offset + i + 1}`,
      wrongReaction: `Never mind ${offset + i + 1}`,
    })),
  };
}

/** A tone that fades to silence, like real speech ending. */
export function tonePcm(seconds = 1, rate = 24000, fade = true): Int16Array {
  const n = Math.floor(seconds * rate);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const env = fade ? Math.min(1, (n - i) / (rate * 0.15)) : 1;
    pcm[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 12000 * env);
  }
  return pcm;
}

export class FakeGeminiClient implements GeminiClient {
  calls = { text: 0, image: 0, judge: 0, speech: 0, transcribe: 0 };
  private lastSpoken = "";
  constructor(private readonly o: FakeOptions = {}) {}

  async generateStructuredJson({ prompt }: { prompt: string }): Promise<unknown> {
    if (this.o.fatal) throw new FatalForgeError("no key");
    this.calls.text++;
    if (prompt.includes("EXTRACT")) return this.o.extraction ?? GOOD_EXTRACTION;
    const count = Number(/COUNT=(\d+)/.exec(prompt)?.[1] ?? "1");
    return this.o.questions ? this.o.questions(count, this.calls.text) : goodQuestions(count);
  }
  async generateImage(): Promise<GeneratedImage> {
    this.calls.image++;
    if (this.o.failImage?.(this.calls.image)) throw new Error("image failed");
    return { bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]), mimeType: "image/png" };
  }
  async judgeImage(): Promise<{ passed: boolean; reason: string }> {
    this.calls.judge++;
    return this.o.failJudge?.(this.calls.judge) ? { passed: false, reason: "blurry" } : { passed: true, reason: "ok" };
  }
  async synthesizeSpeech({ text }: { text: string }): Promise<{ pcm: Int16Array; sampleRateHz: number }> {
    this.calls.speech++;
    if (this.o.failSpeech?.(this.calls.speech)) return { pcm: new Int16Array(24000), sampleRateHz: 24000 };
    this.lastSpoken = text;
    return { pcm: tonePcm(), sampleRateHz: 24000 };
  }
  async transcribeAudio(): Promise<{ text: string }> {
    this.calls.transcribe++;
    return { text: this.o.transcript ? this.o.transcript(this.lastSpoken, this.calls.transcribe) : this.lastSpoken };
  }
}
