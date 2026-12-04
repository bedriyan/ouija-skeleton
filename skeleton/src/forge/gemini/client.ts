import { decodeAudioPayload, pcmToWav } from "../core/audio.js";
import { FatalForgeError } from "../core/errors.js";
import type { ForgeProvider, GeneratedImage } from "../provider.js";
import { handle } from "./gateway.js";

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const unb64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

function obj(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null) throw new Error("gateway returned a non-object");
  return v as Record<string, unknown>;
}

async function readResponse(res: Response): Promise<unknown> {
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return json;
  const err = (typeof json === "object" && json !== null ? (json as { error?: { code?: string; message?: string } }).error : undefined) ?? {};
  const message = `gemini ${res.status}: ${err.message ?? "request failed"}`;
  // Missing/rejected key or no credits cannot be fixed by retrying.
  if (err.code === "missing-key" || err.code === "key-rejected" || err.code === "billing") throw new FatalForgeError(message);
  throw new Error(message);
}

async function send(body: unknown): Promise<Record<string, unknown>> {
  return obj(await readResponse(await handle(new Request("http://localhost/gemini", { method: "POST", body: JSON.stringify(body) }))));
}

/** Optional provider: Gemini, called in-process with GEMINI_API_KEY from the environment. */
export function geminiProvider(): ForgeProvider {
  return {
    name: "gemini",
    async generateStructuredJson({ prompt }) {
      return (await send({ op: "text-json", prompt })).json;
    },
    async generateImage({ prompt, aspectRatio }) {
      const r = await send({ op: "image", prompt, aspectRatio });
      if (typeof r.dataBase64 !== "string") throw new Error("no image data");
      const mimeType = r.mimeType === "image/jpeg" || r.mimeType === "image/webp" ? r.mimeType : "image/png";
      return { bytes: unb64(r.dataBase64), mimeType } satisfies GeneratedImage;
    },
    async judgeImage({ image, rubricPrompt }) {
      const r = await send({ op: "judge-image", imageBase64: b64(image.bytes), mimeType: image.mimeType, rubricPrompt });
      return { passed: r.passed === true, reason: typeof r.reason === "string" ? r.reason : "" };
    },
    async synthesizeSpeech({ text }) {
      const r = await send({ op: "speech", text });
      if (typeof r.dataBase64 !== "string" || typeof r.mimeType !== "string") throw new Error("no audio data");
      const d = decodeAudioPayload(r.mimeType, unb64(r.dataBase64));
      if ("error" in d) throw new Error(d.error);
      return d;
    },
    async transcribeAudio({ pcm, sampleRateHz }) {
      const r = await send({ op: "transcribe", wavBase64: b64(pcmToWav(pcm, sampleRateHz)) });
      return { text: typeof r.text === "string" ? r.text : "" };
    },
  };
}
