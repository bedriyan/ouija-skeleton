import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pcmToWav, wavToPcm } from "../core/audio.js";
import { checkImageBytes } from "../core/image-check.js";
import { extractJson } from "../core/json-extract.js";
import { EMOTION, VOICE_SEED } from "../core/speech-style.js";
import type { ForgeProvider, GeneratedImage, JsonTask } from "../provider.js";
import { nodeExec, type Exec } from "./exec.js";

const MINUTE = 60_000;

/**
 * The machine behind these commands runs one job at a time and the commands
 * wait in its queue (up to ~10 minutes) before starting, so every timeout is
 * generous.
 */
export const LOCAL_TIMEOUTS = { llm: 20 * MINUTE, voice: 20 * MINUTE, transcribe: 20 * MINUTE, image: 40 * MINUTE } as const;

const TASK: Record<JsonTask, { temp: number; maxTokens: number }> = {
  extract: { temp: 0.1, maxTokens: 1200 },
  questions: { temp: 0.7, maxTokens: 3500 },
  verify: { temp: 0.1, maxTokens: 400 },
};

const SYSTEM = "You are a careful assistant. Reply with a single JSON value and nothing else: no prose, no explanation.";

export interface LocalOptions {
  exec?: Exec;
  /** Progress lines: what is running, how long it took, queue notices. */
  log?: (message: string) => void;
  /** Voice description for voice-gen. Unset uses voice-gen's own default ghost voice. */
  voice?: string;
  imageModel?: "klein" | "zit";
}

export function localProvider(options: LocalOptions = {}): ForgeProvider {
  const exec = options.exec ?? nodeExec;
  const log = options.log ?? (() => {});
  const dir = mkdtempSync(join(tmpdir(), "forge-local-"));
  let n = 0;
  const tmp = (name: string) => join(dir, `${++n}-${name}`);

  async function run(label: string, command: string, args: string[], timeoutMs: number): Promise<string> {
    const started = Date.now();
    log(`${label}: running (waits if the machine is busy)...`);
    try {
      const { stdout } = await exec(command, args, { timeoutMs, onStderrLine: (l) => log(`${label}: ${l}`) });
      log(`${label}: done in ${Math.round((Date.now() - started) / 1000)}s`);
      return stdout;
    } catch (err) {
      log(`${label}: failed after ${Math.round((Date.now() - started) / 1000)}s`);
      throw err;
    }
  }

  return {
    name: "local",

    async generateStructuredJson({ prompt, task }) {
      const file = tmp("prompt.txt");
      writeFileSync(file, prompt);
      const t = TASK[task];
      const out = await run(`llm-gen (${task})`, "llm-gen", ["--prompt-file", file, "--system", SYSTEM, "--max-tokens", String(t.maxTokens), "--temp", String(t.temp)], LOCAL_TIMEOUTS.llm);
      return extractJson(out);
    },

    async generateImage({ prompt, aspectRatio }) {
      const out = tmp("image.png");
      const [width, height] = aspectRatio === "3:2" ? [1536, 1024] : [1024, 1024];
      await run("flux-gen", "flux-gen", ["--out", out, "--prompt", prompt, "--model", options.imageModel ?? "klein", "--width", String(width), "--height", String(height)], LOCAL_TIMEOUTS.image);
      return { bytes: new Uint8Array(readFileSync(out)), mimeType: "image/png" } satisfies GeneratedImage;
    },

    // No vision model on this path: only a sanity check for broken or blank output.
    async judgeImage({ image }) {
      return checkImageBytes(image.bytes);
    },

    async synthesizeSpeech({ text, kind }) {
      const out = tmp("line.wav");
      const args = ["--out", out, "--text", text, "--emotion", EMOTION[kind], "--seed", String(VOICE_SEED)];
      if (options.voice) args.push("--voice", options.voice);
      await run(`voice-gen (${kind})`, "voice-gen", args, LOCAL_TIMEOUTS.voice);
      const decoded = wavToPcm(new Uint8Array(readFileSync(out)));
      if (!decoded) throw new Error("voice-gen wrote a WAV file in a format the forge cannot read");
      return decoded;
    },

    async transcribeAudio({ pcm, sampleRateHz }) {
      const file = tmp("check.wav");
      writeFileSync(file, pcmToWav(pcm, sampleRateHz));
      const out = await run("voice-gen (transcribe)", "voice-gen", ["--transcribe", file], LOCAL_TIMEOUTS.transcribe);
      return { text: out.trim() };
    },
  };
}
