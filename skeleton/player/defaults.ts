// Art bundled with the player, in public/art/: web-sized JPEG copies of the
// approved images in skeleton/assets/ (board-top, planchette, cover, ghost-*).
// Used for any image slot a recipe leaves out, and for screens shown before
// a recipe has loaded (for example a load error).
import type { Images } from "../src/runtime/recipe.js";
import { fallbackScene, parseScene, type Scene } from "../src/runtime/scene.js";
import type { ViewAssets } from "./view.js";

export interface ResolvedArt {
  readonly board: string;
  readonly planchette: string;
  readonly view: ViewAssets;
}

export const DEFAULT_ART: ResolvedArt = {
  board: "art/board.jpg",
  planchette: "art/planchette.jpg",
  view: {
    cover: "art/cover.jpg",
    ghost: { calm: "art/ghost-calm.jpg", happy: "art/ghost-happy.jpg", oops: "art/ghost-oops.jpg", slow: "art/ghost-slow.jpg" },
  },
};

/** Resolve a recipe's image slots to URLs, using the bundled art for missing slots. */
export function resolveArt(images: Images | undefined, url: (p: string) => string): ResolvedArt {
  const pick = (path: string | undefined, fallback: string): string => (path ? url(path) : fallback);
  const g = DEFAULT_ART.view.ghost;
  return {
    board: pick(images?.board, DEFAULT_ART.board),
    planchette: pick(images?.planchette, DEFAULT_ART.planchette),
    view: {
      cover: pick(images?.cover, DEFAULT_ART.view.cover),
      ghost: {
        calm: pick(images?.ghostCalm, g.calm),
        happy: pick(images?.ghostHappy, g.happy),
        oops: pick(images?.ghostOops, g.oops),
        slow: pick(images?.ghostSlow, g.slow),
      },
    },
  };
}

/**
 * The layered séance scene from `scene/scene.json` (the cut set from the
 * scene branch, served from skeleton/assets/seance-scene-layers/), or the
 * fallback scene built from the current images when that set is absent or
 * invalid. A game's own board/planchette images keep the fallback scene,
 * because they are not cut to the master layout.
 */
export async function loadScene(art: ResolvedArt, gameHasOwnBoard: boolean): Promise<Scene> {
  const fallback = fallbackScene({ board: art.board, planchette: art.planchette, apparition: art.view.ghost.calm });
  if (gameHasOwnBoard) return fallback;
  try {
    const res = await fetch("scene/scene.json");
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return fallback;
    const data: unknown = await res.json();
    if (data === null) return fallback;
    const parsed = parseScene(data, (f) => `scene/${f}`);
    if (!parsed.ok) {
      console.warn("scene.json is not usable; using the fallback scene", parsed.errors);
      return fallback;
    }
    return parsed.scene;
  } catch {
    return fallback;
  }
}
