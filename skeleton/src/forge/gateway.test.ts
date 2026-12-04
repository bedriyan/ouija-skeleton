import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handle } from "./gemini/gateway.js";
import { buildImagePrompt, buildStyleRubricPrompt, NO_TEXT_CLAUSE, STYLE_SENTENCE } from "./core/image-prompt.js";
import { parseEnvFile, redactSecrets } from "./env.js";
import { parseArgs } from "./cli.js";

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://x/api/gemini", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

describe("gateway", () => {
  const saved = { ...process.env };
  beforeEach(() => {
    delete process.env.GEMINI_API_KEY;
  });
  afterEach(() => {
    process.env = { ...saved };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reports a missing key with 503 and a stable code", async () => {
    const res = await handle(post({ op: "text-json", prompt: "hi" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("missing-key");
  });

  it("only accepts POST and validates the request", async () => {
    process.env.GEMINI_API_KEY = "k";
    expect((await handle(new Request("http://x", { method: "GET" }))).status).toBe(405);
    expect((await handle(post("not json"))).status).toBe(400);
    expect((await handle(post({ op: "nope" }))).status).toBe(400);
    expect((await handle(post({ op: "image", prompt: "p", aspectRatio: "9:9" }))).status).toBe(400);
  });

  it("never logs or returns the key or request text when the key is rejected", async () => {
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[A-Za-z0-9]{12,30}$/), fc.stringMatching(/^[a-z ]{5,40}$/), async (key, prompt) => {
        process.env.GEMINI_API_KEY = `AIza${key}`;
        const logs: string[] = [];
        for (const m of ["log", "error", "warn", "info", "debug"] as const) {
          vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(" ")));
        }
        vi.stubGlobal("fetch", async () => new Response(`bad key AIza${key} ${prompt}`, { status: 403 }));
        const res = await handle(post({ op: "text-json", prompt }));
        const body = await res.text();
        expect(res.status).toBe(401);
        for (const out of [body, ...logs]) {
          expect(out).not.toContain(`AIza${key}`);
          expect(out).not.toContain(prompt);
        }
        vi.restoreAllMocks();
      }),
      { numRuns: 25 },
    );
  });

  it("sends the key in a header, never in the URL", async () => {
    process.env.GEMINI_API_KEY = "secret-key";
    let seen: { url: string; headers: Headers } | undefined;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      seen = { url, headers: new Headers(init.headers) };
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] });
    });
    const res = await handle(post({ op: "text-json", prompt: "hi" }));
    expect((await res.json()).json).toEqual({ a: 1 });
    expect(seen?.url).not.toContain("secret-key");
    expect(seen?.headers.get("x-goog-api-key")).toBe("secret-key");
  });
});

describe("env helpers", () => {
  it("parses KEY=VALUE lines, quotes, comments", () => {
    expect(parseEnvFile('# c\nA=1\nexport B="two"\n C = \'3\' \nbad line')).toEqual({ A: "1", B: "two", C: "3" });
  });
  it("redacts the configured key and key-shaped strings", () => {
    process.env.GEMINI_API_KEY = "my-very-secret";
    expect(redactSecrets("x my-very-secret y AIzaABCDEFGHIJKLMNOPQRSTUV z")).toBe("x [redacted] y [redacted] z");
    delete process.env.GEMINI_API_KEY;
  });
});

describe("cli args", () => {
  it("parses prescription and options", () => {
    expect(parseArgs(["neck", "turns", "--out", "apps/x", "--questions", "3", "--force"])).toEqual({
      prescription: "neck turns", out: "apps/x", questions: 3, force: true, provider: "local", ownArt: [],
    });
    expect(parseArgs(["x", "--provider", "gemini", "--own-art", "board,cover"])).toMatchObject({ provider: "gemini", ownArt: ["board", "cover"] });
    expect(parseArgs(["x"], { FORGE_PROVIDER: "gemini" })).toMatchObject({ provider: "gemini" });
  });
  it("rejects bad input", () => {
    expect(parseArgs(["--bogus"])).toHaveProperty("error");
    expect(parseArgs(["x", "--questions", "0"])).toHaveProperty("error");
    expect(parseArgs(["x", "--out"])).toHaveProperty("error");
    expect(parseArgs(["x", "--provider", "openai"])).toHaveProperty("error");
    expect(parseArgs(["x", "--own-art", "banner"])).toHaveProperty("error");
  });
});

describe("image prompts", () => {
  it("always carry the Ouija style and the no-text instruction", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (subject, motifs) => {
        const p = buildImagePrompt(subject, motifs);
        expect(p).toContain(STYLE_SENTENCE);
        expect(p).toContain(NO_TEXT_CLAUSE);
      }),
    );
    expect(buildStyleRubricPrompt("a ghost")).toContain("NO letters");
  });
});
