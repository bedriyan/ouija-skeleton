import { FatalForgeError } from "../core/errors.js";
import { decodeAudioPayload, pcmToWav } from "../core/audio.js";
import { handle } from "../../../server/gemini-gateway.js";

export interface GeneratedImage {
  bytes: Uint8Array;
  mimeType: "image/png" | "image/jpeg" | "image/webp";
}

export interface GeminiClient {
  generateStructuredJson(input: { prompt: string }): Promise<unknown>;
  generateImage(input: { prompt: string; aspectRatio: "3:2" | "1:1" }): Promise<GeneratedImage>;
  judgeImage(input: { image: GeneratedImage; rubricPrompt: string }): Promise<{ passed: boolean; reason: string }>;
  synthesizeSpeech(input: { text: string }): Promise<{ pcm: Int16Array; sampleRateHz: number }>;
  transcribeAudio(input: { pcm: Int16Array; sampleRateHz: number }): Promise<{ text: string }>;
}

/** Sends one JSON request to the gateway and returns the parsed JSON body. */
export type Transport = (body: unknown) => Promise<unknown>;

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const unb64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

function obj(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null) throw new Error("gateway returned a non-object");
  return v as Record<string, unknown>;
}

export function clientFromTransport(send: Transport): GeminiClient {
  return {
    async generateStructuredJson({ prompt }) {
      return obj(await send({ op: "text-json", prompt })).json;
    },
    async generateImage({ prompt, aspectRatio }) {
      const r = obj(await send({ op: "image", prompt, aspectRatio }));
      if (typeof r.dataBase64 !== "string") throw new Error("no image data");
      const mimeType = r.mimeType === "image/jpeg" || r.mimeType === "image/webp" ? r.mimeType : "image/png";
      return { bytes: unb64(r.dataBase64), mimeType };
    },
    async judgeImage({ image, rubricPrompt }) {
      const r = obj(await send({ op: "judge-image", imageBase64: b64(image.bytes), mimeType: image.mimeType, rubricPrompt }));
      return { passed: r.passed === true, reason: typeof r.reason === "string" ? r.reason : "" };
    },
    async synthesizeSpeech({ text }) {
      const r = obj(await send({ op: "speech", text }));
      if (typeof r.dataBase64 !== "string" || typeof r.mimeType !== "string") throw new Error("no audio data");
      const d = decodeAudioPayload(r.mimeType, unb64(r.dataBase64));
      if ("error" in d) throw new Error(d.error);
      return d;
    },
    async transcribeAudio({ pcm, sampleRateHz }) {
      const r = obj(await send({ op: "transcribe", wavBase64: b64(pcmToWav(pcm, sampleRateHz)) }));
      return { text: typeof r.text === "string" ? r.text : "" };
    },
  };
}

async function readResponse(res: Response): Promise<unknown> {
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return json;
  const err = (typeof json === "object" && json !== null ? (json as { error?: { code?: string; message?: string } }).error : undefined) ?? {};
  const message = `gateway ${res.status}: ${err.message ?? "request failed"}`;
  // Missing/rejected key or token cannot be fixed by retrying.
  if (err.code === "missing-key" || err.code === "key-rejected" || err.code === "billing" || err.code === "unauthorized") throw new FatalForgeError(message);
  throw new Error(message);
}

/** Talks to a deployed (or `vercel dev`) gateway over HTTP. */
export function httpClient(url: string, token?: string): GeminiClient {
  return clientFromTransport(async (body) =>
    readResponse(
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { "x-forge-token": token } : {}) },
        body: JSON.stringify(body),
      }),
    ),
  );
}

/** Runs the same gateway handler in this process. Reads GEMINI_API_KEY from process.env. */
export function inProcessClient(): GeminiClient {
  return clientFromTransport(async (body) =>
    readResponse(await handle(new Request("http://localhost/api/gemini", { method: "POST", body: JSON.stringify(body) }))),
  );
}
