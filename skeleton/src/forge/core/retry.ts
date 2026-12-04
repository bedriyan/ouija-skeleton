import { MAX_ATTEMPTS } from "./defaults.js";
import { FatalForgeError } from "./errors.js";

export type AttemptResult = "accepted" | "rejected";

export interface RetryState {
  attempts: number;
  outcome: "pending" | "accepted" | "fell-back";
}

export function initialRetryState(): RetryState {
  return { attempts: 0, outcome: "pending" };
}

/** Pure transition. Once accepted or fell back, the state no longer changes. */
export function nextRetryState(state: RetryState, result: AttemptResult, maxAttempts: number = MAX_ATTEMPTS): RetryState {
  if (state.outcome !== "pending") return state;
  const attempts = state.attempts + 1;
  if (result === "accepted") return { attempts, outcome: "accepted" };
  return { attempts, outcome: attempts >= maxAttempts ? "fell-back" : "pending" };
}

export function isExhausted(state: RetryState): boolean {
  return state.outcome === "fell-back";
}

export type AttemptOutcome<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface RejectionEvent {
  attempt: number;
  reason: string;
  /** "fell-back" only on the rejection that used the last attempt. */
  outcome: "retried" | "fell-back";
}

export type RetryResult<T> =
  | { status: "accepted"; value: T; attempts: number }
  | { status: "fell-back"; attempts: number };

/**
 * Run `attempt` until it is accepted or `maxAttempts` is used up. Never throws
 * except for FatalForgeError; any other error counts as a rejected attempt.
 */
export async function runWithRetries<T>(
  attempt: (attemptNumber: number) => Promise<AttemptOutcome<T>>,
  options: { maxAttempts?: number; onRejection?: (e: RejectionEvent) => void; sanitize?: (s: string) => string } = {},
): Promise<RetryResult<T>> {
  const max = options.maxAttempts ?? MAX_ATTEMPTS;
  const sanitize = options.sanitize ?? ((s: string) => s);
  let state = initialRetryState();
  while (state.outcome === "pending") {
    const n = state.attempts + 1;
    let outcome: AttemptOutcome<T>;
    try {
      outcome = await attempt(n);
    } catch (err) {
      if (err instanceof FatalForgeError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      outcome = { ok: false, reason: sanitize(`error: ${msg}`).slice(0, 300) };
    }
    state = nextRetryState(state, outcome.ok ? "accepted" : "rejected", max);
    if (outcome.ok) return { status: "accepted", value: outcome.value, attempts: state.attempts };
    options.onRejection?.({
      attempt: n,
      reason: outcome.reason,
      outcome: state.outcome === "fell-back" ? "fell-back" : "retried",
    });
  }
  return { status: "fell-back", attempts: state.attempts };
}
