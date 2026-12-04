import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FatalForgeError } from "./core/errors.js";
import { IMAGE_SPECS, type ImageKey } from "./core/image-prompt.js";
import { loadForgeEnv, redactSecrets } from "./env.js";
import { geminiProvider } from "./gemini/client.js";
import { localProvider } from "./local/provider.js";
import { runForge } from "./orchestrator.js";
import { writeGameFolder } from "./output-writer.js";
import type { ForgeProvider } from "./provider.js";

export type ProviderName = "local" | "gemini";

export interface CliArgs {
  prescription?: string;
  out?: string;
  envFile?: string;
  provider: ProviderName;
  ownArt: ImageKey[];
  questions?: number;
  force: boolean;
}

const IMAGE_KEYS = IMAGE_SPECS.map((s) => s.key);

export function parseArgs(argv: readonly string[], env: Record<string, string | undefined> = {}): CliArgs | { error: string } {
  const args: CliArgs = { force: false, provider: env.FORGE_PROVIDER === "gemini" ? "gemini" : "local", ownArt: [] };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    try {
      if (a === "--out") args.out = value();
      else if (a === "--env-file") args.envFile = value();
      else if (a === "--provider") {
        const v = value();
        if (v !== "local" && v !== "gemini") return { error: "--provider must be local or gemini" };
        args.provider = v;
      } else if (a === "--own-art") {
        const names = value().split(",").map((s) => s.trim()).filter(Boolean);
        const bad = names.find((n) => !(IMAGE_KEYS as string[]).includes(n));
        if (bad) return { error: `--own-art: unknown image slot "${bad}" (use ${IMAGE_KEYS.join(", ")})` };
        args.ownArt = names as ImageKey[];
      } else if (a === "--questions") {
        const n = Number(value());
        if (!Number.isInteger(n) || n < 1 || n > 30) return { error: "--questions must be a whole number from 1 to 30" };
        args.questions = n;
      } else if (a === "--force") args.force = true;
      else if (a.startsWith("--")) return { error: `unknown option ${a}` };
      else positional.push(a);
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
  if (positional.length > 0) args.prescription = positional.join(" ").trim();
  return args;
}

const USAGE =
  'Usage: npm run forge -- "<prescription>" --out apps/<name> [--questions N] [--own-art board,cover] [--provider local|gemini] [--force]';

const skeletonRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The skeleton's shared scene art for a slot, copied into the game folder. */
function readSharedArt(slot: { sharedDir: string }): { bytes: Uint8Array; ext: string } | null {
  for (const ext of ["png", "jpg", "webp"]) {
    const p = resolve(skeletonRoot, "assets", slot.sharedDir, `image.${ext}`);
    if (existsSync(p)) return { bytes: new Uint8Array(readFileSync(p)), ext };
  }
  return null;
}

function stamp(start: number): string {
  const s = Math.round((Date.now() - start) / 1000);
  return `[${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}]`;
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv, process.env);
  if ("error" in args) {
    console.error(`${args.error}\n${USAGE}`);
    return 2;
  }
  if (!args.prescription) {
    console.error(`Please give a prescription in quotes.\n${USAGE}`);
    return 2;
  }
  const start = Date.now();
  const say = (m: string) => console.log(`${stamp(start)} ${redactSecrets(m)}`);

  let provider: ForgeProvider;
  if (args.provider === "gemini") {
    const env = loadForgeEnv({ envFileArg: args.envFile });
    if (!env.ok) {
      console.error(env.reason);
      return 1;
    }
    provider = geminiProvider();
  } else {
    provider = localProvider({ log: say, voice: process.env.FORGE_VOICE || undefined });
  }
  say(`Provider: ${provider.name}`);

  const out = resolve(process.env.INIT_CWD ?? process.cwd(), args.out ?? "skeleton/scratch/game");
  try {
    const result = await runForge(args.prescription, provider, {
      questionCount: args.questions,
      ownArt: args.ownArt,
      sharedArt: readSharedArt,
      onProgress: say,
    });
    if ("error" in result) {
      console.error(result.error);
      return 1;
    }
    writeGameFolder(out, result, { force: args.force });
    const s = result.log.summary;
    say(`Done: ${out}`);
    say(`accepted ${s.accepted}, rejected attempts ${s.rejectedAttempts}, fell back ${s.fellBack}`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(err instanceof FatalForgeError ? `Stopped: ${redactSecrets(msg)}` : `Failed: ${redactSecrets(msg)}`);
    return 1;
  }
}
