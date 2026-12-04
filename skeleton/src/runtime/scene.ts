/**
 * The séance scene as a stack of layers (pure).
 *
 * Input is the `scene.json` written by `skeleton/scripts/cut_scene.py` (scene
 * branch): a base image plus transparent pieces, each with a role, a z order
 * and a box in percent of the master image. Roles the runtime understands:
 *
 *   apparition | candle | planchette | answer-left | answer-right |
 *   answer-top | answer-bottom   (answer spots may have a lit version)
 *
 * Unknown roles are drawn as plain decoration. Until that set exists the
 * player uses `fallbackScene`, built from the current images.
 *
 * Every layer has a parallax depth: negative = behind the board (moves with
 * the head), 0 = the board plane, positive = in front (moves against it).
 */

export type SpotSide = "left" | "right" | "top" | "bottom";

export interface Box {
  /** Percent of the scene width/height; x, y = top-left. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SceneLayer extends Box {
  readonly id: string;
  readonly role: string;
  readonly z: number;
  /** URL of the image, or null for a layer the player draws itself (CSS). */
  readonly src: string | null;
  readonly litSrc: string | null;
  readonly depth: number;
}

export interface Scene {
  /** Width / height. */
  readonly aspect: number;
  readonly base: SceneLayer;
  /** All other layers, in z order. */
  readonly layers: readonly SceneLayer[];
  readonly spots: Readonly<Partial<Record<SpotSide, SceneLayer>>>;
  readonly planchette: SceneLayer | null;
  /** True for a cut set from the scene branch; false for the fallback. */
  readonly layered: boolean;
}

export const ROLE_DEPTH: Readonly<Record<string, number>> = {
  apparition: -0.7,
  base: 0,
  "answer-left": 0,
  "answer-right": 0,
  "answer-top": 0,
  "answer-bottom": 0,
  planchette: 0,
  candle: 0.55,
};

const SPOT_ROLES: Readonly<Record<string, SpotSide>> = {
  "answer-left": "left",
  "answer-right": "right",
  "answer-top": "top",
  "answer-bottom": "bottom",
};

export interface SceneIssue {
  readonly path: string;
  readonly message: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isPct = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -50 && v <= 150;
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|webp|jpe?g)$/i;

/** Parse a cut_scene.py `scene.json`. `url` turns a file name into a URL. */
export function parseScene(input: unknown, url: (file: string) => string): { ok: true; scene: Scene } | { ok: false; errors: SceneIssue[] } {
  const errors: SceneIssue[] = [];
  if (!isObj(input)) return { ok: false, errors: [{ path: "", message: "scene must be a JSON object" }] };
  const aspect = input["aspect"];
  if (typeof aspect !== "number" || !(aspect > 0.3 && aspect < 4)) errors.push({ path: "aspect", message: "must be a width/height ratio" });

  const layerOf = (v: unknown, path: string, fallbackRole: string): SceneLayer | null => {
    if (!isObj(v)) {
      errors.push({ path, message: "must be an object" });
      return null;
    }
    const file = v["file"];
    const lit = v["litFile"];
    const role = typeof v["role"] === "string" ? v["role"] : fallbackRole;
    const id = typeof v["id"] === "string" ? v["id"] : role;
    const z = typeof v["z"] === "number" && Number.isFinite(v["z"]) ? v["z"] : 0;
    if (typeof file !== "string" || !SAFE_FILE.test(file)) errors.push({ path: `${path}.file`, message: "must be an image file name in the scene folder" });
    if (lit !== undefined && (typeof lit !== "string" || !SAFE_FILE.test(lit))) errors.push({ path: `${path}.litFile`, message: "must be an image file name" });
    for (const k of ["x", "y", "w", "h"] as const) {
      if (!isPct(v[k])) errors.push({ path: `${path}.${k}`, message: "must be a percentage" });
    }
    if (typeof file !== "string" || !isPct(v["x"]) || !isPct(v["y"]) || !isPct(v["w"]) || !isPct(v["h"])) return null;
    return {
      id,
      role,
      z,
      x: v["x"] as number,
      y: v["y"] as number,
      w: v["w"] as number,
      h: v["h"] as number,
      src: url(file),
      litSrc: typeof lit === "string" ? url(lit) : null,
      depth: ROLE_DEPTH[role] ?? 0.2,
    };
  };

  const base = layerOf(input["base"], "base", "base");
  const pieces: SceneLayer[] = [];
  const raw = input["pieces"];
  if (!Array.isArray(raw)) errors.push({ path: "pieces", message: "must be a list" });
  else raw.forEach((p, i) => {
    const l = layerOf(p, `pieces[${i}]`, "decoration");
    if (l) pieces.push(l);
  });

  const spots: Partial<Record<SpotSide, SceneLayer>> = {};
  let planchette: SceneLayer | null = null;
  for (const l of pieces) {
    const side = SPOT_ROLES[l.role];
    if (side) {
      if (spots[side]) errors.push({ path: "pieces", message: `more than one ${l.role}` });
      spots[side] = l;
    }
    if (l.role === "planchette") planchette = l;
  }
  for (const side of ["left", "right", "top", "bottom"] as const) {
    if (!spots[side]) errors.push({ path: "pieces", message: `missing answer-${side}` });
  }
  if (!planchette) errors.push({ path: "pieces", message: "missing planchette" });

  if (errors.length > 0 || !base || typeof aspect !== "number") return { ok: false, errors };
  return {
    ok: true,
    scene: { aspect, base, layers: [...pieces].sort((a, b) => a.z - b.z), spots, planchette, layered: true },
  };
}

/** Every image a scene needs, for asset checks. */
export function sceneFiles(scene: Scene): string[] {
  const out = new Set<string>();
  for (const l of [scene.base, ...scene.layers]) {
    if (l.src) out.add(l.src);
    if (l.litSrc) out.add(l.litSrc);
  }
  return [...out];
}

/** Centre of a box, in percent. */
export function centre(b: Box): { x: number; y: number } {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

/**
 * The scene before the cut set exists: the current board image as the base,
 * CSS-drawn answer plaques and candles, the planchette image, and a ghost
 * image drawn faint as the apparition.
 */
export function fallbackScene(images: { board: string; planchette: string; apparition: string }): Scene {
  const layer = (id: string, role: string, z: number, box: Box, src: string | null): SceneLayer => ({
    id,
    role,
    z,
    ...box,
    src,
    litSrc: null,
    depth: ROLE_DEPTH[role] ?? 0.2,
  });
  const spot = (side: SpotSide, cx: number, cy: number): SceneLayer =>
    layer(`spot-${side}`, `answer-${side}`, 10, { x: cx - 4, y: cy - 6, w: 8, h: 12 }, null);
  const spots = {
    left: spot("left", 17, 52),
    right: spot("right", 83, 52),
    top: spot("top", 50, 21),
    bottom: spot("bottom", 50, 83),
  };
  const planchette = layer("planchette", "planchette", 30, { x: 43.5, y: 42, w: 13, h: 19.5 }, images.planchette);
  const layers = [
    layer("apparition", "apparition", 5, { x: 62, y: -6, w: 30, h: 45 }, images.apparition),
    spots.left,
    spots.right,
    spots.top,
    spots.bottom,
    layer("candle-1", "candle", 20, { x: 3, y: 6, w: 4, h: 22 }, null),
    layer("candle-2", "candle", 20, { x: 93, y: 10, w: 3.6, h: 19 }, null),
    layer("candle-3", "candle", 20, { x: 6, y: 70, w: 3.4, h: 18 }, null),
    planchette,
  ];
  return {
    aspect: 1.5,
    base: layer("base", "base", 0, { x: 0, y: 0, w: 100, h: 100 }, images.board),
    layers,
    spots,
    planchette,
    layered: false,
  };
}

/**
 * Head-coupled parallax offset for one layer, in percent of the scene width.
 * `head` is in board units (-1..1-ish) from the clamped head angle. Tiny on
 * purpose: at most MAX_SHIFT_PCT for the deepest layer.
 */
export const MAX_SHIFT_PCT = 1.6;
export function parallaxShift(depth: number, head: { x: number; y: number }): { x: number; y: number } {
  const c = (v: number): number => Math.max(-1, Math.min(1, v));
  return { x: -depth * MAX_SHIFT_PCT * c(head.x), y: -depth * MAX_SHIFT_PCT * 0.6 * c(head.y) };
}
