/**
 * Tiny sound synthesizer. Used for two things: the built-in fallback sounds
 * when a game supplies no file for a slot, and the demo game's placeholder
 * audio (`scripts/make-demo-audio.mjs`). Pure: no DOM, no imports.
 *
 * Every sound fades in and out (no clicks, no sudden onsets) and stays
 * quiet: peak amplitude at most `PEAK_LIMIT`.
 */

export const PEAK_LIMIT = 0.4;
export const SYNTH_RATE = 22050;

/** Deterministic noise so generated files are reproducible. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

function fadeEdges(buf: Float32Array, rate: number, ms: number): void {
  const n = Math.min(Math.floor((rate * ms) / 1000), Math.floor(buf.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    buf[i] = (buf[i] ?? 0) * g;
    const j = buf.length - 1 - i;
    buf[j] = (buf[j] ?? 0) * g;
  }
}

function normalize(buf: Float32Array, peak: number): Float32Array {
  let m = 0;
  for (const v of buf) m = Math.max(m, Math.abs(v));
  if (m > 0) {
    const k = Math.min(peak, PEAK_LIMIT) / m;
    for (let i = 0; i < buf.length; i++) buf[i] = (buf[i] ?? 0) * k;
  }
  return buf;
}

/** A soft bell note: sine plus a quiet octave, slow attack, exponential decay. */
function note(out: Float32Array, rate: number, startSec: number, freq: number, lenSec: number, gain: number): void {
  const start = Math.floor(startSec * rate);
  const n = Math.floor(lenSec * rate);
  for (let i = 0; i < n && start + i < out.length; i++) {
    const t = i / rate;
    const attack = Math.min(1, t / 0.03);
    const env = attack * Math.exp(-3.2 * (t / lenSec));
    const v = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(2 * Math.PI * freq * 2 * t);
    out[start + i] = (out[start + i] ?? 0) + gain * env * v;
  }
}

/** Breathy whisper that loops: band-limited noise under a slow swell. */
export function synthWhisper(rate = SYNTH_RATE, seconds = 3): Float32Array {
  const n = Math.floor(rate * seconds);
  const out = new Float32Array(n);
  const rnd = lcg(7);
  let lp = 0;
  let hp = 0;
  for (let i = 0; i < n; i++) {
    const x = rnd();
    lp += 0.35 * (x - lp);
    hp += 0.06 * (lp - hp);
    const band = lp - hp;
    const t = i / n;
    const swell = Math.pow(Math.sin(Math.PI * t), 2) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 3 * t));
    out[i] = band * swell;
  }
  return normalize(out, 0.3);
}

/** Two rising soft notes. */
export function synthCorrect(rate = SYNTH_RATE): Float32Array {
  const out = new Float32Array(Math.floor(rate * 1.2));
  note(out, rate, 0, 659.25, 0.9, 1);
  note(out, rate, 0.18, 987.77, 0.95, 0.8);
  fadeEdges(out, rate, 25);
  return normalize(out, 0.3);
}

/** Two low, gentle falling notes: a soft "oh", not a buzzer. */
export function synthWrong(rate = SYNTH_RATE): Float32Array {
  const out = new Float32Array(Math.floor(rate * 1.1));
  note(out, rate, 0, 392, 0.8, 1);
  note(out, rate, 0.22, 329.63, 0.85, 0.9);
  fadeEdges(out, rate, 25);
  return normalize(out, 0.25);
}

/** A low warm hum that swells and fades. */
export function synthEdgeWarning(rate = SYNTH_RATE): Float32Array {
  const n = Math.floor(rate * 1.4);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const env = Math.pow(Math.sin(Math.PI * (i / n)), 2);
    out[i] = env * (Math.sin(2 * Math.PI * 196 * t) + 0.4 * Math.sin(2 * Math.PI * 294 * t));
  }
  fadeEdges(out, rate, 30);
  return normalize(out, 0.22);
}

/** Placeholder for a spoken line: three slow notes ("ooo-oo-ooh"). */
export function synthPlaceholderLine(rate = SYNTH_RATE): Float32Array {
  const out = new Float32Array(Math.floor(rate * 2));
  note(out, rate, 0, 440, 0.7, 1);
  note(out, rate, 0.5, 554.37, 0.7, 0.9);
  note(out, rate, 1, 659.25, 0.9, 0.8);
  fadeEdges(out, rate, 25);
  return normalize(out, 0.28);
}

/** 16-bit mono PCM WAV bytes. */
export function encodeWav(samples: Float32Array, rate = SYNTH_RATE): Uint8Array {
  const dataLen = samples.length * 2;
  const bytes = new Uint8Array(44 + dataLen);
  const view = new DataView(bytes.buffer);
  const w = (o: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  w(8, "WAVE");
  w(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  w(36, "data");
  view.setUint32(40, dataLen, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return bytes;
}
