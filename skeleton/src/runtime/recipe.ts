/**
 * Recipe: the contract between the game-forge (writes games) and the
 * runtime (plays them). A game is a self-contained folder:
 *
 *   <game>/recipe.json
 *   <game>/images/...   (optional, any path inside the folder)
 *   <game>/audio/...    (optional, any path inside the folder)
 *
 * This is the ONE module that defines the format. `validateRecipe` is
 * the schema; the runtime validates every game with it at load time, and
 * the forge should validate with it before writing. Documented in
 * `skeleton/src/runtime/RECIPE.md`.
 *
 * Pure: no DOM, no fetch. All angles are head angles in degrees; the sign
 * convention lives in `../angles.ts` (negative / positive below refer to
 * the sign of the angle on that axis).
 */

export const RECIPE_SCHEMA_VERSION = 1;

export type RecipeAxis = "yaw" | "pitch" | "roll";
export type Direction = "negative" | "positive";
export type ThemeVariant = "classic" | "kids" | "midnight";

export const RECIPE_AXES: readonly RecipeAxis[] = ["yaw", "pitch", "roll"];
export const DIRECTIONS: readonly Direction[] = ["negative", "positive"];
export const THEME_VARIANTS: readonly ThemeVariant[] = ["classic", "kids", "midnight"];

/** Limits shared with the forge so both sides agree. */
export const LIMITS = {
  titleMax: 80,
  lineTextMax: 200,
  optionTextMax: 40,
  /** Smallest prescribed angle. Below this the target would sit inside the neutral zone. */
  angleDegMin: 12,
  angleDegMax: 60,
  repsMax: 100,
  dwellSecondsMin: 0.5,
  dwellSecondsMax: 10,
  questionsMax: 100,
  optionsMin: 2,
  optionsMax: 4,
} as const;

/** One spoken/written ghost line. If `audio` is absent the runtime uses speech synthesis. */
export interface Line {
  readonly text: string;
  /** Path of an audio file inside the game folder. */
  readonly audio?: string;
}

export interface Movement {
  readonly id: string;
  readonly axis: RecipeAxis;
  /** Prescribed angle in degrees (magnitude). Always clamped to the calibrated range. */
  readonly angleDeg: number;
  readonly reps: number;
}

export interface AnswerOption {
  readonly id: string;
  /** Drawn by the UI, never baked into an image. */
  readonly text: string;
  /** Id of the movement that selects this option. */
  readonly movement: string;
  /** Which way along the movement's axis the option sits. */
  readonly direction: Direction;
}

export interface Question {
  readonly id: string;
  readonly prompt: Line;
  readonly hint?: Line;
  /** 2 to 4 options, exactly one of which is `answer`. */
  readonly options: readonly AnswerOption[];
  /** Id of the correct option. */
  readonly answer: string;
  readonly onCorrect?: Line;
  readonly onWrong?: Line;
}

export interface Images {
  readonly board?: string;
  readonly planchette?: string;
  readonly cover?: string;
  readonly ghostCalm?: string;
  readonly ghostHappy?: string;
  readonly ghostOops?: string;
  readonly ghostSlow?: string;
}

export interface Sounds {
  /** Looping whisper; its volume grows as the player nears an answer. */
  readonly whisper?: string;
  readonly correct?: string;
  readonly wrong?: string;
  readonly edgeWarning?: string;
}

/**
 * Named system lines the runtime speaks outside the questions. Each is
 * optional; without one the runtime uses its built-in text (read with speech
 * synthesis, except where noted in RECIPE.md).
 */
export const VOICE_IDS = [
  "warmupCentre",
  "warmupLeft",
  "warmupRight",
  "warmupDown",
  "warmupUp",
  "warmupTiltLeft",
  "warmupTiltRight",
  "warmupReached",
  "slowDown",
] as const;
export type VoiceId = (typeof VOICE_IDS)[number];
export type Voice = Partial<Record<VoiceId, Line>>;

export interface Recipe {
  readonly schemaVersion: typeof RECIPE_SCHEMA_VERSION;
  readonly title: string;
  /** BCP-47 tag for speech-synthesis fallback. Default "en". */
  readonly language?: string;
  readonly theme: { readonly variant: ThemeVariant };
  /** Time the head must stay inside an answer zone to select it. */
  readonly dwellSeconds: number;
  readonly movements: readonly Movement[];
  readonly questions: readonly Question[];
  readonly intro?: Line;
  readonly outro?: Line;
  /** Missing slots fall back to the art bundled with the player. */
  readonly images?: Images;
  /** Missing slots fall back to built-in soft synthesized sounds. */
  readonly sounds?: Sounds;
  /** Optional recorded system lines (warm-up instructions, the slow-down hint). */
  readonly voice?: Voice;
  /** Conservative interpretations the forge applied to an ambiguous prescription. */
  readonly conservativeChoices?: readonly string[];
}

export interface RecipeIssue {
  /** JSON path, e.g. `questions[1].options[0].text`. */
  readonly path: string;
  readonly message: string;
}

export type RecipeResult =
  | { readonly ok: true; readonly recipe: Recipe }
  | { readonly ok: false; readonly errors: readonly RecipeIssue[] };

// ---------------------------------------------------------------------------
// Validation (the schema)
// ---------------------------------------------------------------------------

const IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a)$/i;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
const LANG_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * A safe relative path inside the game folder: no scheme, no leading slash,
 * no backslashes, no `.` or `..` segments, no control characters.
 */
export function isSafeRelativePath(p: string): boolean {
  if (p.length === 0 || p.length > 200) return false;
  if (p.startsWith("/") || p.includes("\\") || p.includes(":") || p.includes("?") || p.includes("#")) {
    return false;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(p)) return false;
  return p.split("/").every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

class Collector {
  readonly issues: RecipeIssue[] = [];
  add(path: string, message: string): void {
    this.issues.push({ path, message });
  }
}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkKeys(c: Collector, path: string, o: Obj, allowed: readonly string[]): void {
  for (const k of Object.keys(o)) {
    if (!allowed.includes(k)) c.add(path === "" ? k : `${path}.${k}`, "unknown field");
  }
}

function str(c: Collector, path: string, v: unknown, max: number): string | undefined {
  if (typeof v !== "string") {
    c.add(path, "must be a string");
    return undefined;
  }
  const t = v.trim();
  if (t.length === 0) {
    c.add(path, "must not be empty");
    return undefined;
  }
  if (t.length > max) {
    c.add(path, `must be at most ${max} characters`);
    return undefined;
  }
  return v;
}

function id(c: Collector, path: string, v: unknown): string | undefined {
  if (typeof v !== "string" || !ID_RE.test(v)) {
    c.add(path, "must be an id: letters, digits, '-' or '_', 1 to 40 characters");
    return undefined;
  }
  return v;
}

function num(c: Collector, path: string, v: unknown, min: number, max: number, integer = false): number | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    c.add(path, "must be a finite number");
    return undefined;
  }
  if (integer && !Number.isInteger(v)) {
    c.add(path, "must be a whole number");
    return undefined;
  }
  if (v < min || v > max) {
    c.add(path, `must be between ${min} and ${max}`);
    return undefined;
  }
  return v;
}

function assetPath(c: Collector, path: string, v: unknown, kind: "image" | "audio"): string | undefined {
  if (typeof v !== "string") {
    c.add(path, "must be a string path inside the game folder");
    return undefined;
  }
  if (!isSafeRelativePath(v)) {
    c.add(path, "must be a relative path inside the game folder (no '..', no leading '/', no URL)");
    return undefined;
  }
  if (!(kind === "image" ? IMAGE_EXT : AUDIO_EXT).test(v)) {
    c.add(path, kind === "image" ? "must be a .png, .jpg, .jpeg or .webp file" : "must be a .mp3, .wav, .ogg or .m4a file");
    return undefined;
  }
  return v;
}

function line(c: Collector, path: string, v: unknown): Line | undefined {
  if (!isObj(v)) {
    c.add(path, "must be an object with a text");
    return undefined;
  }
  checkKeys(c, path, v, ["text", "audio"]);
  const text = str(c, `${path}.text`, v["text"], LIMITS.lineTextMax);
  const audio = v["audio"] === undefined ? undefined : assetPath(c, `${path}.audio`, v["audio"], "audio");
  if (text === undefined) return undefined;
  return audio === undefined ? { text } : { text, audio };
}

function optionalLine(c: Collector, path: string, v: unknown): Line | undefined {
  return v === undefined ? undefined : line(c, path, v);
}

function movement(c: Collector, path: string, v: unknown): Movement | undefined {
  if (!isObj(v)) {
    c.add(path, "must be an object");
    return undefined;
  }
  checkKeys(c, path, v, ["id", "axis", "angleDeg", "reps"]);
  const mid = id(c, `${path}.id`, v["id"]);
  const axis = v["axis"];
  if (axis !== "yaw" && axis !== "pitch" && axis !== "roll") c.add(`${path}.axis`, "must be 'yaw', 'pitch' or 'roll'");
  const angleDeg = num(c, `${path}.angleDeg`, v["angleDeg"], LIMITS.angleDegMin, LIMITS.angleDegMax);
  const reps = num(c, `${path}.reps`, v["reps"], 1, LIMITS.repsMax, true);
  if (mid === undefined || (axis !== "yaw" && axis !== "pitch" && axis !== "roll") || angleDeg === undefined || reps === undefined) {
    return undefined;
  }
  return { id: mid, axis, angleDeg, reps };
}

function option(c: Collector, path: string, v: unknown): AnswerOption | undefined {
  if (!isObj(v)) {
    c.add(path, "must be an object");
    return undefined;
  }
  checkKeys(c, path, v, ["id", "text", "movement", "direction"]);
  const oid = id(c, `${path}.id`, v["id"]);
  const text = str(c, `${path}.text`, v["text"], LIMITS.optionTextMax);
  const mv = id(c, `${path}.movement`, v["movement"]);
  const direction = v["direction"];
  if (direction !== "negative" && direction !== "positive") c.add(`${path}.direction`, "must be 'negative' or 'positive'");
  if (oid === undefined || text === undefined || mv === undefined || (direction !== "negative" && direction !== "positive")) {
    return undefined;
  }
  return { id: oid, text, movement: mv, direction };
}

function question(c: Collector, path: string, v: unknown, movements: ReadonlyMap<string, Movement>): Question | undefined {
  if (!isObj(v)) {
    c.add(path, "must be an object");
    return undefined;
  }
  checkKeys(c, path, v, ["id", "prompt", "hint", "options", "answer", "onCorrect", "onWrong"]);
  const qid = id(c, `${path}.id`, v["id"]);
  const prompt = line(c, `${path}.prompt`, v["prompt"]);
  const hint = optionalLine(c, `${path}.hint`, v["hint"]);
  const onCorrect = optionalLine(c, `${path}.onCorrect`, v["onCorrect"]);
  const onWrong = optionalLine(c, `${path}.onWrong`, v["onWrong"]);
  const answer = id(c, `${path}.answer`, v["answer"]);

  const options: AnswerOption[] = [];
  const rawOptions = v["options"];
  if (!Array.isArray(rawOptions)) {
    c.add(`${path}.options`, "must be a list");
  } else {
    if (rawOptions.length < LIMITS.optionsMin || rawOptions.length > LIMITS.optionsMax) {
      c.add(`${path}.options`, `must have ${LIMITS.optionsMin} to ${LIMITS.optionsMax} options`);
    }
    rawOptions.forEach((o, i) => {
      const parsed = option(c, `${path}.options[${i}]`, o);
      if (parsed) options.push(parsed);
    });
    const ids = new Set<string>();
    const texts = new Set<string>();
    const slots = new Set<string>();
    options.forEach((o, i) => {
      const p = `${path}.options[${i}]`;
      if (ids.has(o.id)) c.add(`${p}.id`, "duplicate option id");
      ids.add(o.id);
      const t = o.text.trim().toLowerCase();
      if (texts.has(t)) c.add(`${p}.text`, "duplicate option text");
      texts.add(t);
      const mv = movements.get(o.movement);
      if (!mv) {
        c.add(`${p}.movement`, `no movement with id '${o.movement}'`);
      } else {
        const slot = `${mv.axis}:${o.direction}`;
        if (slots.has(slot)) c.add(`${p}.direction`, `another option already sits at ${mv.axis} ${o.direction}`);
        slots.add(slot);
      }
    });
    if (answer !== undefined && options.length === rawOptions.length && !ids.has(answer)) {
      c.add(`${path}.answer`, "must be the id of one of the options");
    }
  }

  if (qid === undefined || prompt === undefined || answer === undefined) return undefined;
  return {
    id: qid,
    prompt,
    ...(hint ? { hint } : {}),
    options,
    answer,
    ...(onCorrect ? { onCorrect } : {}),
    ...(onWrong ? { onWrong } : {}),
  };
}

function images(c: Collector, path: string, v: unknown): Images | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) {
    c.add(path, "must be an object");
    return undefined;
  }
  const keys = ["board", "planchette", "cover", "ghostCalm", "ghostHappy", "ghostOops", "ghostSlow"] as const;
  checkKeys(c, path, v, keys);
  const out: Record<string, string> = {};
  for (const k of keys) {
    if (v[k] === undefined) continue;
    const p = assetPath(c, `${path}.${k}`, v[k], "image");
    if (p !== undefined) out[k] = p;
  }
  return out as Images;
}

function sounds(c: Collector, path: string, v: unknown): Sounds | undefined {
  if (v === undefined) return undefined;
  if (!isObj(v)) {
    c.add(path, "must be an object");
    return undefined;
  }
  const keys = ["whisper", "correct", "wrong", "edgeWarning"] as const;
  checkKeys(c, path, v, keys);
  const out: Record<string, string> = {};
  for (const k of keys) {
    if (v[k] === undefined) continue;
    const p = assetPath(c, `${path}.${k}`, v[k], "audio");
    if (p !== undefined) out[k] = p;
  }
  return out as Sounds;
}

/**
 * Validate an unknown value against the recipe schema. On success the
 * returned recipe is normalized (known fields only, canonical key order).
 */
export function validateRecipe(input: unknown): RecipeResult {
  const c = new Collector();
  if (!isObj(input)) return { ok: false, errors: [{ path: "", message: "recipe must be a JSON object" }] };
  checkKeys(c, "", input, [
    "schemaVersion", "title", "language", "theme", "dwellSeconds", "movements", "questions",
    "intro", "outro", "images", "sounds", "voice", "conservativeChoices",
  ]);

  if (input["schemaVersion"] !== RECIPE_SCHEMA_VERSION) {
    c.add("schemaVersion", `must be ${RECIPE_SCHEMA_VERSION}`);
  }
  const title = str(c, "title", input["title"], LIMITS.titleMax);

  let language: string | undefined;
  if (input["language"] !== undefined) {
    if (typeof input["language"] === "string" && LANG_RE.test(input["language"])) language = input["language"];
    else c.add("language", "must be a BCP-47 language tag such as 'en' or 'tr'");
  }

  let variant: ThemeVariant | undefined;
  const theme = input["theme"];
  if (!isObj(theme)) {
    c.add("theme", "must be an object with a variant");
  } else {
    checkKeys(c, "theme", theme, ["variant"]);
    const v = theme["variant"];
    if (v === "classic" || v === "kids" || v === "midnight") variant = v;
    else c.add("theme.variant", `must be one of ${THEME_VARIANTS.join(", ")}`);
  }

  const dwellSeconds = num(c, "dwellSeconds", input["dwellSeconds"], LIMITS.dwellSecondsMin, LIMITS.dwellSecondsMax);

  const movs: Movement[] = [];
  const rawMovs = input["movements"];
  if (!Array.isArray(rawMovs) || rawMovs.length < 1 || rawMovs.length > 6) {
    c.add("movements", "must be a list of 1 to 6 movements");
  } else {
    rawMovs.forEach((m, i) => {
      const parsed = movement(c, `movements[${i}]`, m);
      if (parsed) movs.push(parsed);
    });
    const seen = new Set<string>();
    movs.forEach((m, i) => {
      if (seen.has(m.id)) c.add(`movements[${i}].id`, "duplicate movement id");
      seen.add(m.id);
    });
  }
  const byId = new Map(movs.map((m) => [m.id, m] as const));

  const qs: Question[] = [];
  const rawQs = input["questions"];
  if (!Array.isArray(rawQs) || rawQs.length < 1 || rawQs.length > LIMITS.questionsMax) {
    c.add("questions", `must be a list of 1 to ${LIMITS.questionsMax} questions`);
  } else {
    rawQs.forEach((q, i) => {
      const parsed = question(c, `questions[${i}]`, q, byId);
      if (parsed) qs.push(parsed);
    });
    const seen = new Set<string>();
    qs.forEach((q, i) => {
      if (seen.has(q.id)) c.add(`questions[${i}].id`, "duplicate question id");
      seen.add(q.id);
    });
  }

  const intro = optionalLine(c, "intro", input["intro"]);
  const outro = optionalLine(c, "outro", input["outro"]);
  const imgs = images(c, "images", input["images"]);
  const snds = sounds(c, "sounds", input["sounds"]);
  let voice: Record<string, Line> | undefined;
  const rawVoice = input["voice"];
  if (rawVoice !== undefined) {
    if (!isObj(rawVoice)) c.add("voice", "must be an object of named lines");
    else {
      checkKeys(c, "voice", rawVoice, VOICE_IDS);
      voice = {};
      for (const k of VOICE_IDS) {
        if (rawVoice[k] === undefined) continue;
        const l = line(c, `voice.${k}`, rawVoice[k]);
        if (l) voice[k] = l;
      }
    }
  }

  let choices: string[] | undefined;
  if (input["conservativeChoices"] !== undefined) {
    const raw = input["conservativeChoices"];
    if (!Array.isArray(raw) || raw.length > 50) {
      c.add("conservativeChoices", "must be a list of at most 50 strings");
    } else {
      choices = [];
      raw.forEach((s, i) => {
        const t = str(c, `conservativeChoices[${i}]`, s, 400);
        if (t !== undefined) choices?.push(t);
      });
    }
  }

  if (c.issues.length > 0 || title === undefined || variant === undefined || dwellSeconds === undefined) {
    return { ok: false, errors: c.issues.length > 0 ? c.issues : [{ path: "", message: "invalid recipe" }] };
  }

  const recipe: Recipe = {
    schemaVersion: RECIPE_SCHEMA_VERSION,
    title,
    ...(language !== undefined ? { language } : {}),
    theme: { variant },
    dwellSeconds,
    movements: movs,
    questions: qs,
    ...(intro ? { intro } : {}),
    ...(outro ? { outro } : {}),
    ...(imgs ? { images: imgs } : {}),
    ...(snds ? { sounds: snds } : {}),
    ...(voice ? { voice: voice as Voice } : {}),
    ...(choices ? { conservativeChoices: choices } : {}),
  };
  return { ok: true, recipe };
}

/** Parse `recipe.json` text. JSON syntax errors become a single issue. */
export function parseRecipe(text: string): RecipeResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [{ path: "", message: `not valid JSON: ${e instanceof Error ? e.message : "parse error"}` }] };
  }
  return validateRecipe(data);
}

/** Canonical serialization: what the forge writes to `recipe.json`. */
export function serializeRecipe(recipe: Recipe): string {
  return `${JSON.stringify(recipe, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

/** Every file path the recipe references, deduplicated, in a stable order. */
export function collectAssetRefs(recipe: Recipe): string[] {
  const refs = new Set<string>();
  const add = (p: string | undefined): void => {
    if (p !== undefined) refs.add(p);
  };
  for (const v of Object.values(recipe.images ?? {})) add(v);
  for (const v of Object.values(recipe.sounds ?? {})) add(v);
  add(recipe.intro?.audio);
  add(recipe.outro?.audio);
  for (const v of Object.values(recipe.voice ?? {})) add(v?.audio);
  for (const q of recipe.questions) {
    add(q.prompt.audio);
    add(q.hint?.audio);
    add(q.onCorrect?.audio);
    add(q.onWrong?.audio);
  }
  return [...refs];
}

/** Referenced paths that are not in `available`. Empty means the game is complete. */
export function missingAssets(recipe: Recipe, available: ReadonlySet<string> | ((path: string) => boolean)): string[] {
  const has = typeof available === "function" ? available : (p: string): boolean => available.has(p);
  return collectAssetRefs(recipe).filter((p) => !has(p));
}
