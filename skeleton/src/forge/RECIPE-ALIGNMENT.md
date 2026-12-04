# Recipe alignment with the runtime

The forge writes the runtime's recipe format. `recipe-format.ts` is a
**verbatim vendored copy** of `skeleton/src/runtime/recipe.ts` from the
runtime branch (commit `56dd943`). The forge validates every game with it
before writing.

At merge: delete the body of `recipe-format.ts` and replace it with
`export * from "../runtime/recipe.js";`. Nothing else in the forge changes.

## How forge output maps to the format

| Forge decision | Recipe field |
| --- | --- |
| Gemini picks movements; one per axis, smaller angle wins on repeats | `movements[]` `{id: m1.., axis, angleDeg, reps}` |
| Shortest prescribed hold (the format has one hold time) | `dwellSeconds` |
| Question, hint, correct and wrong reaction text | `prompt`, `hint`, `onCorrect`, `onWrong` lines |
| Voice file passed its checks | line `audio` path. Absent: the player speaks the line with speech synthesis |
| Shared scene art copied from `skeleton/assets/`, or own art that passed the check | `images.<slot>`. Absent: the player's bundled art |
| Ambiguity resolved conservatively, angle left out, merged axes | `conservativeChoices[]` |
| Theme: `kids` for children, `midnight` for dark/horror fans, else `classic` | `theme.variant` |

Answer options sit at one head direction each: both directions of every
prescribed axis (`negative` and `positive`), so a yaw-only prescription gives
two options per question, yaw plus pitch up to four. The forge rotates which
direction holds the correct answer from question to question.

## Open points for the merge

- `LIMITS.angleDegMin` is 12. A prescription under 12 degrees is left out and
  noted, never rounded up. A physiotherapist may want to be told in the UI.
- The format has no field for the disclaimer; it lives in `DISCLAIMER.md` in
  the game folder and the README.
- Pitch answers use both directions. If a prescription says "no extension",
  the runtime or format should be able to drop the chin-up option. The forge
  does not have a way to say that yet.
- The forge writes `.wav` voice lines and `.png`/`.jpg`/`.webp` images, all
  accepted by the format.
