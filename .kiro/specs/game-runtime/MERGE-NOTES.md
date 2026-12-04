# Merging the runtime branch

The `runtime` branch was based on `art`. It builds on the head-motion module
(`skeleton/src/pose/`), which was not committed when this work started and is
now on `main` (commit `7853ef5`). Steps for the merge, in order:

1. **Head-motion fixes.** Apply
   [`head-motion-fixes.patch`](./head-motion-fixes.patch) on top of `main`'s
   `skeleton/src/pose/` (it applies cleanly to `7853ef5`):

   ```sh
   git apply .kiro/specs/game-runtime/head-motion-fixes.patch
   ```

   It fixes the mirrored yaw and roll in the camera adapter, and the smoothing
   reset that made the jerk detector pause during gentle movement (see
   design.md, "Engine fixes"). `skeleton/src/runtime/engine-guards.test.ts`
   fails until it is applied.

2. **Dependencies.** `skeleton/package.json` and `package-lock.json` on this
   branch are byte-for-byte copies of `main`'s, so they merge without conflict.
   The root `package.json` only adds the `player`, `build:player` and
   `typecheck:player` scripts. The forge branch changes the same files, so run
   `npm install` after merging it.

3. **Recipe format.** The forge vendors `skeleton/src/runtime/recipe.ts` as
   `skeleton/src/forge/recipe-format.ts` (from commit `56dd943`; the format has
   not changed since). After the merge, replace the body of that file with
   `export * from "../runtime/recipe.js";`, as the forge's
   `RECIPE-ALIGNMENT.md` describes.

4. **Tooling on main expects an older recipe shape.**
   `tools/hooks/validate-recipe.mjs` (the `validate-recipe-on-save` hook) and
   `tools/ouija-lab/src/recipe.ts` read `name`, `safeRange` and `targets`, which
   the format in `RECIPE.md` does not have. As written, they would reject every
   game the forge writes. They should validate with `validateRecipe` and
   `missingAssets` from `skeleton/src/runtime/recipe.ts`, and get targets from
   `targetsForQuestion` in `skeleton/src/runtime/layout.ts`. This branch does
   not change them.

5. **Scene set.** When the scene branch lands
   `skeleton/assets/seance-scene-layers/scene.json` (written by
   `skeleton/scripts/cut_scene.py`) and its PNGs, the player uses it with no
   code change. Dev serves that folder at `/scene/`, and the build copies it.
   Until then the player falls back to the current images.

6. **Open points from the forge** (`RECIPE-ALIGNMENT.md`):
   - Prescriptions under 12 degrees are left out and noted in
     `conservativeChoices`, which the start screen shows.
   - "No extension": the forge can already avoid it by not generating a
     `pitch`/`positive` option. Every option names its own direction, so no
     format change is needed.
