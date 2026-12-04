import type { AmbiguityNote } from "./types.js";

export type ForgeStage = "prescription" | "question" | "image" | "audio";

/** One rejected attempt. There is no field that could hold a secret. */
export interface ForgeLogEntry {
  stage: ForgeStage;
  itemId: string;
  attempt: number;
  reason: string;
  outcome: "retried" | "fell-back";
}

export interface ForgeItemResult {
  stage: ForgeStage;
  itemId: string;
  attempts: number;
  final: "accepted" | "fell-back";
}

export interface ForgeLog {
  version: 1;
  summary: { accepted: number; rejectedAttempts: number; fellBack: number };
  /** Every rejected attempt and why. */
  rejections: ForgeLogEntry[];
  /** Final result per generated item. */
  results: ForgeItemResult[];
  /** Conservative interpretations made while reading the prescription. */
  interpretationNotes: AmbiguityNote[];
}

export function buildForgeLog(
  rejections: readonly ForgeLogEntry[],
  results: readonly ForgeItemResult[],
  interpretationNotes: readonly AmbiguityNote[] = [],
): ForgeLog {
  return {
    version: 1,
    summary: {
      accepted: results.filter((r) => r.final === "accepted").length,
      rejectedAttempts: rejections.length,
      fellBack: results.filter((r) => r.final === "fell-back").length,
    },
    rejections: rejections.map((r) => ({ ...r })),
    results: results.map((r) => ({ ...r })),
    interpretationNotes: interpretationNotes.map((n) => ({ ...n })),
  };
}
