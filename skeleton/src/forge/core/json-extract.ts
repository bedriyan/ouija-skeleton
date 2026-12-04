/**
 * Pull one JSON value out of a language model's reply. Small local models
 * sometimes add thinking blocks, code fences or a sentence of prose around
 * the JSON even when told not to.
 */
export function extractJson(text: string): unknown {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, " ")
    .replace(/<think>[\s\S]*$/i, " ")
    .replace(/```(?:json)?/gi, " ");
  for (let start = cleaned.search(/[{[]/); start !== -1 && start < cleaned.length; ) {
    const end = matchingEnd(cleaned, start);
    if (end !== -1) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        // Not JSON after all (for example prose in braces). Look further on.
      }
    }
    const next = cleaned.slice(start + 1).search(/[{[]/);
    start = next === -1 ? -1 : start + 1 + next;
  }
  throw new Error("model reply contained no JSON");
}

/** Index of the bracket closing the one at `start`, aware of strings. -1 if unbalanced. */
function matchingEnd(s: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i] as string;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
