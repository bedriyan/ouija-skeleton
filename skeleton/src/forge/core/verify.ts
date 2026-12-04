/**
 * Second pass over each question: a model that is NOT shown the answer key
 * solves the question, and the result must be exactly the key.
 */
const LETTERS = "ABCD";

export function buildVerifyPrompt(text: string, options: readonly string[]): string {
  return [
    "You are checking a trivia question. You are NOT told the answer. Work out which options are factually correct.",
    `Question: ${text}`,
    "(If it is a statement rather than a question, the option True means the statement is true.)",
    ...options.map((o, i) => `${LETTERS[i]}) ${o}`),
    'Reply with JSON only: {"correct":["B"]} listing the letter of EVERY option that is correct.',
    'If none is correct, reply {"correct":[]}. If the question is ambiguous or more than one option is correct, list all of them.',
  ].join("\n");
}

/** Indices the verifier says are correct, or null when the reply is unusable. */
export function parseVerifyAnswer(raw: unknown, optionCount: number): number[] | null {
  if (typeof raw !== "object" || raw === null) return null;
  const list = (raw as Record<string, unknown>).correct;
  if (!Array.isArray(list)) return null;
  const out = new Set<number>();
  for (const item of list) {
    const idx = typeof item === "string" ? LETTERS.indexOf(item.trim().toUpperCase().slice(0, 1)) : typeof item === "number" ? item : -1;
    if (!Number.isInteger(idx) || idx < 0 || idx >= optionCount || (typeof item === "string" && item.trim().length === 0)) return null;
    out.add(idx);
  }
  return [...out].sort((a, b) => a - b);
}

export type VerifyVerdict = { ok: true } | { ok: false; reason: string };

/** Compare the verifier's answer with the key. Exactly one right answer, and it matches. */
export function judgeVerification(picked: number[] | null, keyIndex: number): VerifyVerdict {
  if (picked === null) return { ok: false, reason: "verifier gave no usable answer" };
  const L = (i: number) => LETTERS[i] ?? String(i);
  if (picked.length === 0) return { ok: false, reason: `verifier found no correct option (key says ${L(keyIndex)})` };
  if (picked.length > 1) return { ok: false, reason: `verifier found ${picked.length} correct options (${picked.map(L).join(", ")}); key says ${L(keyIndex)}` };
  if (picked[0] !== keyIndex) return { ok: false, reason: `verifier picked ${L(picked[0] as number)} but key says ${L(keyIndex)}` };
  return { ok: true };
}
