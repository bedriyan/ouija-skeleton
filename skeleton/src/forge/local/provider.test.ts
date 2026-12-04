import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pcmToWav } from "../core/audio.js";
import { FatalForgeError } from "../core/errors.js";
import { tonePcm } from "../gemini/fake-client.js";
import type { Exec } from "./exec.js";
import { LOCAL_TIMEOUTS, localProvider } from "./provider.js";

type Call = { command: string; args: string[]; timeoutMs: number };

function setup(handler: (c: Call) => string | Promise<string>) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const exec: Exec = async (command, args, options) => {
    const call = { command, args: [...args], timeoutMs: options.timeoutMs };
    calls.push(call);
    options.onStderrLine?.("another job is running, waiting...");
    return { stdout: await handler(call), stderr: "" };
  };
  return { calls, logs, provider: localProvider({ exec, log: (m) => logs.push(m) }) };
}
const arg = (c: Call, name: string) => c.args[c.args.indexOf(name) + 1];

describe("local provider", () => {
  it("asks llm-gen for JSON through a prompt file and parses a noisy reply", async () => {
    let promptText = "";
    const { provider, calls } = setup((c) => {
      promptText = readFileSync(arg(c, "--prompt-file") as string, "utf8");
      return '<think>plan</think>Here you go:\n```json\n{"movements":[]}\n```';
    });
    expect(await provider.generateStructuredJson({ prompt: "P $(rm -rf /) `x`", task: "extract" })).toEqual({ movements: [] });
    expect(promptText).toBe("P $(rm -rf /) `x`");
    expect(calls[0]?.command).toBe("llm-gen");
    expect(calls[0]?.timeoutMs).toBe(LOCAL_TIMEOUTS.llm);
    expect(calls[0]?.timeoutMs).toBeGreaterThanOrEqual(10 * 60_000);
  });

  it("uses a lower temperature for extraction and verification than for writing questions", async () => {
    const s = setup(() => "{}");
    for (const task of ["extract", "questions", "verify"] as const) await s.provider.generateStructuredJson({ prompt: "p", task });
    const t = s.calls.map((c) => Number(arg(c, "--temp")));
    expect(t[0]).toBeLessThan(t[1] as number);
    expect(t[2]).toBeLessThan(t[1] as number);
  });

  it("voices each kind with its own emotion, a fixed seed, and reads the WAV back", async () => {
    const { provider, calls } = setup((c) => {
      writeFileSync(arg(c, "--out") as string, pcmToWav(tonePcm(1, 24000), 24000));
      return "";
    });
    const kinds = ["question", "hint", "correct", "wrong"] as const;
    for (const kind of kinds) {
      const r = await provider.synthesizeSpeech({ text: "Hello there", kind });
      expect(r.sampleRateHz).toBe(24000);
      expect(r.pcm.length).toBe(24000);
    }
    const emotions = calls.map((c) => arg(c, "--emotion"));
    expect(new Set(emotions).size).toBe(4);
    expect(emotions[0]).toMatch(/calm.*mysterious/);
    expect(emotions[2]).toMatch(/warm/);
    expect(emotions[3]).toMatch(/teasing but kind/);
    expect(new Set(calls.map((c) => arg(c, "--seed"))).size).toBe(1);
    expect(calls.every((c) => c.command === "voice-gen" && !c.args.includes("--voice"))).toBe(true);
  });

  it("transcribes with voice-gen --transcribe", async () => {
    const { provider, calls } = setup(() => "  Who built the Blue Mosque?\n");
    const r = await provider.transcribeAudio({ pcm: tonePcm(1), sampleRateHz: 24000 });
    expect(r.text).toBe("Who built the Blue Mosque?");
    expect(calls[0]?.args[0]).toBe("--transcribe");
  });

  it("generates images with flux-gen at the right size and reads the file", async () => {
    const { provider, calls } = setup((c) => {
      writeFileSync(arg(c, "--out") as string, new Uint8Array([137, 80, 78, 71]));
      return "";
    });
    const img = await provider.generateImage({ prompt: "a board", aspectRatio: "3:2" });
    expect(img.mimeType).toBe("image/png");
    expect([arg(calls[0] as Call, "--width"), arg(calls[0] as Call, "--height")]).toEqual(["1536", "1024"]);
    expect(calls[0]?.timeoutMs).toBe(LOCAL_TIMEOUTS.image);
  });

  it("logs progress with timings", async () => {
    const s = setup(() => "{}");
    await s.provider.generateStructuredJson({ prompt: "p", task: "verify" });
    expect(s.logs.some((l) => l.includes("llm-gen (verify): running"))).toBe(true);
    expect(s.logs.some((l) => /done in \d+s/.test(l))).toBe(true);
    expect(s.logs.some((l) => l.includes("another job is running"))).toBe(true);
  });

  it("passes failures through so the forge can retry, and treats a missing command as fatal", async () => {
    const s = setup(() => { throw new Error("llm-gen failed (exit 1)"); });
    await expect(s.provider.generateStructuredJson({ prompt: "p", task: "extract" })).rejects.toThrow("exit 1");
    const missing = localProvider({ exec: async () => { throw new FatalForgeError("llm-gen was not found on PATH"); } });
    await expect(missing.generateStructuredJson({ prompt: "p", task: "extract" })).rejects.toBeInstanceOf(FatalForgeError);
  });
});
