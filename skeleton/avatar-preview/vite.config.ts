import { cpSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const wasmDir = join(repoRoot, "node_modules", "@mediapipe", "tasks-vision", "wasm");

/** Serves the MediaPipe wasm from node_modules at /mediapipe/wasm/ (the model comes from the player's public folder). */
function mediapipeWasm(): Plugin {
  return {
    name: "avatar-preview-mediapipe-wasm",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0] ?? "");
        const prefix = "/mediapipe/wasm/";
        if (!url.startsWith(prefix)) return next();
        const file = normalize(join(wasmDir, url.slice(prefix.length)));
        if (!file.startsWith(wasmDir + sep) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader("Content-Type", file.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        createReadStream(file).pipe(res);
      });
    },
    writeBundle(opts) {
      if (!existsSync(wasmDir)) return;
      const out = join(opts.dir ?? join(here, "dist"), "mediapipe", "wasm");
      mkdirSync(out, { recursive: true });
      cpSync(wasmDir, out, { recursive: true });
    },
  };
}

export default defineConfig({
  root: here,
  base: "./",
  publicDir: join(here, "..", "player", "public", "mediapipe"),
  plugins: [mediapipeWasm()],
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: { fs: { allow: [repoRoot] } },
});
