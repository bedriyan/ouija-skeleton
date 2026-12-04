// Voices every line in player/public/games/demo/audio/lines.json with the local `voice-gen`
// command (default voice, ghost effect). Each clip is checked with `voice-gen --transcribe`;
// if the words differ or the end is cut off, it is remade with the next seed. The seed that
// passed is written back to lines.json. Existing clips that still pass are kept.
//   node skeleton/scripts/make-demo-voices.mjs [--force] [id ...]
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "player", "public", "games", "demo", "audio");
const manifestPath = join(dir, "lines.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const args = process.argv.slice(2);
const force = args.includes("--force");
const only = args.filter((a) => !a.startsWith("--"));
const MAX_TRIES = 6;

const NUMBERS = { 2006: "two thousand and six" };
function words(s) {
  let t = s.toLowerCase().replace(/\d{4}/g, (n) => NUMBERS[n] ?? n);
  t = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9' ]+/g, " ").replace(/\band\b/g, " ").replace(/\bcentre\b/g, "center");
  return t.split(/\s+/).filter(Boolean);
}
function same(expected, heard) {
  const a = words(expected);
  const b = words(heard);
  return a.length === b.length && a.every((w, i) => w === b[i]);
}
function transcribe(file) {
  return execFileSync("voice-gen", ["--transcribe", file], { encoding: "utf8" }).trim();
}

const stats = { clips: 0, redone: 0, attempts: 0 };
for (const line of manifest.lines) {
  if (only.length && !only.includes(line.id)) continue;
  const file = join(dir, line.file);
  mkdirSync(dirname(file), { recursive: true });
  if (!force && existsSync(file) && same(line.text, transcribe(file))) {
    console.log(`ok (kept)  ${line.id}`);
    stats.clips++;
    continue;
  }
  let seed = line.seed;
  let passed = false;
  for (let n = 0; n < MAX_TRIES && !passed; n++, seed++) {
    stats.attempts++;
    execFileSync("voice-gen", ["--out", file, "--text", line.text, "--emotion", line.emotion, "--seed", String(seed)], { stdio: "inherit" });
    const heard = transcribe(file);
    passed = same(line.text, heard);
    console.log(`${passed ? "ok  " : "FAIL"} ${line.id} seed ${seed}: ${heard}`);
    if (!passed && n === 0) stats.redone++;
    if (passed) line.seed = seed;
  }
  if (!passed) throw new Error(`${line.id}: no seed passed in ${MAX_TRIES} tries`);
  stats.clips++;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(JSON.stringify(stats));
