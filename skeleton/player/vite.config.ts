import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const appsDir = join(repoRoot, "apps");
const publicGames = join(here, "public", "games");
const wasmDir = join(repoRoot, "node_modules", "@mediapipe", "tasks-vision", "wasm");
/**
 * The village layers cut by skeleton/scripts/cut_scene.py (scene branch). When
 * that folder has a scene.json it wins over the preview snapshot in
 * public/scene/, in dev and in the build.
 */
const sceneDir = join(here, "..", "assets", "village-layers");
const hasSceneSet = (): boolean => existsSync(join(sceneDir, "scene.json"));

const MIME: Record<string, string> = {
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".js": "text/javascript",
  ".wasm": "application/wasm",
};

/** Game folders the player can offer: skeleton/player/public/games/* and apps/* that hold a recipe.json. */
function listGames(): Array<{ id: string; title: string; dir: string }> {
  const out: Array<{ id: string; title: string; dir: string }> = [];
  for (const base of [publicGames, appsDir]) {
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base)) {
      const dir = join(base, name);
      const file = join(dir, "recipe.json");
      if (!existsSync(file) || out.some((g) => g.id === name)) continue;
      let title = name;
      try {
        const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
        if (typeof parsed === "object" && parsed !== null && typeof (parsed as { title?: unknown }).title === "string") {
          title = (parsed as { title: string }).title;
        }
      } catch {
        /* the player reports invalid recipes when they are opened */
      }
      out.push({ id: name, title, dir });
    }
  }
  return out;
}

/**
 * Serves what lives outside this Vite root and copies it into the build:
 *  - apps/<name>/ game folders at /games/<name>/...
 *  - /games/index.json (the list of games)
 *  - the MediaPipe wasm at /mediapipe/wasm/ (kept out of git)
 *  - the village layers at /scene/ (skeleton/assets/village-layers/ once cut,
 *    otherwise the preview snapshot in public/scene/)
 */
function playerAssets(): Plugin {
  const serve = (root: string, rel: string, res: import("node:http").ServerResponse): boolean => {
    const file = normalize(join(root, rel));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) return false;
    res.setHeader("Content-Type", MIME[extname(file).toLowerCase()] ?? "application/octet-stream");
    createReadStream(file).pipe(res);
    return true;
  };
  return {
    name: "ouija-player-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0] ?? "");
        if (url === "/games/index.json") {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(listGames().map(({ id, title }) => ({ id, title }))));
          return;
        }
        if (url.startsWith("/mediapipe/wasm/") && serve(wasmDir, url.slice("/mediapipe/wasm/".length), res)) return;
        if (url.startsWith("/scene/") && hasSceneSet() && serve(sceneDir, url.slice("/scene/".length), res)) return;
        const m = /^\/games\/([^/]+)\/(.+)$/.exec(url);
        if (m && m[1] && m[2] && existsSync(join(appsDir, m[1])) && serve(join(appsDir, m[1]), m[2], res)) return;
        next();
      });
    },
    writeBundle(opts) {
      const out = opts.dir ?? join(here, "dist");
      const games = listGames();
      mkdirSync(join(out, "games"), { recursive: true });
      for (const g of games) {
        if (!g.dir.startsWith(publicGames)) cpSync(g.dir, join(out, "games", g.id), { recursive: true });
      }
      writeFileSync(join(out, "games", "index.json"), JSON.stringify(games.map(({ id, title }) => ({ id, title }))));
      if (existsSync(wasmDir)) cpSync(wasmDir, join(out, "mediapipe", "wasm"), { recursive: true });
      if (hasSceneSet()) {
        rmSync(join(out, "scene"), { recursive: true, force: true });
        cpSync(sceneDir, join(out, "scene"), {
          recursive: true,
          // Only what the player loads: scene.json and the layer images.
          filter: (f) => statSync(f).isDirectory() || /\.(json|png|webp|jpe?g)$/i.test(f),
        });
      }
    },
  };
}

export default defineConfig({
  root: here,
  base: "./",
  plugins: [playerAssets()],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: { fs: { allow: [repoRoot] } },
});
