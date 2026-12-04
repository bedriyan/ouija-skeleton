/**
 * Loading a game folder. `loadGame` reads `recipe.json`, validates it
 * against the recipe schema, then checks that every referenced file exists.
 * A game either loads completely or fails with a precise list of what is
 * wrong; it never runs with a missing asset.
 */

import { collectAssetRefs, missingAssets, parseRecipe, type Recipe, type RecipeIssue } from "./recipe.js";

export interface GameSource {
  /** Text of a file in the folder. Rejects if it cannot be read. */
  readText(path: string): Promise<string>;
  /** True if the file exists in the folder. */
  exists(path: string): Promise<boolean>;
  /** URL the browser can load the file from. */
  url(path: string): string;
}

export interface LoadedGame {
  readonly recipe: Recipe;
  /** URL for a path that the recipe references. */
  url(path: string): string;
}

export type GameLoadErrorKind = "no-recipe" | "invalid-recipe" | "missing-assets";

export class GameLoadError extends Error {
  constructor(
    readonly kind: GameLoadErrorKind,
    message: string,
    readonly issues: readonly RecipeIssue[] = [],
    readonly missing: readonly string[] = [],
  ) {
    super(message);
    this.name = "GameLoadError";
  }
}

export const RECIPE_FILE = "recipe.json";

export async function loadGame(source: GameSource): Promise<LoadedGame> {
  let text: string;
  try {
    text = await source.readText(RECIPE_FILE);
  } catch {
    throw new GameLoadError("no-recipe", `${RECIPE_FILE} was not found in the game folder`);
  }
  const parsed = parseRecipe(text);
  if (!parsed.ok) {
    throw new GameLoadError("invalid-recipe", `${RECIPE_FILE} is not a valid recipe`, parsed.errors);
  }
  const recipe = parsed.recipe;

  const missing = await probe(recipe, source);
  if (missing.length > 0) {
    throw new GameLoadError("missing-assets", `${missing.length} referenced file(s) are missing`, [], missing);
  }
  return { recipe, url: (p) => source.url(p) };
}

async function probe(recipe: Recipe, source: GameSource): Promise<string[]> {
  const refs = collectAssetRefs(recipe);
  const found = await Promise.all(refs.map(async (p) => ((await source.exists(p).catch(() => false)) ? p : null)));
  const have = new Set(found.filter((p): p is string => p !== null));
  return missingAssets(recipe, have);
}

/** Plain, in-character message for a load failure. Always ends with what to do next. */
export function describeLoadError(err: unknown): string {
  if (err instanceof GameLoadError) {
    switch (err.kind) {
      case "no-recipe":
        return "Oh dear, this game has no recipe.json. Choose another game from the start screen, or ask whoever made it to check the folder.";
      case "invalid-recipe": {
        const first = err.issues.slice(0, 3).map((i) => `${i.path || "recipe"}: ${i.message}`).join("; ");
        return `The spirit board can't read this game's recipe (${first}). Ask whoever made it to fix those lines, or choose another game.`;
      }
      case "missing-assets":
        return `A few pictures or sounds are missing (${err.missing.slice(0, 4).join(", ")}). Put those files in the game folder, or choose another game.`;
    }
  }
  return "The spirit board couldn't open this game. Reload the page, or choose another game.";
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export type FetchLike = (input: string, init?: { method?: string }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

/** Game folder served over HTTP at `baseUrl` (with or without a trailing slash). */
export function httpGameSource(baseUrl: string, fetchFn: FetchLike = fetch as unknown as FetchLike): GameSource {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const url = (p: string): string => `${base}${p}`;
  return {
    url,
    async readText(path) {
      const res = await fetchFn(url(path));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    },
    async exists(path) {
      let res = await fetchFn(url(path), { method: "HEAD" });
      if (res.status === 405 || res.status === 501) res = await fetchFn(url(path));
      if (!res.ok) return false;
      // A dev server may answer a missing file with its HTML fallback page.
      const type = res.headers.get("content-type") ?? "";
      return !type.toLowerCase().startsWith("text/html");
    },
  };
}

/** In-memory folder, for tests. Keys are relative paths. */
export function memoryGameSource(files: ReadonlyMap<string, string> | Record<string, string>): GameSource {
  const map = files instanceof Map ? files : new Map(Object.entries(files));
  return {
    url: (p) => `memory://${p}`,
    readText: async (p) => {
      const v = map.get(p);
      if (v === undefined) throw new Error("not found");
      return v;
    },
    exists: async (p) => map.has(p),
  };
}
