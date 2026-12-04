import { TRANSCRIPT_SIMILARITY_THRESHOLD } from "./defaults.js";

/** Peak amplitude (0..1) under which a clip counts as silent. */
export const SILENCE_PEAK = 0.01;
/** Analysis window at the end of the clip, in milliseconds. */
export const TAIL_WINDOW_MS = 30;
/** A clip whose last window is at least this fraction of the clip's RMS ends abruptly. */
export const CUTOFF_RATIO = 0.35;
export const MIN_DURATION_SECONDS = 0.4;

export function normalizeForCompare(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min((prev[j] as number) + 1, (cur[j - 1] as number) + 1, (prev[j - 1] as number) + cost);
    }
    prev = cur;
  }
  return prev[b.length] as number;
}

/** 1 for identical (after normalization), falling toward 0 as edit distance grows. */
export function textSimilarity(expected: string, transcribed: string): number {
  const a = normalizeForCompare(expected);
  const b = normalizeForCompare(transcribed);
  if (a.length === 0 && b.length === 0) return 1;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

export function passesTranscriptCheck(
  expected: string,
  transcribed: string,
  threshold: number = TRANSCRIPT_SIMILARITY_THRESHOLD,
): boolean {
  return textSimilarity(expected, transcribed) >= threshold;
}

export interface PcmAnalysis {
  durationSeconds: number;
  rms: number;
  peak: number;
  isSilent: boolean;
  isCutOffAtTail: boolean;
}

function rmsOf(pcm: Int16Array, from: number, to: number): number {
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) {
    const v = (pcm[i] as number) / 32768;
    sum += v * v;
  }
  return Math.sqrt(sum / (to - from));
}

/**
 * Silence: every sample under SILENCE_PEAK. Cut-off: the clip is still loud in
 * its final window instead of fading out, which is what a truncated word looks like.
 */
export function analyzePcm(pcm: Int16Array, sampleRateHz: number): PcmAnalysis {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i] as number) / 32768);
  const rms = rmsOf(pcm, 0, pcm.length);
  const isSilent = pcm.length === 0 || peak < SILENCE_PEAK;
  const win = Math.max(1, Math.round((sampleRateHz * TAIL_WINDOW_MS) / 1000));
  const tail = rmsOf(pcm, Math.max(0, pcm.length - win), pcm.length);
  const isCutOffAtTail = !isSilent && tail >= CUTOFF_RATIO * rms;
  return { durationSeconds: pcm.length / sampleRateHz, rms, peak, isSilent, isCutOffAtTail };
}

/** Wrap mono 16-bit PCM in a 44-byte RIFF/WAVE header. */
export function pcmToWav(pcm: Int16Array, sampleRateHz: number): Uint8Array {
  const dataBytes = pcm.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const dv = new DataView(out.buffer);
  const tag = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
  tag(0, "RIFF");
  dv.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRateHz, true);
  dv.setUint32(28, sampleRateHz * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  tag(36, "data");
  dv.setUint32(40, dataBytes, true);
  for (let i = 0; i < pcm.length; i++) dv.setInt16(44 + i * 2, pcm[i] as number, true);
  return out;
}

function bytesToPcm(bytes: Uint8Array, offset: number, length: number): Int16Array {
  const n = Math.floor(length / 2);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pcm = new Int16Array(n);
  for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(offset + i * 2, true);
  return pcm;
}

/**
 * Read a WAV file as mono 16-bit PCM. Accepts 16-bit integer or 32-bit float
 * samples with any channel count (channels are averaged). Returns null otherwise.
 */
export function wavToPcm(bytes: Uint8Array): { pcm: Int16Array; sampleRateHz: number } | null {
  if (bytes.length < 44) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
  let pos = 12;
  let fmt: { format: number; channels: number; rate: number; bits: number } | null = null;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos);
    const size = dv.getUint32(pos + 4, true);
    if (id === "fmt " && pos + 24 <= bytes.length) {
      let format = dv.getUint16(pos + 8, true);
      if (format === 0xfffe && size >= 26) format = dv.getUint16(pos + 32, true); // WAVE_FORMAT_EXTENSIBLE sub-format
      fmt = { format, channels: dv.getUint16(pos + 10, true), rate: dv.getUint32(pos + 12, true), bits: dv.getUint16(pos + 22, true) };
    } else if (id === "data") {
      if (!fmt || fmt.rate === 0 || fmt.channels < 1) return null;
      const isInt16 = fmt.format === 1 && fmt.bits === 16;
      const isFloat32 = fmt.format === 3 && fmt.bits === 32;
      if (!isInt16 && !isFloat32) return null;
      const bytesPer = fmt.bits / 8;
      const avail = Math.min(size, bytes.length - (pos + 8));
      const frames = Math.floor(avail / (bytesPer * fmt.channels));
      const pcm = new Int16Array(frames);
      for (let f = 0; f < frames; f++) {
        let sum = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const o = pos + 8 + (f * fmt.channels + c) * bytesPer;
          sum += isInt16 ? dv.getInt16(o, true) : Math.max(-1, Math.min(1, dv.getFloat32(o, true))) * 32767;
        }
        pcm[f] = Math.round(sum / fmt.channels);
      }
      return { pcm, sampleRateHz: fmt.rate };
    }
    pos += 8 + size + (size % 2);
  }
  return null;
}

/** Normalize whatever the speech model returned (WAV, or raw L16) to PCM. */
export function decodeAudioPayload(
  mimeType: string,
  bytes: Uint8Array,
): { pcm: Int16Array; sampleRateHz: number } | { error: string } {
  const mime = mimeType.toLowerCase();
  if (mime.includes("wav") || mime.includes("wave")) {
    return wavToPcm(bytes) ?? { error: "unsupported or malformed WAV payload" };
  }
  if (mime.includes("l16") || mime.includes("pcm")) {
    const m = /rate=(\d+)/.exec(mime);
    return { pcm: bytesToPcm(bytes, 0, bytes.length), sampleRateHz: m ? Number(m[1]) : 24000 };
  }
  return { error: `unsupported audio type ${mimeType}` };
}
