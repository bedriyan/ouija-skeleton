// Writes the demo game's placeholder sounds into player/public/games/demo/audio/.
// Run from the repo root with Node 22.18 or newer (it imports the TypeScript synth directly):
//   node skeleton/scripts/make-demo-audio.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  encodeWav,
  synthCorrect,
  synthEdgeWarning,
  synthPlaceholderLine,
  synthWhisper,
  synthWrong,
} from "../src/runtime/synth.ts";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "player", "public", "games", "demo", "audio");
mkdirSync(out, { recursive: true });

const files = {
  "whisper.wav": synthWhisper(),
  "correct.wav": synthCorrect(),
  "wrong.wav": synthWrong(),
  "edge-warning.wav": synthEdgeWarning(),
  "outro.wav": synthPlaceholderLine(),
};
for (const [name, samples] of Object.entries(files)) {
  writeFileSync(join(out, name), encodeWav(samples));
  console.log(`wrote ${name}`);
}
