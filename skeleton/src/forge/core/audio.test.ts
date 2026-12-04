import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analyzePcm, decodeAudioPayload, passesTranscriptCheck, pcmToWav, textSimilarity, wavToPcm } from "./audio.js";

const RATE = 24000;
const tone = (n: number, amp: number, fadeSamples = 0) =>
  Int16Array.from({ length: n }, (_, i) => {
    const env = fadeSamples > 0 ? Math.min(1, (n - i) / fadeSamples) : 1;
    return Math.round(Math.sin(i / 5) * amp * env);
  });

describe("textSimilarity / passesTranscriptCheck", () => {
  it("is 1 for text that differs only by case, punctuation, spacing", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (s) => {
        expect(textSimilarity(s, s)).toBe(1);
        expect(passesTranscriptCheck(s, s.toUpperCase() + "  ")).toBe(true);
      }),
    );
  });
  it("is always within 0..1 and symmetric", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        const s = textSimilarity(a, b);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(s).toBeCloseTo(textSimilarity(b, a), 10);
      }),
    );
  });
  it("rejects clearly different text and truncated text", () => {
    expect(passesTranscriptCheck("Who built the Blue Mosque in Istanbul?", "Hello there friend")).toBe(false);
    expect(passesTranscriptCheck("Who built the Blue Mosque in Istanbul?", "Who built the Blue")).toBe(false);
    expect(passesTranscriptCheck("Who built the Blue Mosque in Istanbul?", "who built the blue mosque in istanbul")).toBe(true);
  });
});

describe("analyzePcm", () => {
  it("silent iff every sample is below the noise floor", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -400, max: 400 }), { maxLength: 2000 }), (xs) => {
        const pcm = Int16Array.from(xs);
        const peak = Math.max(0, ...xs.map((x) => Math.abs(x))) / 32768;
        expect(analyzePcm(pcm, RATE).isSilent).toBe(peak < 0.01);
      }),
    );
  });
  it("flags a tone that runs to the very end, not one that fades out", () => {
    expect(analyzePcm(tone(RATE, 12000), RATE).isCutOffAtTail).toBe(true);
    expect(analyzePcm(tone(RATE, 12000, RATE * 0.15), RATE).isCutOffAtTail).toBe(false);
  });
  it("never calls a silent clip cut off", () => {
    expect(analyzePcm(new Int16Array(RATE), RATE)).toMatchObject({ isSilent: true, isCutOffAtTail: false });
    expect(analyzePcm(new Int16Array(0), RATE).isSilent).toBe(true);
  });
});

describe("WAV round trip", () => {
  it("pcmToWav then wavToPcm returns the same samples and rate", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -32768, max: 32767 }), { maxLength: 500 }), fc.integer({ min: 8000, max: 48000 }), (xs, rate) => {
        const pcm = Int16Array.from(xs);
        const back = wavToPcm(pcmToWav(pcm, rate));
        expect(back?.sampleRateHz).toBe(rate);
        expect(Array.from(back?.pcm ?? [])).toEqual(xs);
      }),
    );
  });
  it("decodeAudioPayload handles WAV, raw L16, and rejects other types", () => {
    const pcm = tone(100, 5000);
    expect(decodeAudioPayload("audio/wav", pcmToWav(pcm, RATE))).toMatchObject({ sampleRateHz: RATE });
    const raw = new Uint8Array(pcm.buffer);
    expect(decodeAudioPayload("audio/L16;codec=pcm;rate=24000", raw)).toMatchObject({ sampleRateHz: 24000 });
    expect(decodeAudioPayload("audio/mpeg", raw)).toHaveProperty("error");
    expect(decodeAudioPayload("audio/wav", new Uint8Array(10))).toHaveProperty("error");
  });
});
