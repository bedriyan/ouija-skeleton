import { resolve } from "node:path";
import { loadForgeEnv, redactSecrets } from "./env.js";
import { httpClient, inProcessClient } from "./gemini/client.js";
import { FatalForgeError } from "./core/errors.js";
import { runForge } from "./orchestrator.js";
import { writeGameFolder } from "./output-writer.js";

export interface CliArgs {
  prescription?: string;
  out?: string;
  envFile?: string;
  gatewayUrl?: string;
  questions?: number;
  force: boolean;
}

export function parseArgs(argv: readonly string[]): CliArgs | { error: string } {
  const args: CliArgs = { force: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    try {
      if (a === "--out") args.out = value();
      else if (a === "--env-file") args.envFile = value();
      else if (a === "--gateway-url") args.gatewayUrl = value();
      else if (a === "--questions") {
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
  'Usage: npm run forge -- "<prescription>" --out apps/<name> [--questions N] [--env-file path] [--gateway-url url] [--force]';

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if ("error" in args) {
    console.error(`${args.error}\n${USAGE}`);
    return 2;
  }
  if (!args.prescription) {
    console.error(`Please give a prescription in quotes.\n${USAGE}`);
    return 2;
  }
  const env = loadForgeEnv({ envFileArg: args.envFile });
  if (!env.ok && !args.gatewayUrl) {
    console.error(env.reason);
    return 1;
  }
  const base = process.env.INIT_CWD ?? process.cwd();
  const out = resolve(base, args.out ?? "skeleton/scratch/game");
  const client = args.gatewayUrl ? httpClient(args.gatewayUrl, process.env.FORGE_GATEWAY_TOKEN) : inProcessClient();

  try {
    const result = await runForge(args.prescription, client, {
      questionCount: args.questions,
      onProgress: (m) => console.log(m),
    });
    if ("error" in result) {
      console.error(result.error);
      return 1;
    }
    writeGameFolder(out, result, { force: args.force });
    const s = result.log.summary;
    console.log(`Done: ${out}`);
    console.log(`  accepted ${s.accepted}, rejected attempts ${s.rejectedAttempts}, fell back ${s.fellBack}`);
    return 0;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(err instanceof FatalForgeError ? `Stopped: ${redactSecrets(msg)}` : `Failed: ${redactSecrets(msg)}`);
    return 1;
  }
}
