import { defineConfig } from "vite";

export default defineConfig({
  // The skeleton is a library consumed by generated apps, so build as a lib.
  build: {
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
    },
  },
});
