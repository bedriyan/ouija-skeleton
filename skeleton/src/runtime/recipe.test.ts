import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { recipeArb } from "./recipe-generators.js";
import {
  collectAssetRefs,
  isSafeRelativePath,
  parseRecipe,
  serializeRecipe,
  validateRecipe,
  type Recipe,
} from "./recipe.js";

const minimal = (): Recipe => ({
  schemaVersion: 1,
  title: "T",
  theme: { variant: "classic" },
  dwellSeconds: 1.5,
  movements: [{ id: "turn", axis: "yaw", angleDeg: 25, reps: 5 }],
  questions: [
    {
      id: "q1",
      prompt: { text: "Pick one" },
      options: [
        { id: "a", text: "A", movement: "turn", direction: "negative" },
        { id: "b", text: "B", movement: "turn", direction: "positive" },
      ],
      answer: "a",
    },
  ],
});

const withQuestion = (patch: (q: Record<string, unknown>) => void): unknown => {
  const r = JSON.parse(JSON.stringify(minimal())) as { questions: Array<Record<string, unknown>> };
  patch(r.questions[0] as Record<string, unknown>);
  return r;
};

const errorsOf = (v: unknown): string[] => {
  const r = validateRecipe(v);
  return r.ok ? [] : r.errors.map((e) => `${e.path}: ${e.message}`);
};

describe("recipe schema", () => {
  it("accepts a minimal recipe", () => {
    expect(validateRecipe(minimal()).ok).toBe(true);
  });

  it("rejects non-objects and bad JSON with one plain issue", () => {
    expect(validateRecipe(null).ok).toBe(false);
    const r = parseRecipe("{nope");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]?.message).toMatch(/not valid JSON/);
  });

  it("reports every problem with a path", () => {
    const errors = errorsOf({ schemaVersion: 2, title: "", theme: { variant: "x" }, dwellSeconds: 0, movements: [], questions: [] });
    for (const p of ["schemaVersion", "title", "theme.variant", "dwellSeconds", "movements", "questions"]) {
      expect(errors.some((e) => e.startsWith(p))).toBe(true);
    }
  });

  it("rejects unknown fields", () => {
    expect(errorsOf({ ...minimal(), extra: 1 })).toContain("extra: unknown field");
  });

  it("requires 2 to 4 options", () => {
    expect(errorsOf(withQuestion((q) => (q["options"] = (q["options"] as unknown[]).slice(0, 1)))).join()).toMatch(/2 to 4/);
  });

  it("rejects an answer that is not an option", () => {
    expect(errorsOf(withQuestion((q) => (q["answer"] = "zzz"))).join()).toMatch(/answer: must be the id/);
  });

  it("rejects two options in the same direction on the same axis", () => {
    const bad = withQuestion((q) => {
      (q["options"] as Array<Record<string, unknown>>)[1]!["direction"] = "negative";
    });
    expect(errorsOf(bad).join()).toMatch(/already sits at/);
  });

  it("rejects duplicate option text, ignoring case", () => {
    const bad = withQuestion((q) => {
      (q["options"] as Array<Record<string, unknown>>)[1]!["text"] = "a";
    });
    expect(errorsOf(bad).join()).toMatch(/duplicate option text/);
  });

  it("rejects an option bound to an unknown movement", () => {
    const bad = withQuestion((q) => {
      (q["options"] as Array<Record<string, unknown>>)[0]!["movement"] = "ghost";
    });
    expect(errorsOf(bad).join()).toMatch(/no movement with id 'ghost'/);
  });

  it("limits movement angles to 12..60 degrees", () => {
    for (const angleDeg of [11.9, 61, Number.NaN]) {
      const r = { ...minimal(), movements: [{ id: "turn", axis: "yaw", angleDeg, reps: 5 }] };
      expect(errorsOf(r).join()).toMatch(/angleDeg/);
    }
  });

  it("rejects wrong file kinds", () => {
    const r = { ...minimal(), images: { board: "a.mp3" }, sounds: { whisper: "a.png" } };
    const e = errorsOf(r).join();
    expect(e).toMatch(/images.board/);
    expect(e).toMatch(/sounds.whisper/);
  });

  it("accepts recorded system lines and rejects unknown ones or bad paths", () => {
    const ok = validateRecipe({ ...minimal(), voice: { slowDown: { text: "Slowly.", audio: "audio/slow.wav" } } });
    expect(ok.ok && collectAssetRefs(ok.recipe)).toEqual(["audio/slow.wav"]);
    expect(errorsOf({ ...minimal(), voice: { shout: { text: "x" } } })).toContain("voice.shout: unknown field");
    expect(errorsOf({ ...minimal(), voice: { slowDown: { text: "x", audio: "../x.wav" } } }).join()).toMatch(/voice.slowDown.audio/);
  });

  it("collects every referenced asset once", () => {
    const r = validateRecipe({
      ...minimal(),
      images: { board: "i/b.png" },
      sounds: { whisper: "a/w.wav" },
      intro: { text: "hi", audio: "a/w.wav" },
    });
    expect(r.ok && collectAssetRefs(r.recipe).sort()).toEqual(["a/w.wav", "i/b.png"]);
  });
});

describe("recipe paths", () => {
  it.each(["../x.png", "/etc/x.png", "a\\b.png", "http://x/y.png", "a/../b.png", "a//b.png", "./a.png", "a.png?x=1", "a.png#f", "", "a/"])(
    "rejects %j",
    (p) => {
      expect(isSafeRelativePath(p)).toBe(false);
      expect(errorsOf({ ...minimal(), images: { board: p } }).join()).toMatch(/images.board/);
    },
  );

  it("property: any path with an unsafe segment or prefix is rejected", () => {
    const unsafe = fc.oneof(
      fc.constantFrom("..", "/abs", "C:x", "a\\b", "a/../b", "//host"),
      fc.string().map((s) => `${s}/../x`),
      fc.string().map((s) => `/${s}`),
      fc.string().map((s) => `https://${s}`),
    );
    fc.assert(
      fc.property(unsafe, (p) => {
        expect(isSafeRelativePath(`${p}/x.png`)).toBe(false);
        expect(validateRecipe({ ...minimal(), images: { board: `${p}/x.png` } }).ok).toBe(false);
      }),
    );
  });
});

describe("recipe round trip", () => {
  it("property: every generated recipe is valid and survives serialize then parse", () => {
    fc.assert(
      fc.property(recipeArb, (recipe) => {
        const checked = validateRecipe(recipe);
        expect(checked.ok).toBe(true);
        if (!checked.ok) return;
        const text = serializeRecipe(recipe);
        const parsed = parseRecipe(text);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.recipe).toEqual(recipe);
        expect(serializeRecipe(parsed.recipe)).toBe(text);
      }),
      { numRuns: 200 },
    );
  });
});
