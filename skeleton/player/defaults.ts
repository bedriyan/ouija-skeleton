// Art bundled with the player, in public/art/: web-sized copies of the
// approved images in skeleton/assets/. Used for any image slot a recipe
// leaves out, and for screens shown before a recipe has loaded.
import type { Images } from "../src/runtime/recipe.js";
import { fallbackScene, parseScene, type Scene } from "../src/runtime/scene.js";

export interface ResolvedArt {
  readonly board: string;
  readonly cover: string | null;
}

export const DEFAULT_ART: ResolvedArt = { board: "art/board.jpg", cover: null };

/** A recipe's own images, with the bundled board for a missing slot. */
export function resolveArt(images: Images | undefined, url: (p: string) => string): ResolvedArt {
  return {
    board: images?.board ? url(images.board) : DEFAULT_ART.board,
    cover: images?.cover ? url(images.cover) : null,
  };
}

/**
 * The village diorama from `scene/scene.json` (cut by cut_scene.py on the
 * scene branch; a preview snapshot ships in public/scene/). A game with its
 * own board image, or a missing or invalid set, gets the fallback: that board
 * laid down in isometric view.
 */
export async function loadScene(art: ResolvedArt, gameHasOwnBoard: boolean): Promise<Scene> {
  const fallback = fallbackScene({ board: art.board });
  if (gameHasOwnBoard) return fallback;
  try {
    const res = await fetch("scene/scene.json");
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return fallback;
    const data: unknown = await res.json();
    if (data === null) return fallback;
    const parsed = parseScene(data, (f) => `scene/${f}`);
    if (!parsed.ok) {
      console.warn("scene.json is not usable; using the fallback board", parsed.errors);
      return fallback;
    }
    return parsed.scene;
  } catch {
    return fallback;
  }
}
