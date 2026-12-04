/**
 * Jerk / angular-velocity detector (pure).
 *
 * Runs on consecutive smoothed samples. Per axis: velocity =
 * Δangle/Δt (deg/s) and, once a previous velocity exists, jerk =
 * Δvelocity/Δt (deg/s²). Any axis over either threshold → pause.
 *
 * A step change (large Δangle between consecutive samples) always
 * surfaces as a velocity breach, so the detector never misses one
 * (Property 5, by construction: Δangle > velocityDegPerSec × Δt
 * implies |Δangle|/Δt > threshold).
 *
 * Resume: only when every axis is within neutralDeg of neutral and
 * velocity has stayed under threshold for a continuous resumeMs.
 */

import type { HeadAngles } from "../angles.js";
import type { SmoothedSample } from "./types.js";
import { AXES, type Axis } from "./types.js";

export interface JerkConfig {
  readonly velocityDegPerSec: number;
  readonly jerkDegPerSec2: number;
  readonly neutralDeg: number;
  readonly resumeMs: number;
}

export interface JerkState {
  readonly cfg: JerkConfig;
  prev: { t: number; angles: HeadAngles } | null;
  velocity: { yaw: number; pitch: number; roll: number } | null;
  /** Continuous milliseconds of under-threshold, near-neutral motion. */
  slowForMs: number;
}

export interface JerkOutcome {
  readonly pause: boolean;
  readonly resumeEligible: boolean;
}

export function createJerk(cfg: JerkConfig): JerkState {
  return { cfg, prev: null, velocity: null, slowForMs: 0 };
}

/**
 * Forget the previous sample and the calm streak. Call after a gap in the
 * data: the time inside the gap was not observed, so it cannot count as
 * smooth, near-neutral motion.
 */
export function resetJerk(st: JerkState): void {
  st.prev = null;
  st.velocity = null;
  st.slowForMs = 0;
}

function absMax(a: { yaw: number; pitch: number; roll: number }): number {
  return Math.max(Math.abs(a.yaw), Math.abs(a.pitch), Math.abs(a.roll));
}

function nearNeutral(a: HeadAngles, deg: number): boolean {
  return Math.abs(a.yaw) <= deg && Math.abs(a.pitch) <= deg && Math.abs(a.roll) <= deg;
}

export function feedJerk(st: JerkState, s: SmoothedSample): JerkOutcome {
  const prev = st.prev;
  if (prev === null) {
    st.prev = { t: s.t, angles: s.angles };
    // Establish the slow streak from the first sample's pose only.
    st.slowForMs = nearNeutral(s.angles, st.cfg.neutralDeg) ? 0 : 0;
    return { pause: false, resumeEligible: false };
  }

  const dtSec = (s.t - prev.t) / 1000;
  if (dtSec <= 0) {
    return { pause: false, resumeEligible: false };
  }

  const vel: { yaw: number; pitch: number; roll: number } = {
    yaw: (s.angles.yaw - prev.angles.yaw) / dtSec,
    pitch: (s.angles.pitch - prev.angles.pitch) / dtSec,
    roll: (s.angles.roll - prev.angles.roll) / dtSec,
  };

  let pause = absMax(vel) > st.cfg.velocityDegPerSec;

  // Jerk (acceleration) check, only once a prior velocity exists.
  if (!pause && st.velocity !== null) {
    const j = {
      yaw: Math.abs((vel.yaw - st.velocity.yaw) / dtSec),
      pitch: Math.abs((vel.pitch - st.velocity.pitch) / dtSec),
      roll: Math.abs((vel.roll - st.velocity.roll) / dtSec),
    };
    if (Math.max(j.yaw, j.pitch, j.roll) > st.cfg.jerkDegPerSec2) {
      pause = true;
    }
  }

  const slow = absMax(vel) <= st.cfg.velocityDegPerSec;
  const neutral = nearNeutral(s.angles, st.cfg.neutralDeg);
  st.slowForMs = slow && neutral ? st.slowForMs + (s.t - prev.t) : 0;

  st.prev = { t: s.t, angles: s.angles };
  st.velocity = vel;

  return {
    pause,
    resumeEligible: !pause && neutral && st.slowForMs >= st.cfg.resumeMs,
  };
}

/** Axis helper re-exported for tests. */
export function dominantAxis(v: { yaw: number; pitch: number; roll: number }): Axis {
  let best: Axis = "yaw";
  let bestV = Math.abs(v.yaw);
  for (const a of AXES) {
    const val = Math.abs(v[a]);
    if (val > bestV) {
      best = a;
      bestV = val;
    }
  }
  return best;
}
