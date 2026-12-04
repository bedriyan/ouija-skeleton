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

/**
 * Third look at each question, with a different framing: state the keyed answer as a claim
 * and ask whether EVERY part of it is true. This catches questions that bundle two facts
 * ("the smallest and deepest ocean") where the key fits only one of them.
 */
export function buildClaimPrompt(text: string, answer: string, trueFalse: boolean): string {
  const claim = trueFalse ? `The statement "${text}" is ${answer.toLowerCase()}.` : `Question: ${text}\nAnswer: ${answer}`;
  return [
    "You are a strict fact checker. Read the claim below and check every single part of it against well-established facts.",
    claim,
    trueFalse
      ? "Is the claim completely correct?"
      : "Is the answer completely correct for the question, with every part of the question true of that answer, and no other well-known answer that fits equally well or better?",
    'Reply with JSON only: {"completelyCorrect": true or false, "problem": "one short sentence if false, otherwise empty"}',
  ].join("\n");
}

export function judgeClaim(raw: unknown): VerifyVerdict {
  if (typeof raw !== "object" || raw === null) return { ok: false, reason: "fact check gave no usable answer" };
  const o = raw as Record<string, unknown>;
  if (o.completelyCorrect === true) return { ok: true };
  if (o.completelyCorrect === false) {
    const why = typeof o.problem === "string" && o.problem.trim() ? o.problem.trim().slice(0, 160) : "no reason given";
    return { ok: false, reason: `fact check says the answer is not completely correct: ${why}` };
  }
  return { ok: false, reason: "fact check gave no usable answer" };
}
