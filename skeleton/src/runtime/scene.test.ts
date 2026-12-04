import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_SHIFT_PCT, fallbackScene, parallaxShift, parseScene } from "./scene.js";

/** The shape skeleton/scripts/cut_scene.py (scene branch) writes to scene.json. */
const piece = (id: string, role: string, z: number, x: number, y: number, lit = false) => ({
  id,
  role,
  z,
  file: `${id}.png`,
  ...(lit ? { litFile: `${id}-lit.png` } : {}),
  x,
  y,
  w: 8,
  h: 12,
  centreX: x + 4,
  centreY: y + 6,
  px: { x: 0, y: 0, w: 1, h: 1 },
});
const cutScene = () => ({
  scene: "seance-scene",
  aspect: 1.5,
  master: { w: 1536, h: 1024 },
  units: "percent of master image; x,y = top-left of the piece",
  base: { file: "base.png", x: 0, y: 0, w: 100, h: 100, z: 0 },
  pieces: [
    piece("apparition", "apparition", 5, 60, 2),
    piece("spot-left", "answer-left", 10, 15, 46, true),
    piece("spot-right", "answer-right", 10, 77, 46, true),
    piece("spot-top", "answer-top", 10, 46, 16, true),
    piece("spot-bottom", "answer-bottom", 10, 46, 76, true),
    piece("candle-1", "candle", 20, 4, 10),
    piece("candle-2", "candle", 20, 88, 12),
    piece("candle-3", "candle", 20, 10, 70),
    piece("planchette", "planchette", 30, 45, 44),
  ],
});

describe("scene.json from cut_scene.py", () => {
  it("parses the cut set: layers in z order, four spots with lit versions, the planchette", () => {
    const r = parseScene(cutScene(), (f) => `scene/${f}`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { scene } = r;
    expect(scene.layered).toBe(true);
    expect(scene.aspect).toBe(1.5);
    expect(scene.base.src).toBe("scene/base.png");
    expect(scene.layers.map((l) => l.z)).toEqual([...scene.layers.map((l) => l.z)].sort((a, b) => a - b));
    for (const side of ["left", "right", "top", "bottom"] as const) {
      expect(scene.spots[side]?.litSrc).toBe(`scene/spot-${side}-lit.png`);
      expect(scene.spots[side]?.depth).toBe(0);
    }
    expect(scene.planchette?.src).toBe("scene/planchette.png");
    expect(scene.layers.find((l) => l.role === "apparition")!.depth).toBeLessThan(0);
    expect(scene.layers.find((l) => l.role === "candle")!.depth).toBeGreaterThan(0);
  });

  it("rejects a set without all four spots or a planchette, and unsafe file names", () => {
    const missing = cutScene();
    missing.pieces = missing.pieces.filter((p) => p.role !== "answer-top" && p.role !== "planchette");
    const r = parseScene(missing, (f) => f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.message)).toEqual(expect.arrayContaining(["missing answer-top", "missing planchette"]));

    for (const file of ["../base.png", "/base.png", "https://x/base.png", "base.gif", "a/b.png"]) {
      const bad = cutScene();
      bad.base.file = file;
      expect(parseScene(bad, (f) => f).ok).toBe(false);
    }
    expect(parseScene(null, (f) => f).ok).toBe(false);
  });

  it("the fallback scene has the same structure", () => {
    const s = fallbackScene({ board: "b.jpg", planchette: "p.jpg", apparition: "a.jpg" });
    expect(s.layered).toBe(false);
    expect(Object.keys(s.spots).sort()).toEqual(["bottom", "left", "right", "top"]);
    expect(s.planchette?.src).toBe("p.jpg");
  });

  it("property: parallax never shifts a layer more than the limit, and the board plane never moves", () => {
    const n = fc.double({ min: -5, max: 5, noNaN: true });
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), n, n, (depth, x, y) => {
        const s = parallaxShift(depth, { x, y });
        expect(Math.abs(s.x)).toBeLessThanOrEqual(MAX_SHIFT_PCT + 1e-12);
        expect(Math.abs(s.y)).toBeLessThanOrEqual(MAX_SHIFT_PCT + 1e-12);
        const plane = parallaxShift(0, { x, y });
        expect(Math.abs(plane.x) + Math.abs(plane.y)).toBe(0);
      }),
    );
  });
});
