import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { pcmToWav, wavToPcm } from "./audio.js";
import { checkImageBytes, MIN_IMAGE_SIDE } from "./image-check.js";
import { extractJson } from "./json-extract.js";
import { buildClaimPrompt, buildVerifyPrompt, judgeClaim, judgeVerification, parseVerifyAnswer } from "./verify.js";

describe("extractJson", () => {
  it("finds the JSON value inside prose, code fences and thinking blocks", () => {
    const prose = fc.stringMatching(/^[A-Za-z ,.!?\n]{0,40}$/);
    fc.assert(
      fc.property(fc.jsonValue().filter((v) => typeof v === "object" && v !== null), prose, prose, fc.boolean(), (value, before, after, fence) => {
        const json = JSON.stringify(value);
        const body = fence ? "```json\n" + json + "\n```" : json;
        const text = `<think>hmm {not json} </think>${before}${body}${after}`;
        expect(extractJson(text)).toEqual(JSON.parse(json));
      }),
    );
  });
  it("skips braces that are not JSON, and throws when there is none", () => {
    expect(extractJson('Sure {here you go}: {"a":[1,{"b":"}"}]}')).toEqual({ a: [1, { b: "}" }] });
    expect(() => extractJson("no json here")).toThrow();
    expect(() => extractJson('{"unclosed": ')).toThrow();
    expect(() => extractJson("<think>{\"a\":1}")).toThrow();
  });
});

describe("second-pass verification", () => {
  it("lists every option letter and does not reveal a key", () => {
    const p = buildVerifyPrompt("Capital of France?", ["Paris", "Rome"]);
    expect(p).toContain("A) Paris");
    expect(p).toContain("B) Rome");
    expect(p.toLowerCase()).not.toContain("key");
  });
  it("parses letters and indices, and rejects junk", () => {
    expect(parseVerifyAnswer({ correct: ["B"] }, 4)).toEqual([1]);
    expect(parseVerifyAnswer({ correct: ["b", "a"] }, 4)).toEqual([0, 1]);
    expect(parseVerifyAnswer({ correct: [] }, 2)).toEqual([]);
    for (const bad of [null, "x", {}, { correct: "A" }, { correct: ["Z"] }, { correct: ["C"] }, { correct: [""] }, { correct: [5] }]) {
      expect(parseVerifyAnswer(bad, 2)).toBeNull();
    }
  });
  it("passes exactly when the verifier found only the key", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 0, max: 3 }), { maxLength: 4 }), fc.integer({ min: 0, max: 3 }), (picked, key) => {
        const v = judgeVerification(picked, key);
        expect(v.ok).toBe(picked.length === 1 && picked[0] === key);
        if (!v.ok) expect(v.reason.length).toBeGreaterThan(0);
      }),
    );
    expect(judgeVerification(null, 0).ok).toBe(false);
  });
});

describe("fact-check claim", () => {
  it("states the keyed answer, and for true/false states the verdict", () => {
    expect(buildClaimPrompt("Which river flows through Paris?", "Seine", false)).toContain("Answer: Seine");
    expect(buildClaimPrompt("A spider has eight legs.", "True", true)).toContain('is true.');
  });
  it("passes only on an explicit true, and explains a failure", () => {
    expect(judgeClaim({ completelyCorrect: true }).ok).toBe(true);
    expect(judgeClaim({ completelyCorrect: false, problem: "bad" })).toEqual({ ok: false, reason: "fact check says the answer is not completely correct: bad" });
    for (const junk of [null, "yes", {}, { completelyCorrect: "true" }, []]) expect(judgeClaim(junk).ok).toBe(false);
  });
});

function fakePng(w: number, h: number, size: number): Uint8Array {
  const b = new Uint8Array(size);
  [137, 80, 78, 71, 13, 10, 26, 10].forEach((v, i) => (b[i] = v));
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return b;
}

describe("checkImageBytes", () => {
  it("accepts a detailed PNG and rejects non-PNG, tiny and flat images", () => {
    expect(checkImageBytes(fakePng(1024, 1024, 400_000)).passed).toBe(true);
    expect(checkImageBytes(new Uint8Array([1, 2, 3])).passed).toBe(false);
    expect(checkImageBytes(fakePng(MIN_IMAGE_SIDE - 1, 1024, 400_000)).reason).toContain("too small");
    expect(checkImageBytes(fakePng(1024, 1024, 3_000)).reason).toContain("blank");
  });
  it("never throws on arbitrary bytes", () => {
    fc.assert(fc.property(fc.uint8Array({ maxLength: 64 }), (b) => typeof checkImageBytes(b).passed === "boolean"));
  });
});

describe("wavToPcm accepts what TTS tools write", () => {
  function wav(format: number, bits: number, channels: number, rate: number, data: Uint8Array): Uint8Array {
    const out = new Uint8Array(44 + data.length);
    const dv = new DataView(out.buffer);
    const tag = (o: number, s: string) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    tag(0, "RIFF"); dv.setUint32(4, 36 + data.length, true); tag(8, "WAVE"); tag(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, format, true); dv.setUint16(22, channels, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, (rate * channels * bits) / 8, true);
    dv.setUint16(32, (channels * bits) / 8, true); dv.setUint16(34, bits, true);
    tag(36, "data"); dv.setUint32(40, data.length, true); out.set(data, 44);
    return out;
  }
  it("averages stereo 16-bit to mono", () => {
    const d = new Int16Array([1000, 3000, -2000, -4000]);
    const r = wavToPcm(wav(1, 16, 2, 44100, new Uint8Array(d.buffer)));
    expect(r?.sampleRateHz).toBe(44100);
    expect(Array.from(r?.pcm ?? [])).toEqual([2000, -3000]);
  });
  it("reads 32-bit float", () => {
    const d = new Float32Array([0.5, -0.5]);
    const r = wavToPcm(wav(3, 32, 1, 24000, new Uint8Array(d.buffer)));
    expect(r?.pcm[0]).toBe(16384);
    expect(Math.abs((r?.pcm[1] ?? 0) + 16384)).toBeLessThanOrEqual(1);
  });
  it("rejects other formats, and still round-trips our own WAVs", () => {
    expect(wavToPcm(wav(1, 24, 1, 24000, new Uint8Array(6)))).toBeNull();
    const pcm = Int16Array.from([5, -5, 100]);
    expect(Array.from(wavToPcm(pcmToWav(pcm, 24000))?.pcm ?? [])).toEqual([5, -5, 100]);
  });
});
