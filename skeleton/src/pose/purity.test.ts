// Feature: head-motion: static purity guards
// No core file under src/pose/ (excluding browser/ and tests) may touch
// the DOM or MediaPipe; sign conventions live only in angles.ts.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const poseDir = join(dirname(fileURLToPath(import.meta.url)));

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "browser") continue;
      walk(p, acc);
    } else {
      acc.push(p);
    }
  }
  return acc;
}

describe("core purity", () => {
  it("core pose files import neither the DOM nor MediaPipe", () => {
    const coreFiles = walk(poseDir).filter(
      (p) => p.endsWith(".ts") && !p.endsWith(".test.ts"),
    );
    expect(coreFiles.length).toBeGreaterThan(0);
    for (const f of coreFiles) {
      const src = readFileSync(f, "utf8");
      for (const banned of ["document.", "window.", "getUserMedia", "@mediapipe"]) {
        expect(src.includes(banned), `${f} must not contain ${banned}`).toBe(false);
      }
    }
  });

  it("sign-convention documentation appears only in angles.ts", () => {
    const files = [
      ...walk(poseDir).filter((p) => p.endsWith(".ts") && !p.endsWith(".test.ts")),
      join(poseDir, "..", "index.ts"),
      join(poseDir, "..", "dev.ts"),
    ];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src.includes("right-hand rule"), `${f} must not redefine sign conventions`).toBe(
        f.endsWith("angles.ts") ? true : false,
      );
    }
  });
});
