/** fast-check generators for recipes. Used by tests only. */
import fc from "fast-check";
import type { AnswerOption, Line, Movement, Question, Recipe, RecipeAxis, ThemeVariant } from "./recipe.js";
import { RECIPE_SCHEMA_VERSION, VOICE_IDS } from "./recipe.js";

const word = fc
  .array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz çğıöşüéÉ0123456789.,!?'-".split("")), { minLength: 1, maxLength: 24 })
  .map((cs) => cs.join(""))
  .filter((s) => s.trim().length > 0);

const segment = fc
  .array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789-_".split("")), { minLength: 1, maxLength: 10 })
  .map((cs) => cs.join(""));

const folder = fc.array(segment, { minLength: 0, maxLength: 2 });

export const imagePath: fc.Arbitrary<string> = fc
  .tuple(folder, segment, fc.constantFrom("png", "jpg", "jpeg", "webp"))
  .map(([dirs, name, ext]) => [...dirs, `${name}.${ext}`].join("/"));

export const audioPath: fc.Arbitrary<string> = fc
  .tuple(folder, segment, fc.constantFrom("mp3", "wav", "ogg", "m4a"))
  .map(([dirs, name, ext]) => [...dirs, `${name}.${ext}`].join("/"));

const line: fc.Arbitrary<Line> = fc
  .tuple(word, fc.option(audioPath, { nil: undefined }))
  .map(([text, audio]) => (audio === undefined ? { text } : { text, audio }));

const optionalLine = fc.option(line, { nil: undefined });

const movements: fc.Arbitrary<Movement[]> = fc
  .subarray<RecipeAxis>(["yaw", "pitch", "roll"], { minLength: 1 })
  .chain((axes) =>
    fc.tuple(
      ...axes.map((axis, i) =>
        fc
          .tuple(fc.double({ min: 12, max: 60, noNaN: true }), fc.integer({ min: 1, max: 40 }))
          .map(([angleDeg, reps]): Movement => ({ id: `m${i}`, axis, angleDeg, reps })),
      ),
    ),
  );

function questionFor(ms: readonly Movement[], index: number): fc.Arbitrary<Question> {
  const slots = ms.flatMap((m) => (["negative", "positive"] as const).map((direction) => ({ movement: m.id, direction })));
  return fc
    .tuple(
      fc.shuffledSubarray(slots, { minLength: 2, maxLength: Math.min(4, slots.length) }),
      fc.array(word, { minLength: 4, maxLength: 4 }),
      line,
      optionalLine,
      optionalLine,
      optionalLine,
    )
    .chain(([chosen, words, prompt, hint, onCorrect, onWrong]) =>
      fc.integer({ min: 0, max: chosen.length - 1 }).map((answerIndex): Question => {
        const options: AnswerOption[] = chosen.map((s, i) => ({
          id: `o${i}`,
          text: `${i}${words[i] ?? "x"}`,
          movement: s.movement,
          direction: s.direction,
        }));
        return {
          id: `q${index}`,
          prompt,
          ...(hint ? { hint } : {}),
          options,
          answer: `o${answerIndex}`,
          ...(onCorrect ? { onCorrect } : {}),
          ...(onWrong ? { onWrong } : {}),
        };
      }),
    );
}

const images = fc.option(
  fc.record(
    {
      board: imagePath,
      planchette: imagePath,
      cover: imagePath,
      ghostCalm: imagePath,
      ghostHappy: imagePath,
      ghostOops: imagePath,
      ghostSlow: imagePath,
    },
    { requiredKeys: [] },
  ),
  { nil: undefined },
);

const sounds = fc.option(
  fc.record({ whisper: audioPath, correct: audioPath, wrong: audioPath, edgeWarning: audioPath }, { requiredKeys: [] }),
  { nil: undefined },
);

const voice = fc.option(
  fc.record(Object.fromEntries(VOICE_IDS.map((k) => [k, line])) as Record<(typeof VOICE_IDS)[number], fc.Arbitrary<Line>>, { requiredKeys: [] }),
  { nil: undefined },
);

/** Any valid recipe, with its keys in the canonical order the validator produces. */
export const recipeArb: fc.Arbitrary<Recipe> = movements.chain((ms) =>
  fc
    .tuple(
      word,
      fc.option(fc.constantFrom("en", "tr", "de", "pt-BR"), { nil: undefined }),
      fc.constantFrom<ThemeVariant>("classic", "kids", "midnight"),
      fc.double({ min: 0.5, max: 10, noNaN: true }),
      fc.integer({ min: 1, max: 5 }).chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => questionFor(ms, i)))),
      optionalLine,
      optionalLine,
      images,
      sounds,
      voice,
      fc.option(fc.array(word, { maxLength: 3 }), { nil: undefined }),
    )
    .map(([title, language, variant, dwellSeconds, questions, intro, outro, imgs, snds, vc, choices]): Recipe => ({
      schemaVersion: RECIPE_SCHEMA_VERSION,
      title,
      ...(language ? { language } : {}),
      theme: { variant },
      dwellSeconds,
      movements: ms,
      questions,
      ...(intro ? { intro } : {}),
      ...(outro ? { outro } : {}),
      ...(imgs ? { images: imgs } : {}),
      ...(snds ? { sounds: snds } : {}),
      ...(vc ? { voice: vc } : {}),
      ...(choices ? { conservativeChoices: choices } : {}),
    })),
);
