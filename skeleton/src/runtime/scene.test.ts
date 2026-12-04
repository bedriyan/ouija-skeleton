import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_SHIFT_PCT,
  MAX_TILT_DEG,
  boardNorm,
  centre,
  fallbackScene,
  flatBoardPosition,
  imagesFor,
  lightingFor,
  parseScene,
  planchettePosition,
  sceneFiles,
  sceneParallax,
  type Scene,
} from "./scene.js";

/**
 * The village set as skeleton/scripts/cut_scene.py (scene branch) writes it,
 * with the boxes of a real cut of village-dusk plus its night variant.
 */
const piece = (id: string, role: string, z: number, x: number, y: number, w: number, h: number, lit = false) => ({
  id,
  role,
  z,
  file: `${id}.png`,
  ...(lit ? { litFile: `${id}-lit.png` } : {}),
  x,
  y,
  w,
  h,
  centreX: x + w / 2,
  centreY: y + h / 2,
  px: { x: 0, y: 0, w: 1, h: 1 },
  variants: { night: { file: `${id}.night.png`, ...(lit ? { litFile: `${id}-lit.night.png` } : {}) } },
});
const village = () => ({
  scene: "village-square",
  aspect: 1.5,
  master: { w: 1536, h: 1024 },
  units: "percent of master image; x,y = top-left of the piece",
  lighting: { default: "dusk", variants: ["dusk", "night"] },
  base: { file: "base.png", x: 0, y: 0, w: 100, h: 100, z: 0, variants: { night: { file: "base.night.png" } } },
  pieces: [
    piece("board-floor", "board", 5, 21.1589, 38.0859, 57.0964, 42.4805),
    piece("landmark-back", "answer-top", 8, 41.6016, 1.9531, 14.8438, 43.75, true),
    piece("landmark-left", "answer-left", 10, 10.026, 32.0312, 11.5234, 27.1484, true),
    piece("landmark-right", "answer-right", 10, 70.1823, 21.4844, 21.0938, 41.6992, true),
    piece("landmark-front", "answer-bottom", 12, 37.2396, 59.668, 21.6146, 28.8086, true),
    piece("lantern-1", "lantern", 20, 24, 50, 3, 8),
  ],
});

function parsed(): Scene {
  const r = parseScene(village(), (f) => `scene/${f}`);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.scene;
}

describe("scene.json from cut_scene.py", () => {
  it("parses the village: z order, four lit spots, the board floor, both lightings, no planchette needed", () => {
    const scene = parsed();
    expect(scene.kind).toBe("cut");
    expect(scene.lighting).toEqual({ default: "dusk", names: ["dusk", "night"] });
    expect(scene.board?.id).toBe("board-floor");
    expect(scene.planchette).toBeNull();
    expect(scene.layers.map((l) => l.z)).toEqual([...scene.layers.map((l) => l.z)].sort((a, b) => a - b));
    for (const side of ["left", "right", "top", "bottom"] as const) {
      const s = scene.spots[side]!;
      expect(s.litSrc).toMatch(/-lit\.png$/);
      expect(imagesFor(s, "night", scene).litSrc).toMatch(/-lit\.night\.png$/);
    }
    expect(imagesFor(scene.base, "night", scene).src).toBe("scene/base.night.png");
    expect(imagesFor(scene.base, "dusk", scene).src).toBe("scene/base.png");
    expect(sceneFiles(scene)).toContain("scene/landmark-left-lit.night.png");
  });

  it("dusk for the warm-up and the end, night for the questions", () => {
    const scene = parsed();
    expect(lightingFor(scene, "warmup")).toBe("dusk");
    expect(lightingFor(scene, "questions")).toBe("night");
    expect(lightingFor(scene, "finished")).toBe("dusk");
    expect(lightingFor(fallbackScene({ board: "b.jpg" }), "questions")).toBeNull();
  });

  it("still reads a set without lighting variants (the older séance format)", () => {
    const old = village();
    delete (old as Partial<typeof old>).lighting;
    old.base = { file: "base.png", x: 0, y: 0, w: 100, h: 100, z: 0 } as typeof old.base;
    const r = parseScene(old, (f) => f);
    expect(r.ok).toBe(true);
  });

  it("rejects a set without all four spots, a lighting without its base image, and unsafe file names", () => {
    const missing = village();
    missing.pieces = missing.pieces.filter((p) => p.role !== "answer-top");
    const r = parseScene(missing, (f) => f);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.message)).toContain("missing answer-top");

    const noNight = village();
    noNight.base = { file: "base.png", x: 0, y: 0, w: 100, h: 100, z: 0 } as typeof noNight.base;
    expect(parseScene(noNight, (f) => f).ok).toBe(false);

    for (const file of ["../base.png", "/base.png", "https://x/base.png", "base.gif", "a/b.png"]) {
      const bad = village();
      bad.base.file = file;
      expect(parseScene(bad, (f) => f).ok).toBe(false);
      const badVariant = village();
      badVariant.pieces[1]!.variants.night.file = file;
      expect(parseScene(badVariant, (f) => f).ok).toBe(false);
    }
    expect(parseScene(null, (f) => f).ok).toBe(false);
  });
});

describe("planchette placement", () => {
  const unit = fc.double({ min: -1.3, max: 1.3, noNaN: true });

  it("property: on the village, the planchette never leaves the board floor", () => {
    const scene = parsed();
    fc.assert(
      fc.property(unit, unit, (x, y) => {
        expect(boardNorm(scene, planchettePosition(scene, { x, y }))).toBeLessThan(1);
      }),
    );
  });

  it("neutral is the board centre, and each answer direction heads for its landmark", () => {
    const scene = parsed();
    const c = centre(scene.board!);
    const p0 = planchettePosition(scene, { x: 0, y: 0 });
    expect(p0.x).toBeCloseTo(c.x, 9);
    expect(p0.y).toBeCloseTo(c.y, 9);
    for (const [side, pt] of [
      ["left", { x: -1, y: 0 }],
      ["right", { x: 1, y: 0 }],
      ["top", { x: 0, y: -1 }],
      ["bottom", { x: 0, y: 1 }],
    ] as const) {
      const p = planchettePosition(scene, pt);
      const l = centre(scene.spots[side]!);
      // Same direction from the centre as the landmark (cosine close to 1).
      const a = { x: p.x - c.x, y: p.y - c.y };
      const b = { x: l.x - c.x, y: l.y - c.y };
      const cos = (a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));
      expect(cos).toBeGreaterThan(0.999);
    }
  });

  it("property: the fallback board point stays inside the board plane", () => {
    fc.assert(
      fc.property(unit, unit, (x, y) => {
        const p = flatBoardPosition({ x, y });
        // Inside the board, clear of its rim.
        for (const v of [p.x, p.y]) {
          expect(v).toBeGreaterThanOrEqual(4);
          expect(v).toBeLessThanOrEqual(96);
        }
      }),
    );
    const s = fallbackScene({ board: "b.jpg" });
    expect(Object.keys(s.spots).sort()).toEqual(["bottom", "left", "right", "top"]);
    // Each fallback plaque sits where its board direction lands.
    const left = centre(s.spots.left!);
    expect(flatBoardPosition({ x: -1, y: 0 })).toEqual(left);
  });
});

describe("parallax", () => {
  it("property: small and bounded for any head position; the diorama and the backdrop move opposite ways", () => {
    const n = fc.double({ min: -5, max: 5, noNaN: true });
    fc.assert(
      fc.property(n, n, (x, y) => {
        const p = sceneParallax({ x, y });
        expect(Math.abs(p.diorama.rotX)).toBeLessThanOrEqual(MAX_TILT_DEG);
        expect(Math.abs(p.diorama.rotY)).toBeLessThanOrEqual(MAX_TILT_DEG);
        for (const v of [p.diorama.x, p.diorama.y, p.backdrop.x, p.backdrop.y]) expect(Math.abs(v)).toBeLessThanOrEqual(MAX_SHIFT_PCT);
        if (Math.abs(x) > 1e-6) expect(Math.sign(p.diorama.x)).toBe(-Math.sign(p.backdrop.x));
      }),
    );
    expect(sceneParallax({ x: 0, y: 0 })).toEqual({ diorama: { x: 0, y: 0, rotX: 0, rotY: 0 }, backdrop: { x: 0, y: 0 } });
    expect(sceneParallax({ x: Number.NaN, y: Infinity }).diorama.rotY).toBe(0);
  });
});
