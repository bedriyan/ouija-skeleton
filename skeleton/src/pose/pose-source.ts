/**
 * PoseSource port: the only boundary between the pure core and the
 * browser. Implementations deliver derived angles and a face-spread
 * ratio; frames and images never cross this interface (privacy rule).
 *
 * FakePoseSource replays scripted samples so the core can be tested
 * headlessly.
 */

import type { HeadAngles } from "../angles.js";
import type { PoseSample } from "./types.js";

export interface PoseSource {
  start(): Promise<void>;
  stop(): void;
  /** Most recent sample, or null before the first one arrives. */
  latest(): PoseSample | null;
  /** Subscribes to per-frame samples; returns an unsubscribe function. */
  onSample(cb: (s: PoseSample) => void): () => void;
}

/**
 * Estimate player distance (meters) from the normalized interocular
 * spread (interocular distance / frame width). Implausible spreads —
 * anything outside [0.02, 0.35] — yield the nominal distance rather
 * than a guess (Requirement 5.3).
 */
export function distanceFromSpread(spread: number | null, nominalDistanceM: number): number {
  const MIN = 0.02;
  const MAX = 0.35;
  if (spread === null || !Number.isFinite(spread) || spread < MIN || spread > MAX) {
    return nominalDistanceM;
  }
  // Pinhole approximation: apparent size halves when distance doubles.
  // Calibrated so a spread of 0.10 corresponds to the nominal 0.6 m.
  const K = 0.06;
  return K / spread;
}

/** Scripted pose source for tests and dry-runs. */
export class FakePoseSource implements PoseSource {
  private samples: PoseSample[] = [];
  private listeners = new Set<(s: PoseSample) => void>();
  private stopped = false;

  constructor(
    private readonly opts: {
      /** When set, start() rejects with this error (camera-denied path). */
      startError?: Error;
    } = {},
  ) {}

  async start(): Promise<void> {
    if (this.opts.startError) {
      throw this.opts.startError;
    }
  }

  stop(): void {
    this.stopped = true;
  }

  latest(): PoseSample | null {
    return this.samples[this.samples.length - 1] ?? null;
  }

  onSample(cb: (s: PoseSample) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Push a sample into the stream (test driver). */
  push(t: number, angles: HeadAngles, faceSpread: number | null = 0.1, reliable = true): void {
    if (this.stopped) return;
    const s: PoseSample = { t, angles, faceSpread, reliable };
    this.samples.push(s);
    for (const l of [...this.listeners]) l(s);
  }
}
