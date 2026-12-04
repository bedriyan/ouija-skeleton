import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ALLOWED = /^(GEMINI_[A-Z_]+|FORGE_[A-Z_]+)$/;

export type EnvLoadResult = { ok: true; source: string | null } | { ok: false; reason: string };

/** Parse KEY=VALUE lines. Exported for tests. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    let v = m[2] as string;
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1] as string] = v;
  }
  return out;
}

/**
 * Load GEMINI_* / FORGE_* variables from an env file into process.env, without
 * overriding variables that are already set. Never prints or returns a value.
 */
export function loadForgeEnv(options: { envFileArg?: string } = {}): EnvLoadResult {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, "../../..");
  const candidates = [
    options.envFileArg,
    process.env.FORGE_ENV_FILE,
    resolve(repoRoot, ".env"),
    resolve(repoRoot, "../kiro-hackathon/.env"),
  ].filter((c): c is string => typeof c === "string" && c !== "");

  const file = candidates.find((c) => existsSync(c));
  if (file) {
    const vars = parseEnvFile(readFileSync(file, "utf8"));
    for (const [k, v] of Object.entries(vars)) {
      if (ALLOWED.test(k) && process.env[k] === undefined && v !== "") process.env[k] = v;
    }
  }
  if (!process.env.GEMINI_API_KEY) {
    return { ok: false, reason: "GEMINI_API_KEY is not set (checked --env-file, FORGE_ENV_FILE, repo .env, ../kiro-hackathon/.env)" };
  }
  return { ok: true, source: file ?? null };
}

/** Remove the API key (and anything shaped like one) from text before it is logged. */
export function redactSecrets(text: string): string {
  let out = text;
  const key = process.env.GEMINI_API_KEY;
  if (key) out = out.split(key).join("[redacted]");
  return out.replace(/AIza[0-9A-Za-z_-]{20,}/g, "[redacted]");
}
