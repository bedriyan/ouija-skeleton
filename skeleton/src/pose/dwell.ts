/**
 * Dwell selection (pure, clock-injected).
 *
 * Accumulation advances only while the head is inside a target's
 * activation zone AND play is not paused. Leaving the zone resets the
 * accumulator. A selection fires exactly once per continuous in-zone
 * episode, when the accumulated un-paused in-zone time reaches
 * dwellMs (never early — Property 4); afterwards the state disarms
 * until a zone exit and re-entry is observed. All time comes from
 * the injected monotonic clock.
 */

export interface DwellState {
  readonly dwellMs: number;
  /** Accumulated un-paused in-zone milliseconds for the current episode. */
  accumulatedMs: number;
  /** Armed = may fire; disarmed after firing until exit+re-entry. */
  armed: boolean;
  /** Whether the previous tick was in-zone and un-paused. */
  advancing: boolean;
  /** Timestamp of the last advancing tick (for interval sums). */
  lastAdvancedAt: number | null;
}

export interface DwellOutcome {
  /** fill in [0, 1]; 1 once the episode has fired. */
  readonly fill: number;
  readonly selected: boolean;
}

export function createDwell(dwellMs: number): DwellState {
  return { dwellMs, accumulatedMs: 0, armed: true, advancing: false, lastAdvancedAt: null };
}

export function tickDwell(st: DwellState, now: number, inZone: boolean, paused: boolean): DwellOutcome {
  if (!inZone || paused) {
    // Zone exit (or a paused tick outside the zone) resets and re-arms.
    // While paused but still in zone, the accumulator is frozen, not
    // reset — the pause simply must not consume dwell time.
    if (!inZone) {
      st.accumulatedMs = 0;
      st.armed = true;
    }
    st.advancing = false;
    st.lastAdvancedAt = null;
    return { fill: clamp01(st.accumulatedMs / st.dwellMs), selected: false };
  }

  // In zone and un-paused.
  const dt = st.lastAdvancedAt === null ? 0 : Math.max(0, now - st.lastAdvancedAt);
  if (st.armed) {
    st.accumulatedMs += dt;
  }
  st.advancing = true;
  st.lastAdvancedAt = now;

  if (st.armed && st.accumulatedMs >= st.dwellMs) {
    st.armed = false;
    st.accumulatedMs = Math.min(st.accumulatedMs, st.dwellMs);
    return { fill: 1, selected: true };
  }
  return { fill: clamp01(st.accumulatedMs / st.dwellMs), selected: false };
}

/**
 * Hold the episode without consuming time: the accumulator is kept, but the
 * gap is never credited (used while a few pose frames are missing).
 */
export function holdDwell(st: DwellState): void {
  st.advancing = false;
  st.lastAdvancedAt = null;
}

/** Force-clear (e.g. new target set). */
export function resetDwell(st: DwellState): void {
  st.accumulatedMs = 0;
  st.armed = true;
  st.advancing = false;
  st.lastAdvancedAt = null;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
