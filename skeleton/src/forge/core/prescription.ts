import {
  DEFAULT_AMPLITUDE_DEG,
  DEFAULT_DWELL_SECONDS,
  DEFAULT_REPS,
  MAX_AMPLITUDE_DEG,
  MAX_DWELL_SECONDS,
  MAX_REPS,
  MIN_AMPLITUDE_DEG,
  MIN_DWELL_SECONDS,
  MIN_REPS,
} from "./defaults.js";
import { isAxis, type AmbiguityNote, type Audience, type Movement } from "./types.js";

export type QuestionStyle = "multiple-choice" | "true-false";

export interface PatientInterests {
  questionStyle: QuestionStyle;
  ageDescriptor?: string;
  /** BCP-47 tag for the game's language. */
  language: string;
  audience: Audience;
  topics: string[];
}

export type ThemeVariant = "classic" | "kids" | "midnight";

export interface ThemeHints {
  title?: string;
  variant: ThemeVariant;
  /** Plain-language visual motifs for image prompts. No text. */
  visualMotifs: string;
}

export interface ParsedPrescription {
  movements: Movement[];
  interests: PatientInterests;
  theme: ThemeHints;
  ambiguities: AmbiguityNote[];
}

export interface NumericBounds {
  min: number;
  max: number;
  fallback: number;
}

/**
 * Pick one value out of zero or more candidates, always the smaller one, and
 * always say so. Result is clamped to bounds; with no usable candidate the
 * conservative fallback is used.
 */
export function resolveAmbiguity(
  field: string,
  candidates: readonly unknown[],
  bounds: NumericBounds,
): { value: number; note: AmbiguityNote | null } {
  const usable = candidates.filter((c): c is number => typeof c === "number" && Number.isFinite(c) && c > 0);
  if (usable.length === 0) {
    return {
      value: bounds.fallback,
      note: { field, choice: String(bounds.fallback), reason: "not specified; used the conservative default" },
    };
  }
  const smallest = Math.min(...usable);
  const value = Math.min(bounds.max, Math.max(bounds.min, smallest));
  let reason: string | null = null;
  if (usable.length > 1) reason = `several values given (${usable.join(", ")}); used the smallest`;
  else if (value !== usable[0]) reason = `${usable[0]} is outside ${bounds.min}..${bounds.max}; clamped`;
  return { value, note: reason ? { field, choice: String(value), reason } : null };
}

function asCandidates(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
}

function str(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/\s+/g, " ").trim();
  return t.length === 0 ? undefined : t.slice(0, max);
}

/** Motifs for image prompts; a model may return a string or a list of strings. */
function motifs(v: unknown): string {
  const text = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").join(", ") : v;
  return str(text, 200) ?? "gentle candlelit antique motifs";
}

function themeVariant(v: unknown, audience: Audience): ThemeVariant {
  if (v === "classic" || v === "kids" || v === "midnight") return v;
  return audience === "child" ? "kids" : "classic";
}

function language(v: unknown): string {
  return typeof v === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(v) ? v : "en";
}

/**
 * Validate whatever JSON Gemini returned for a prescription. Never throws;
 * ambiguity is resolved conservatively and recorded.
 */
export function validateGeminiExtraction(raw: unknown): ParsedPrescription | { error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { error: "extraction is not an object" };
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.movements)) return { error: "extraction has no movements array" };

  const ambiguities: AmbiguityNote[] = [];
  const movements: Movement[] = [];
  for (const [i, m] of obj.movements.entries()) {
    if (typeof m !== "object" || m === null) continue;
    const mo = m as Record<string, unknown>;
    const axisCandidates = asCandidates(mo.axis).filter(isAxis);
    const axis = axisCandidates[0];
    if (axis === undefined) {
      ambiguities.push({ field: `movements[${i}].axis`, choice: "skipped", reason: "no recognizable axis (yaw, pitch, roll)" });
      continue;
    }
    if (axisCandidates.length > 1) {
      ambiguities.push({ field: `movements[${i}].axis`, choice: axis, reason: `several axes given; used the first named (${axis})` });
    }
    const ampCandidates = asCandidates(mo.amplitudeDeg).filter((c): c is number => typeof c === "number" && Number.isFinite(c) && c > 0);
    const smallest = ampCandidates.length > 0 ? Math.min(...ampCandidates) : undefined;
    if (smallest !== undefined && smallest < MIN_AMPLITUDE_DEG) {
      // Never widen a prescription: an angle the game cannot represent is left out.
      ambiguities.push({
        field: `movements[${i}].amplitudeDeg`,
        choice: "left out",
        reason: `${smallest} degrees is below the smallest angle the game supports (${MIN_AMPLITUDE_DEG}); not widened`,
      });
      continue;
    }
    const amp = resolveAmbiguity(`movements[${i}].amplitudeDeg`, ampCandidates, {
      min: MIN_AMPLITUDE_DEG,
      max: MAX_AMPLITUDE_DEG,
      fallback: DEFAULT_AMPLITUDE_DEG,
    });
    const reps = resolveAmbiguity(`movements[${i}].reps`, asCandidates(mo.reps), {
      min: MIN_REPS,
      max: MAX_REPS,
      fallback: DEFAULT_REPS,
    });
    const dwell = resolveAmbiguity(`movements[${i}].dwellSeconds`, asCandidates(mo.dwellSeconds), {
      min: MIN_DWELL_SECONDS,
      max: MAX_DWELL_SECONDS,
      fallback: DEFAULT_DWELL_SECONDS,
    });
    for (const r of [amp, reps, dwell]) if (r.note) ambiguities.push(r.note);
    const next: Movement = {
      axis,
      amplitudeDeg: amp.value,
      reps: Math.max(MIN_REPS, Math.round(reps.value)),
      dwellSeconds: dwell.value,
    };
    const existing = movements.find((x) => x.axis === axis);
    if (existing) {
      // The game has one movement per axis (it covers both directions).
      existing.amplitudeDeg = Math.min(existing.amplitudeDeg, next.amplitudeDeg);
      existing.reps = Math.min(MAX_REPS, existing.reps + next.reps);
      existing.dwellSeconds = Math.min(existing.dwellSeconds, next.dwellSeconds);
      ambiguities.push({ field: `movements[${i}]`, choice: `merged into ${axis}`, reason: "one movement per axis; used the smaller angle and shorter hold" });
    } else movements.push(next);
  }
  if (movements.length === 0) {
    const why = ambiguities.map((a) => `${a.field}: ${a.reason}`).join("; ");
    return { error: `no parseable movement instruction${why ? ` (${why})` : ""}` };
  }

  const patient = (typeof obj.patient === "object" && obj.patient !== null ? obj.patient : {}) as Record<string, unknown>;
  const theme = (typeof obj.theme === "object" && obj.theme !== null ? obj.theme : {}) as Record<string, unknown>;
  const audience: Audience =
    patient.audience === "child" || patient.audience === "senior" || patient.audience === "adult" ? patient.audience : "adult";
  const topics = (Array.isArray(patient.topics) ? patient.topics : [])
    .map((t) => str(t, 60))
    .filter((t): t is string => t !== undefined)
    .slice(0, 5);

  return {
    movements,
    interests: { questionStyle: patient.questionStyle === "true-false" ? "true-false" : "multiple-choice", ageDescriptor: str(patient.ageDescriptor, 60), language: language(patient.language), audience, topics },
    theme: {
      title: str(theme.title, 60),
      variant: themeVariant(theme.variant, audience),
      visualMotifs: motifs(theme.visualMotifs),
    },
    ambiguities,
  };
}

export function hasParseableMovement(p: ParsedPrescription): boolean {
  return p.movements.length > 0;
}
