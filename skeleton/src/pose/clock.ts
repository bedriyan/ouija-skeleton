/**
 * Monotonic clock port. Core code never calls Date.now() or
 * performance.now() directly; everything time-based (dwell, staleness,
 * resume windows) reads an injected clock so tests are deterministic.
 */

export interface MonotonicClock {
  /** Monotonic milliseconds. */
  now(): number;
}

export const systemClock: MonotonicClock = {
  now: () => performance.now(),
};

/** Deterministic fake clock for tests and scripted sessions. */
export class FakeClock implements MonotonicClock {
  private t = 0;
  now(): number {
    return this.t;
  }
  set(t: number): void {
    this.t = Math.max(this.t, t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
