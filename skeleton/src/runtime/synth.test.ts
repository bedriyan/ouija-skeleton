import { describe, expect, it } from "vitest";
import { PEAK_LIMIT, encodeWav, synthCorrect, synthEdgeWarning, synthPlaceholderLine, synthWhisper, synthWrong } from "./synth.js";

const all = { whisper: synthWhisper(), correct: synthCorrect(), wrong: synthWrong(), edge: synthEdgeWarning(), line: synthPlaceholderLine() };

describe("synth", () => {
  for (const [name, buf] of Object.entries(all)) {
    it(`${name} is quiet, starts and ends near silence, and is not empty`, () => {
      expect(buf.length).toBeGreaterThan(1000);
      const peak = Math.max(...Array.from(buf, Math.abs));
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(PEAK_LIMIT + 1e-6);
      expect(Math.abs(buf[0] ?? 1)).toBeLessThan(0.01);
      expect(Math.abs(buf[buf.length - 1] ?? 1)).toBeLessThan(0.01);
    });
  }

  it("encodes a valid 16-bit mono WAV", () => {
    const wav = encodeWav(new Float32Array([0, 0.5, -0.5]), 22050);
    const text = (o: number, n: number): string => String.fromCharCode(...wav.slice(o, o + n));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 4)).toBe("WAVE");
    expect(wav.length).toBe(44 + 6);
    expect(new DataView(wav.buffer).getUint32(24, true)).toBe(22050);
  });
});
