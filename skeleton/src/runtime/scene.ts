/**
 * The scene as a stack of layers (pure).
 *
 * Input is the `scene.json` written by `skeleton/scripts/cut_scene.py` (scene
 * branch): a base image plus transparent pieces, each with a role, a z order
 * and a box in percent of the master image, optionally relit as named
 * lighting variants (e.g. "dusk" and "night") that share one geometry.
 * Roles the runtime understands:
 *
 *   board | answer-left | answer-right | answer-top | answer-bottom |
 *   planchette | lantern        (answer spots may have a lit version)
 *
 * Other roles are drawn as plain decoration. The village set has no
 * planchette layer, so the player draws its own. Until a set exists the
 * player uses `fallbackScene`, a flat board image shown in isometric view.
 *
 * Positions here are percentages of the scene, derived from board units
 * (which come from head angles in degrees). Pixels stay in the view.
 */

export type SpotSide = "left" | "right" | "top" | "bottom";
export const SPOT_SIDES: readonly SpotSide[] = ["left", "right", "top", "bottom"];

export interface Box {
  /** Percent of the scene width/height; x, y = top-left. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface LayerImages {
  readonly src: string | null;
  readonly litSrc: string | null;
}

export interface SceneLayer extends Box, LayerImages {
  readonly id: string;
  readonly role: string;
  readonly z: number;
  /** Relit versions by lighting name; the default lighting is `src`/`litSrc`. */
  readonly variants: Readonly<Record<string, LayerImages>>;
}

export interface Lighting {
  readonly default: string;
  /** All lighting names, default first. */
  readonly names: readonly string[];
}

export interface Scene {
  /** Width / height. */
  readonly aspect: number;
  readonly base: SceneLayer;
  /** All other layers, in z order. */
  readonly layers: readonly SceneLayer[];
  readonly spots: Readonly<Partial<Record<SpotSide, SceneLayer>>>;
  /** The board floor piece, if the set has one (the planchette stays on it). */
  readonly board: SceneLayer | null;
  readonly planchette: SceneLayer | null;
  readonly lighting: Lighting | null;
  /**
   * "cut": a cut set, already drawn in perspective.
   * "flat-board": the fallback; the view lays the board plane down in isometric view.
   */
  readonly kind: "cut" | "flat-board";
}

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
/** A plain image file name inside the scene folder (dots allowed, e.g. `base.night.png`). */
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|webp|jpe?g)$/i;
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,30}$/;

/** Parse a cut_scene.py `scene.json`. `url` turns a file name into a URL. */
export function parseScene(input: unknown, url: (file: string) => string): { ok: true; scene: Scene } | { ok: false; errors: SceneIssue[] } {
  const errors: SceneIssue[] = [];
  if (!isObj(input)) return { ok: false, errors: [{ path: "", message: "scene must be a JSON object" }] };
  const aspect = input["aspect"];
  if (typeof aspect !== "number" || !(aspect > 0.3 && aspect < 4)) errors.push({ path: "aspect", message: "must be a width/height ratio" });

  let lighting: Lighting | null = null;
  const rawLighting = input["lighting"];
  if (rawLighting !== undefined) {
    const d = isObj(rawLighting) ? rawLighting["default"] : undefined;
    const vs = isObj(rawLighting) ? rawLighting["variants"] : undefined;
    if (typeof d !== "string" || !NAME_RE.test(d) || !Array.isArray(vs) || !vs.every((v) => typeof v === "string" && NAME_RE.test(v))) {
      errors.push({ path: "lighting", message: "must be { default, variants } with simple names" });
    } else {
      const names = [d, ...(vs as string[]).filter((v) => v !== d)];
      lighting = { default: d, names };
    }
  }

  const fileOf = (v: unknown, path: string, required: boolean): string | null => {
    if (v === undefined && !required) return null;
    if (typeof v !== "string" || !SAFE_FILE.test(v)) {
      errors.push({ path, message: "must be an image file name in the scene folder" });
      return null;
    }
    return v;
  };

  const layerOf = (v: unknown, path: string, fallbackRole: string): SceneLayer | null => {
    if (!isObj(v)) {
      errors.push({ path, message: "must be an object" });
      return null;
    }
    const file = fileOf(v["file"], `${path}.file`, true);
    const lit = fileOf(v["litFile"], `${path}.litFile`, false);
    const role = typeof v["role"] === "string" ? v["role"] : fallbackRole;
    const id = typeof v["id"] === "string" ? v["id"] : role;
    const z = typeof v["z"] === "number" && Number.isFinite(v["z"]) ? v["z"] : 0;
    for (const k of ["x", "y", "w", "h"] as const) {
      if (!isPct(v[k])) errors.push({ path: `${path}.${k}`, message: "must be a percentage" });
    }
    const variants: Record<string, LayerImages> = {};
    const rawVariants = v["variants"];
    if (rawVariants !== undefined) {
      if (!isObj(rawVariants)) errors.push({ path: `${path}.variants`, message: "must be an object" });
      else
        for (const [name, files] of Object.entries(rawVariants)) {
          if (!NAME_RE.test(name) || !isObj(files)) {
            errors.push({ path: `${path}.variants.${name}`, message: "must be { file, litFile? }" });
            continue;
          }
          const vf = fileOf(files["file"], `${path}.variants.${name}.file`, true);
          const vl = fileOf(files["litFile"], `${path}.variants.${name}.litFile`, false);
          if (vf) variants[name] = { src: url(vf), litSrc: vl ? url(vl) : null };
        }
    }
    if (file === null || !isPct(v["x"]) || !isPct(v["y"]) || !isPct(v["w"]) || !isPct(v["h"])) return null;
    return {
      id,
      role,
      z,
      x: v["x"] as number,
      y: v["y"] as number,
      w: v["w"] as number,
      h: v["h"] as number,
      src: url(file),
      litSrc: lit ? url(lit) : null,
      variants,
    };
  };

  const base = layerOf(input["base"], "base", "base");
  const pieces: SceneLayer[] = [];
  const raw = input["pieces"];
  if (!Array.isArray(raw)) errors.push({ path: "pieces", message: "must be a list" });
  else
    raw.forEach((p, i) => {
      const l = layerOf(p, `pieces[${i}]`, "decoration");
      if (l) pieces.push(l);
    });

  const spots: Partial<Record<SpotSide, SceneLayer>> = {};
  let planchette: SceneLayer | null = null;
  let board: SceneLayer | null = null;
  for (const l of pieces) {
    const side = SPOT_ROLES[l.role];
    if (side) {
      if (spots[side]) errors.push({ path: "pieces", message: `more than one ${l.role}` });
      spots[side] = l;
    }
    if (l.role === "planchette") planchette = l;
    if (l.role === "board") board = l;
  }
  for (const side of SPOT_SIDES) {
    if (!spots[side]) errors.push({ path: "pieces", message: `missing answer-${side}` });
  }
  if (lighting) {
    for (const name of lighting.names.slice(1)) {
      if (!base?.variants[name]) errors.push({ path: "base.variants", message: `missing lighting "${name}"` });
    }
  }

  if (errors.length > 0 || !base || typeof aspect !== "number") return { ok: false, errors };
  return {
    ok: true,
    scene: {
      aspect,
      base,
      layers: [...pieces].sort((a, b) => a.z - b.z || a.id.localeCompare(b.id)),
      spots,
      board,
      planchette,
      lighting,
      kind: "cut",
    },
  };
}

/** The images of a layer under a lighting, falling back to the default lighting. */
export function imagesFor(layer: SceneLayer, lighting: string | null, scene: Scene): LayerImages {
  if (lighting && scene.lighting && lighting !== scene.lighting.default) {
    const v = layer.variants[lighting];
    if (v) return v;
  }
  return { src: layer.src, litSrc: layer.litSrc };
}

/** Every image a scene uses, for preloading and asset checks. */
export function sceneFiles(scene: Scene): string[] {
  const out = new Set<string>();
  for (const l of [scene.base, ...scene.layers]) {
    for (const imgs of [l, ...Object.values(l.variants)]) {
      if (imgs.src) out.add(imgs.src);
      if (imgs.litSrc) out.add(imgs.litSrc);
    }
  }
  return [...out];
}

/** Centre of a box, in percent. */
export function centre(b: Box): { x: number; y: number } {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

// ---------------------------------------------------------------------------
// Planchette placement
// ---------------------------------------------------------------------------

/** At board unit 1 the planchette sits this far from the board centre to its rim (rhombus norm). */
export const PLANCHETTE_REACH = 0.72;

/**
 * Where the planchette is drawn, in percent of the scene, for a board point
 * (0 = centre, 1 = towards an answer spot; ±1.3 at most).
 *
 * With a board piece, the board floor is an isometric rhombus inscribed in
 * its box. Each axis moves the planchette from the board centre towards that
 * side's landmark, scaled so that board unit 1 sits at PLANCHETTE_REACH of the
 * rhombus, never off the floor. Without a board piece (the fallback) the
 * point is in the board plane's own percent, before the isometric transform.
 */
export function planchettePosition(scene: Scene, p: { x: number; y: number }): { x: number; y: number } {
  if (scene.kind === "flat-board") return flatBoardPosition(p);
  const b = scene.board;
  if (!b) return spotPosition(scene, p);
  const c = centre(b);
  const dir = (side: SpotSide): { x: number; y: number } => {
    const s = scene.spots[side];
    const t = s ? centre(s) : { x: c.x + (side === "left" ? -1 : side === "right" ? 1 : 0), y: c.y + (side === "top" ? -1 : side === "bottom" ? 1 : 0) };
    const d = { x: t.x - c.x, y: t.y - c.y };
    // Scale the direction so that it ends at PLANCHETTE_REACH of the rhombus.
    const norm = Math.abs(d.x) / (b.w / 2) + Math.abs(d.y) / (b.h / 2);
    const k = norm > 0 ? PLANCHETTE_REACH / norm : 0;
    return { x: d.x * k, y: d.y * k };
  };
  const hx = dir(p.x < 0 ? "left" : "right");
  const vy = dir(p.y < 0 ? "top" : "bottom");
  let x = Math.abs(p.x) * hx.x + Math.abs(p.y) * vy.x;
  let y = Math.abs(p.x) * hx.y + Math.abs(p.y) * vy.y;
  // Never leave the floor, whatever the combination.
  const norm = Math.abs(x) / (b.w / 2) + Math.abs(y) / (b.h / 2);
  const limit = 0.94;
  if (norm > limit) {
    x *= limit / norm;
    y *= limit / norm;
  }
  return { x: c.x + x, y: c.y + y };
}

/** Rhombus norm of a scene point on the board floor: < 1 means on the floor. */
export function boardNorm(scene: Scene, pt: { x: number; y: number }): number {
  const b = scene.board;
  if (!b) return 0;
  const c = centre(b);
  return Math.abs(pt.x - c.x) / (b.w / 2) + Math.abs(pt.y - c.y) / (b.h / 2);
}

function spotPosition(scene: Scene, p: { x: number; y: number }): { x: number; y: number } {
  const s = scene.spots;
  const L = s.left ? centre(s.left) : { x: 18, y: 50 };
  const R = s.right ? centre(s.right) : { x: 82, y: 50 };
  const T = s.top ? centre(s.top) : { x: 50, y: 22 };
  const B = s.bottom ? centre(s.bottom) : { x: 50, y: 82 };
  const cx = (L.x + R.x) / 2;
  const cy = (T.y + B.y) / 2;
  return {
    x: p.x >= 0 ? cx + p.x * (R.x - cx) : cx + p.x * (cx - L.x),
    y: p.y >= 0 ? cy + p.y * (B.y - cy) : cy + p.y * (cy - T.y),
  };
}

/**
 * Fallback board plane: a square board that the view lays down with
 * rotateX(60deg) rotateZ(45deg). After that transform, the plane's corners
 * face the screen's left, right, top and bottom, so a screen direction
 * (bx, by) maps to plane coordinates (u, v) = ((bx + by) / 2, (by − bx) / 2).
 */
export const FLAT_SPOT_INSET = 12;
export function flatBoardPosition(p: { x: number; y: number }): { x: number; y: number } {
  const k = (50 - FLAT_SPOT_INSET) * 2;
  // Turning and nodding together reach the plane's edges first: cap the
  // combined reach so the planchette stays on the board.
  const sum = Math.abs(p.x) + Math.abs(p.y);
  const f = sum > 1.2 ? 1.2 / sum : 1;
  const x = p.x * f;
  const y = p.y * f;
  return { x: 50 + ((x - y) / 2) * k + 0, y: 50 + ((x + y) / 2) * k + 0 };
}

/**
 * The fallback before a cut set exists: the bundled board image laid down in
 * isometric view, with four drawn answer plaques at its corners.
 */
export function fallbackScene(images: { board: string }): Scene {
  const at = (side: SpotSide): Box => {
    const unit = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }[side];
    const c = flatBoardPosition(unit);
    return { x: c.x - 7, y: c.y - 7, w: 14, h: 14 };
  };
  const layer = (id: string, role: string, z: number, box: Box, src: string | null): SceneLayer => ({
    id,
    role,
    z,
    ...box,
    src,
    litSrc: null,
    variants: {},
  });
  const spots = {
    left: layer("spot-left", "answer-left", 10, at("left"), null),
    right: layer("spot-right", "answer-right", 10, at("right"), null),
    top: layer("spot-top", "answer-top", 10, at("top"), null),
    bottom: layer("spot-bottom", "answer-bottom", 10, at("bottom"), null),
  };
  return {
    aspect: 1.6,
    base: layer("base", "base", 0, { x: 0, y: 0, w: 100, h: 100 }, images.board),
    layers: [spots.left, spots.right, spots.top, spots.bottom],
    spots,
    board: null,
    planchette: null,
    lighting: null,
    kind: "flat-board",
  };
}

// ---------------------------------------------------------------------------
// Parallax
// ---------------------------------------------------------------------------

export const MAX_TILT_DEG = 2.5;
export const MAX_SHIFT_PCT = 1.2;

export interface Parallax {
  /** The whole diorama, moved as one rigid object (its layers never separate). */
  readonly diorama: { readonly x: number; readonly y: number; readonly rotX: number; readonly rotY: number };
  /** The far backdrop (sky glow and mist), moving the other way. */
  readonly backdrop: { readonly x: number; readonly y: number };
}

/**
 * Head-coupled parallax from the head position in board units (from the
 * head angle clamped to the safe range). The diorama is near, the backdrop
 * far: they shift in opposite directions, and the diorama tilts a little so
 * the player seems to look around it. Shifts are percent of the scene width.
 *
 * The cut layers are not painted out of the base image, so they must move
 * together; shifting them separately would show doubled edges.
 */
export function sceneParallax(head: { x: number; y: number }): Parallax {
  const c = (v: number): number => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
  const hx = c(head.x);
  const hy = c(head.y);
  const z = (v: number): number => v + 0;
  return {
    diorama: { x: z(-hx * MAX_SHIFT_PCT * 0.5), y: z(-hy * MAX_SHIFT_PCT * 0.3), rotX: z(-hy * MAX_TILT_DEG * 0.6), rotY: z(-hx * MAX_TILT_DEG) },
    backdrop: { x: z(hx * MAX_SHIFT_PCT), y: z(hy * MAX_SHIFT_PCT * 0.6) },
  };
}

/**
 * Which lighting to show in each part of the session: the default (dusk)
 * for the warm-up and the end, the second variant (night) for the questions.
 */
export function lightingFor(scene: Scene, act: "warmup" | "questions" | "finished"): string | null {
  if (!scene.lighting) return null;
  if (act === "questions") return scene.lighting.names[1] ?? scene.lighting.default;
  return scene.lighting.default;
}
