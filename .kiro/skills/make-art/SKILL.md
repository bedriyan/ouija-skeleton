---
name: make-art
description: Generate game artwork with the local flux-gen command (FLUX 3 Image Klein / Z-Image Turbo). Use when creating or editing any image asset for the Ouija games - séance scenes, the layered board, planchette, candles, apparitions, icons - when cutting a master scene into UI layers, and for recording how each asset was made.
---

# Make Art

Generate one image at a time with the local `flux-gen` command. The look is
realistic and eerie, a candle-lit séance room at night, closer to a quiet
horror film than a Halloween party. It is never gory and never startling:
patients sit in front of this while doing their exercises.

## Tool

- `flux-gen --out <path> --prompt "..." [--model klein|zit] [--width N] [--height N] [--seed N] [--steps N] [--ref input.png]`
- **Models:** `klein` (default; detailed scenes, and `--ref` does an edit from
  a reference image) and `zit` (faster, clean single objects).
- One image at a time. A run takes roughly 75-100 s at 1024x1024 and can take
  5-10 minutes at 1536x1024 or in `--ref` edit mode. Don't parallelize; the
  tool queues anyway. Run long jobs in the background and poll for the file.
- flux-gen is just a local command. Nothing about where or how it runs (hosts,
  hardware, model serving details) goes into the repo, the prompts, or the
  commit history.
- Images save without metadata, which is exactly why the prompt file matters
  (below).

## Where things live

- Shared art: `skeleton/assets/` (copied into generated apps at generation
  time; apps never contain hand-made art).
- Exploratory first drafts: `skeleton/assets/concepts/`.
- One directory per asset, so an asset's files travel together:
  `skeleton/assets/<asset-name>/image.png` plus `skeleton/assets/<asset-name>/prompt.txt`.
- `prompt.txt` holds, in plain text: the full prompt used, model, size, seed
  (if set), steps (if set), and any reference image used. **Every image keeps
  its prompt as a text file next to it** so we can always say how an asset
  was made. Never commit an image without its prompt file. Images derived by
  a script (cut layers) get a `prompt.txt` that names the source images and
  the exact command instead.
- Scene tooling: `skeleton/scripts/cut_scene.py` (Python 3, Pillow, numpy,
  scipy).

## The séance look

Every prompt describes this same style, adjusting only the subject:

> Photorealistic cinematic still of a candle-lit séance table at night. An old
> weathered wooden spirit board with worn, cracked varnish on a dark wooden
> table, tall uneven wax candles with thick drips and thin curling smoke.
> Warm amber candlelight plus cold pale blue moonlight from the left. Moody
> horror film atmosphere, shallow depth of field, fine film grain, realistic
> textures, calm and eerie.

- **Realistic, not illustrated.** Real wood grain, real wax, real smoke. No
  cartoon outlines, no cute faces, no Halloween-party props (pumpkins, bats,
  candy).
- **One lighting setup everywhere:** warm candles as the key light, cold
  moonlight from the **left** as the fill. Keep this side consistent across
  every asset so layers and new scenes match.
- **The apparition** is a faint, translucent figure of drifting mist (a tall
  hooded shape, no visible face). It is calm and still, watching rather than
  approaching. Never reaching toward the viewer, never a face in close-up.
- **Dark surroundings.** Scenes sit on a plain near-black background that
  fades to dark at every edge, so the art blends into the page.
- **Eerie but safe for patients.** The mood comes from light, shadow, smoke
  and stillness. **Never:** gore, blood, wounds, rot, skulls, bones, corpses,
  hands or limbs, screaming or distorted faces, demons, threatening poses,
  anything mid-lunge, jump-scare framing, or imagery that would really
  distress a patient. Add "no gore, no blood, no skulls, no hands, calm and
  eerie" to scene prompts.
- **No logos, brands, or famous characters** in prompts. Not the name, not
  "in the style of" a famous film, character or franchise. If a prompt needs a
  figure, describe an original one.
- Start every prompt with the style sentence above so all assets feel like
  one world.

## No text in board art

**Never put letters, numbers, symbols, or words in a board or scene prompt.**
Image models render text unreliably (garbled letters, repeated numbers, wrong
characters). All game text (the alphabet arc, numbers, YES/NO, question copy,
answer labels) is drawn in the UI layer so it is always crisp and correct.
Explicitly include "no letters, no numbers, no words, no writing, no symbols,
no text of any kind" in every board and scene prompt.

## Never preview images

The agent session crashes when it opens a generated image, so the agent
never reads, opens, or embeds the image files. The workflow is: generate,
report the file path, and let the user look at the image. Feedback comes
back through the user. Any temp preview file (e.g. a downscaled jpg) is
disposable and never committed. Checks the agent needs (piece counts, where
a colour region is, whether the layers stack back onto the master) are done
numerically in Python, never by looking.

## Sizes

- Default 1024x1024 for single objects and icons.
- 1536x1024 (wide) for master scenes and full-screen backgrounds.
- A scene's mask is always the same size as its master.
- Always state `--width`/`--height` explicitly in the command.

## Workflow (single asset)

1. Decide the asset name (kebab-case, e.g. `seance-scene`).
2. Write `prompt.txt` first: style sentence, then the subject, then the
   "no text" and "no gore" lines; model, size, seed, steps, reference.
3. Generate one image:
   `flux-gen --out skeleton/assets/<name>/image.png --prompt "<prompt>" --width W --height H --seed S`
   (`--model klein` for scenes/edits, `--model zit` for single objects).
   Always set `--seed` for anything that will be cut or edited later, so the
   run can be repeated.
4. **Do not open, read, or preview the image.** Tell the user the file path;
   the user checks it. Iterate on their feedback only.
5. Move approved assets out of `concepts/` when they're final (the user
   approves; approval is never assumed from the model side).

## Recipe: a layered scene

A layered scene is one master painting cut into transparent pieces that the
UI stacks back in place, so candles can flicker, the planchette can move,
answer spots can light up and the apparition can drift, while everything
still looks like one photograph. Worked example: `seance-scene`.

### 1. Master scene (`skeleton/assets/<scene>/`)

Prompt for one wide 1536x1024 image of the whole table seen from the
player's side, camera slightly above. The prompt must ask for:

- the style sentence and the one lighting setup (candles + moonlight from the
  left);
- a plain, empty, near-black background fading to dark at all edges;
- **every object complete and separated from its neighbours by dark space**
  (candles not touching the board or each other, the planchette fully
  visible, the apparition behind the board, not overlapping candles);
- **four empty plaques/spots for answers**, named by position: left, right,
  top and bottom edge of the board, "each clearly separate and unobstructed";
- the planchette resting in the middle of the board;
- no text, no symbols, no gore.

Set a seed and record it. The model may not follow counts exactly (the
seance master asked for three candles and drew four). Count pieces
numerically after generating and set the counts in the spec to what is
actually there, rather than regenerating for a number that doesn't matter.

### 2. Flat-colour mask (`skeleton/assets/<scene>-mask/`)

Run flux-gen in edit mode with the master as reference, same size and seed:

`flux-gen --model klein --ref skeleton/assets/<scene>/image.png --out skeleton/assets/<scene>-mask/image.png --width 1536 --height 1024 --seed S --prompt "<mask prompt>"`

The prompt asks to repaint the image as a flat colour-coded segmentation map
with the same composition and outlines, no shading, texture, glow or smoke,
and names one colour per object class:

| Object | Colour |
| --- | --- |
| background | black (0,0,0) |
| table + board (stays in the base) | mid grey (128,128,128) |
| apparition | white (255,255,255) |
| planchette | red (255,0,0) |
| left spot | green (0,255,0) |
| right spot | blue (0,0,255) |
| top spot | yellow (255,255,0) |
| bottom spot | magenta (255,0,255) |
| candles (all of them, flame and wax) | cyan (0,255,255) |

Pick colours with clearly different hues for anything that needs its own
layer. The cutter matches saturated colours by hue and black/grey/white by
brightness, because edit mode comes back shaded, not truly flat. Objects of
the same class share one colour and are split into separate pieces by
connected region, numbered left to right (`candle-1` ... `candle-4`). The
mask is a pipeline input only and never ships in a game.

### 3. Spec (`skeleton/assets/<scene>-layers/<scene>-spec.json`)

Lists the colour legend and, per piece: `id`, `role`, `colour`, `count`,
`z` (stacking order), `feather` (edge softness in px), and optionally
`pad`, `lit` (also write a glowing variant), `removeFromBase` (paint the
piece out of the base because it moves or fades), `alphaScale` (overall
opacity, e.g. 0.85 for the translucent apparition) and `growBright` (pull
in bright master pixels next to the piece, so candle flames the mask missed
stay with their candle). `ignore` lists the colours that stay in the base.
Copy `seance-spec.json` as the starting point.

### 4. Cut

`python3 skeleton/scripts/cut_scene.py --master skeleton/assets/<scene>/image.png --mask skeleton/assets/<scene>-mask/image.png --spec skeleton/assets/<scene>-layers/<scene>-spec.json --out skeleton/assets/<scene>-layers`

The script:

- labels the mask, splits it into pieces, and drops specks;
- nudges each piece's outline by up to 14 px onto the strongest edges in the
  master, because edit-mode masks drift a few pixels (it prints every shift);
- writes each piece as an RGBA PNG cropped to its box with feathered alpha;
- writes `<id>-lit.png` for `lit` pieces: same size and position, brightened
  surface with a warm halo, for hover/selection;
- writes `base.png` (the master with `removeFromBase` pieces filled from
  their surroundings) and `scene.json`.

It exits non-zero if a piece class has fewer regions than its `count`. When
that happens, fix the mask prompt or the counts. Don't hand-paint the mask.

### 5. `scene.json`

All positions are **percent of the master image**, `x`/`y` being the
top-left of the piece box, plus `w`/`h`, `centreX`/`centreY`, `z`, `role`,
`file`, `litFile` where present, and the pixel box for debugging. The UI
puts the base at 0,0,100,100 in a container with the master's `aspect`, then
places each piece absolutely at its percentages in `z` order. That keeps the
layers registered at any screen size.

UI notes for the engine and the forge:

- Answer spots are only visual anchors. Which spot a head movement selects
  is decided in degrees by the engine (clamped to the calibrated safe range),
  never from where the spot sits on screen.
- Candle flicker and glow is a slow, gentle opacity or brightness change. No
  flashing, no strobing, nothing fast.
- The apparition fades and drifts slowly. It never moves toward the player
  or appears suddenly.
- Swap a spot to its `-lit` image with a short crossfade, not a hard cut.

### 6. Verify without looking

Check numerically: piece counts match the spec, every candle box contains a
bright flame, the lit file matches its spot's size, and stacking every piece
onto `base.png` reproduces the master (the seance scene comes back within
0.3/255 mean difference). Then hand the paths to the user to look at.

## Current assets

- `seance-scene` (new, awaiting the user's review): realistic candle-lit
  séance table master, 1536x1024, seed 4107. Four candles, planchette, four
  answer plaques, faint hooded apparition, no text.
- `seance-scene-mask`: its flat-colour mask (pipeline input only).
- `seance-scene-layers`: the cut layers, `scene.json` and the spec.
- `board-top`, `cover`, `planchette`, `ghost-*`: the earlier cute-spooky
  illustrated set. They are superseded by the séance look and kept only until
  the UI moves to the layered scene. Don't make new assets in that style.
