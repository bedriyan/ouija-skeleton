/**
 * The only code in the repo that talks to Gemini and the only code that reads
 * GEMINI_API_KEY. Self-contained so it deploys as a single Vercel function
 * with `skeleton/server` as the project root.
 *
 * Never logs the key, request bodies, or Gemini response bodies.
 */
import { resolveModels } from "./models.js";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_CHARS = 20_000;

export type GatewayRequest =
  | { op: "text-json"; prompt: string }
  | { op: "image"; prompt: string; aspectRatio: "3:2" | "1:1" }
  | { op: "judge-image"; imageBase64: string; mimeType: ImageMime; rubricPrompt: string }
  | { op: "speech"; text: string }
  | { op: "transcribe"; wavBase64: string };

type ImageMime = "image/png" | "image/jpeg" | "image/webp";
const IMAGE_MIMES: readonly string[] = ["image/png", "image/jpeg", "image/webp"];

type ErrorCode = "bad-request" | "missing-key" | "key-rejected" | "billing" | "upstream-error" | "empty-result" | "method-not-allowed" | "unauthorized";

function fail(status: number, code: ErrorCode, message: string): Response {
  return Response.json({ error: { code, message } }, { status });
}

function env(): Record<string, string | undefined> {
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
}

function parseRequest(body: unknown): GatewayRequest | string {
  if (typeof body !== "object" || body === null) return "body must be a JSON object";
  const b = body as Record<string, unknown>;
  const str = (k: string, max = MAX_TEXT_CHARS) => typeof b[k] === "string" && (b[k] as string).length > 0 && (b[k] as string).length <= max;
  switch (b.op) {
    case "text-json":
      return str("prompt") ? { op: "text-json", prompt: b.prompt as string } : "prompt required";
    case "image":
      return str("prompt") && (b.aspectRatio === "3:2" || b.aspectRatio === "1:1")
        ? { op: "image", prompt: b.prompt as string, aspectRatio: b.aspectRatio }
        : "prompt and aspectRatio (3:2 | 1:1) required";
    case "judge-image":
      return str("imageBase64", MAX_BODY_BYTES) && str("rubricPrompt") && IMAGE_MIMES.includes(b.mimeType as string)
        ? { op: "judge-image", imageBase64: b.imageBase64 as string, mimeType: b.mimeType as ImageMime, rubricPrompt: b.rubricPrompt as string }
        : "imageBase64, mimeType (png|jpeg|webp) and rubricPrompt required";
    case "speech":
      return str("text", 2000) ? { op: "speech", text: b.text as string } : "text required (max 2000 chars)";
    case "transcribe":
      return str("wavBase64", MAX_BODY_BYTES) ? { op: "transcribe", wavBase64: b.wavBase64 as string } : "wavBase64 required";
    default:
      return "unknown op";
  }
}

interface Part {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

async function callModel(model: string, apiKey: string, payload: unknown): Promise<{ parts: Part[] } | Response> {
  let res: globalThis.Response;
  try {
    res = await fetch(`${API_ROOT}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(payload),
    });
  } catch {
    return fail(502, "upstream-error", "could not reach Gemini");
  }
  if (res.status === 401 || res.status === 403) return fail(401, "key-rejected", "Gemini rejected the API key");
  if (res.status === 402) return fail(402, "billing", "Gemini account has no credits left (HTTP 402). Top up billing in AI Studio.");
  if (!res.ok) return fail(502, "upstream-error", `Gemini returned HTTP ${res.status}`);
  const json = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: Part[] } }[] } | null;
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!parts || parts.length === 0) return fail(502, "empty-result", "Gemini returned no content");
  return { parts };
}

const textOf = (parts: Part[]): string => parts.map((p) => p.text ?? "").join("");

function stripFences(s: string): string {
  return s.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

export async function handle(request: Request): Promise<Response> {
  if (request.method !== "POST") return fail(405, "method-not-allowed", "POST only");

  const e = env();
  const token = e.FORGE_GATEWAY_TOKEN;
  if (token && request.headers.get("x-forge-token") !== token) return fail(401, "unauthorized", "missing or wrong gateway token");

  const apiKey = e.GEMINI_API_KEY;
  if (!apiKey) return fail(503, "missing-key", "GEMINI_API_KEY is not configured on the server");

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return fail(400, "bad-request", "body too large");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, "bad-request", "body is not valid JSON");
  }
  const req = parseRequest(body);
  if (typeof req === "string") return fail(400, "bad-request", req);

  const models = resolveModels(e);

  switch (req.op) {
    case "text-json": {
      const r = await callModel(models.text, apiKey, {
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.7 },
      });
      if (r instanceof Response) return r;
      try {
        return Response.json({ json: JSON.parse(stripFences(textOf(r.parts))) });
      } catch {
        return fail(502, "empty-result", "Gemini did not return valid JSON");
      }
    }
    case "image": {
      const r = await callModel(models.image, apiKey, {
        contents: [{ role: "user", parts: [{ text: req.prompt }] }],
        generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: req.aspectRatio } },
      });
      if (r instanceof Response) return r;
      const img = r.parts.find((p) => p.inlineData?.data);
      if (!img?.inlineData) return fail(502, "empty-result", "no image in response");
      return Response.json({ mimeType: img.inlineData.mimeType, dataBase64: img.inlineData.data });
    }
    case "judge-image": {
      const r = await callModel(models.judge, apiKey, {
        contents: [{ role: "user", parts: [{ inlineData: { mimeType: req.mimeType, data: req.imageBase64 } }, { text: req.rubricPrompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0 },
      });
      if (r instanceof Response) return r;
      try {
        const v = JSON.parse(stripFences(textOf(r.parts))) as { passed?: unknown; reason?: unknown };
        return Response.json({ passed: v.passed === true, reason: typeof v.reason === "string" ? v.reason.slice(0, 300) : "" });
      } catch {
        return fail(502, "empty-result", "judge did not return valid JSON");
      }
    }
    case "speech": {
      const r = await callModel(models.speech, apiKey, {
        contents: [{ role: "user", parts: [{ text: req.text }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: models.voice } } },
        },
      });
      if (r instanceof Response) return r;
      const a = r.parts.find((p) => p.inlineData?.data);
      if (!a?.inlineData) return fail(502, "empty-result", "no audio in response");
      return Response.json({ mimeType: a.inlineData.mimeType, dataBase64: a.inlineData.data });
    }
    case "transcribe": {
      const r = await callModel(models.transcribe, apiKey, {
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType: "audio/wav", data: req.wavBase64 } },
              { text: "Transcribe this audio exactly, word for word. Output only the transcript. If it is silent or unintelligible, output nothing." },
            ],
          },
        ],
        generationConfig: { temperature: 0 },
      });
      if (r instanceof Response) return r;
      return Response.json({ text: textOf(r.parts).trim() });
    }
  }
}
