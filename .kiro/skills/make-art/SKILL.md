---
name: make-art
description: Generate game artwork with the local flux-gen command (FLUX 3 Image Klein / Z-Image Turbo). Use when creating or editing any image asset for the Ouija games - the isometric village diorama, its relit variants, landmarks, lanterns, icons - when cutting a master scene into UI layers, and for recording how each asset was made.
---

# Make Art

Generate one image at a time with the local `flux-gen` command. The look is a
clean, modern web app over one isometric miniature diorama: a studio photo of
a hand-made scale model, soft studio light, a plain flat background. Halloween
comes from the palette and the props. Calm, tasteful and premium; never gory,
never cartoonish, never gloomy.

## Tool

- `flux-gen --out <path> --prompt "..." [--model klein|zit] [--width N] [--height N] [--seed N] [--steps N] [--ref input.png]`
- **Models:** `klein` (default; detailed scenes, and `--ref` does an edit from
  a reference image) and `zit` (faster, clean single objects).
- One image at a time. A run takes roughly 75-100 s at 1024x1024 and 5-10
  minutes at 1536x1024 or in `--ref` edit mode. Don't parallelize; the tool
  queues anyway. Run long jobs in the background and poll for the file.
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
- **Outside style references** (a photo from another project, say) may be
  passed to `--ref` for style only. They are never copied into or committed
  to the repo, and their content (buildings, layout, objects) is never
  reproduced. `prompt.txt` describes such a reference in words, without its
  path.
- Scene tooling: `skeleton/scripts/cut_scene.py` (Python 3, Pillow, numpy,
  scipy).

## The village look

Every prompt describes this same style, adjusting only the subject:

> A studio photo of a hand-made isometric scale-model diorama: a small haunted
> village square at dusk, high three-quarter isometric view, soft diffuse
> studio light, clean miniature materials, sharp focus, on a plain flat
> seamless deep dusk-blue background. Palette: deep dusk blue, slate, muted
> plum, warm amber light. Clean, tasteful, calm, premium product photography.

- **A miniature, photographed.** Real model-making materials (painted wood,
  card, resin, tiny cobblestones) under soft studio light. Not an
  illustration, not a cartoon, not a render with plastic toy faces.
- **Plain flat background** (deep dusk blue, or deep midnight navy at night)
  with generous empty space around the diorama, so it sits on the page and
  the UI has room for a bottom sheet.
- **Every building complete and separate**, standing on open ground with a
  clear gap to its neighbours, so each can be cut out on its own.
- **Halloween through palette and props:** dusk-blue and plum tones, warm lit
  windows, a few carved pumpkins, lanterns, light low mist. Crooked rooflines
  and old stone are fine.
- **Never:** gore, blood, skulls, bones, graves opened, corpses, monsters,
  faces (including faces on pumpkins that look menacing), people or figures,
  ghosts drawn as characters, cartoon outlines, cute mascot styling, heavy
  dark gloom, horror-film dread, jump-scare framing. Add "no people, no
  figures, no faces, no ghosts, no gore" to scene prompts.
- **No logos, brands, or famous characters** in prompts. Not the name, not
  "in the style of" a famous film, artist, character or franchise. Describe
  an original subject.
- **One lighting setup per variant**, consistent across assets: dusk is soft
  studio light with a warm glow from windows; night is cool moonlight from
  the upper left with warmer, brighter windows, lanterns and pumpkins.
- Start every prompt with the style sentence above so all assets feel like
  one world.

## No text in board art

**Never put letters, numbers, symbols, or words in a board or scene prompt.**
Image models render text unreliably (garbled letters, repeated numbers, wrong
characters). All game text (the alphabet arc, numbers, YES/NO, question copy,
answer labels, clock numerals) is drawn in the UI layer so it is always crisp
and correct. Explicitly include "no text, no letters, no numbers, no writing,
no signs, no logos" in every board and scene prompt, and describe things that
usually carry text as blank ("a blank clock face without numerals", "a smooth
blank spirit board").

## Never preview images

The agent session crashes when it opens a generated image, so the agent
never reads, opens, or embeds the image files. The workflow is: generate,
report the file path, and let the user look at the image. Feedback comes
back through the user. Any temp preview file (e.g. a downscaled jpg) is
disposable and never committed. Checks the agent needs (whether the
background is plain, where a colour region is, piece counts, whether a relit
variant kept its geometry, whether the layers stack back onto the master) are
done numerically in Python, never by looking.

## Sizes

- Default 1024x1024 for single objects and icons.
- 1536x1024 (wide) for master scenes and full-screen backgrounds.
- A scene's variants and mask are always the same size as its master.
- Always state `--width`/`--height` explicitly in the command.

## Workflow (single asset)

1. Decide the asset name (kebab-case, e.g. `village-dusk`).
2. Write `prompt.txt` first: style sentence, then the subject, then the
   "no text" and "no people, no gore" lines; model, size, seed, steps,
   reference.
3. Generate one image:
   `flux-gen --out skeleton/assets/<name>/image.png --prompt "<prompt>" --width W --height H --seed S`
   (`--model klein` for scenes/edits, `--model zit` for single objects).
   Always set `--seed` for anything that will be relit, cut or edited later.
4. **Do not open, read, or preview the image.** Tell the user the file path;
   the user checks it. Iterate on their feedback only.
5. Move approved assets out of `concepts/` when they're final (the user
   approves; approval is never assumed from the model side).

## Recipe: a layered scene

A layered scene is one master photo cut into transparent pieces that the UI
stacks back in place, so a landmark can light up on hover, lanterns can
glow, and the whole scene can switch from dusk to night, while everything
still looks like one photograph. Worked example: the village square
(`village-dusk`, `village-night`, `village-mask`, `village-layers`).

### 1. Master scene (`skeleton/assets/<scene>-dusk/`)

One wide 1536x1024 image, klein. If there is an outside style reference,
pass it with `--ref` and start the prompt with "Create a completely new
scene. Use the reference image only for its photographic style ... Do not
copy any building, layout or object from the reference." The prompt must
ask for:

- the style sentence and the dusk lighting;
- the diorama centred, with generous empty plain background on every side;
- **every object complete and separated from its neighbours by open
  ground**;
- the answer objects named by screen position, one per direction: "at the
  far left", "at the far right", "at the back (top centre of the image)",
  "at the front (bottom centre of the image)". In the village these are the
  lighthouse, the crooked manor, the clock tower and the cemetery gate;
- the spirit board as the blank floor of the square, in the middle;
- small props (lanterns, pumpkins) each standing on its own;
- no text, no people, no faces, no gore.

The model may not follow counts exactly (the village prompt asked for four
lanterns and got five). Count pieces numerically and set the spec to what is
actually there, rather than regenerating for a number that doesn't matter.

### 2. Relit variant (`skeleton/assets/<scene>-night/`)

klein edit mode with the dusk master as `--ref`, same size and seed. The
prompt says "Relight this exact image at night. Keep everything else exactly
the same ... Only change the lighting and the sky colour. Do not add or
remove any object", then describes the new light. The cutter checks the
geometry (below); the village night came back with zero shift.

### 3. Flat-colour mask (`skeleton/assets/<scene>-mask/`)

klein edit mode with the **dusk master** as `--ref`, same size and seed. The
prompt asks to repaint the image as a flat colour-coded segmentation map
with the same composition and outlines, no shading, texture, glow, mist or
shadows, and names one colour per object class:

| Object | Colour |
| --- | --- |
| background | black (0,0,0) |
| ground, base, small props (stay in the base) | mid grey (128,128,128) |
| spirit board floor | white (255,255,255) |
| left landmark | green (0,255,0) |
| right landmark | blue (0,0,255) |
| back landmark | yellow (255,255,0) |
| front landmark | magenta (255,0,255) |
| lanterns (all of them) | cyan (0,255,255) |
| spare | red (255,0,0) |

What edit mode actually returns, and how the spec copes:

- Colours come back **shaded**: hue drifts by up to ~30 degrees, saturation
  drops to ~0.3, dark sides go near-black. Use `maskTolerance`
  (`minSat` 0.25, `minValue` 0.1, `maxHueDist` 35).
- **Buildings come back in fragments** (roof, body, posts). Use `mergeGap`
  (18-26 px for buildings).
- **Small objects come back pale** (the lanterns were near-white cyan). Give
  that piece its own `tolerance` and `exclude` the landmarks, so lamp-like
  details on a building aren't taken as lanterns.
- A second edit pass for just one class (e.g. "only the lanterns cyan,
  everything else black") was tried and painted the wrong objects. Fix the
  main mask through the spec first.

The mask is a pipeline input only and never ships in a game.

### 4. Spec (`skeleton/assets/<scene>-layers/<scene>-spec.json`)

Top level: `name`, `minAreaFraction`, `maskTolerance`, `glow` (lit tint),
`ignore` (colours that stay in the base). Per piece:

| Key | Meaning |
| --- | --- |
| `id`, `role`, `colour`, `z` | name, UI role (`answer-left/right/top/bottom`, `board`, `lantern`), mask colour, stacking order |
| `count` | how many regions of this colour; numbered left to right (`lantern-1` ...) |
| `feather`, `pad` | edge softness in px; extra box margin (room for the lit halo) |
| `mergeGap` | join fragments closer than this many px |
| `minArea` | smallest region kept, px (default from `minAreaFraction`) |
| `tolerance` | per-piece `minSat` / `minValue` / `maxHueDist` |
| `altColours` | other colours the mask used for this piece |
| `exclude`, `excludeGrow` | drop anything inside or within N px of these pieces |
| `growBright` | pull in bright master pixels next to the piece (`px`, `minValue`) |
| `lit`, `glowRadius`, `litGain`, `litTint` | also write a glowing `-lit` file; halo size, brightness gain, tint strength (village: 1.15 / 0.12, a soft glow) |
| `removeFromBase` | paint the piece out of the base (only for pieces that move away) |
| `alphaScale` | overall opacity of the cut |

Copy `village-spec.json` as the starting point.

### 5. Cut

```
python3 skeleton/scripts/cut_scene.py \
  --master skeleton/assets/<scene>-dusk/image.png \
  --mask skeleton/assets/<scene>-mask/image.png \
  --spec skeleton/assets/<scene>-layers/<scene>-spec.json \
  --out skeleton/assets/<scene>-layers \
  --master-name dusk \
  --variant night=skeleton/assets/<scene>-night/image.png
```

The script:

- labels the mask (hue for colours, brightness for black/grey/white), splits
  it into pieces, merges fragments and drops specks;
- nudges each piece's outline by up to 14 px onto the strongest edges in the
  master, because edit-mode masks drift a few pixels (it prints every shift);
- writes each piece as an RGBA PNG cropped to its box with feathered alpha,
  plus `<id>-lit.png` for `lit` pieces (same size and position);
- for each `--variant`, measures the whole-image shift against the master
  (and undoes it), then cuts the same shapes from the variant:
  `<id>.night.png`, `<id>-lit.night.png`, `base.night.png`;
- writes `base.png` and `scene.json`.

It exits non-zero if a class has fewer regions than its `count`, or if a
variant's geometry doesn't match the master (shift over 40 px or edge match
under 0.5). Then fix the prompt or the spec; don't hand-paint the mask.

### 6. `scene.json`

All positions are **percent of the master image**: `x`/`y` is the top-left
of the piece box, plus `w`/`h`, `centreX`/`centreY`, `z`, `role`, `file`,
`litFile`, and the pixel box `px` for debugging. `lighting` lists the
variants (`dusk` default, `night`); each piece and the base have
`variants.night.file` / `litFile`, with the same box. The UI puts the base at
0,0,100,100 in a container with the master's `aspect`, then places each piece
absolutely at its percentages in `z` order, so the layers stay registered at
any screen size. Switching lighting swaps files; positions never change.

UI notes for the engine and the forge:

- Hover/selection: crossfade the landmark from its normal cut to its `-lit`
  cut over a few hundred ms and dim the rest of the scene slightly. No hard
  cuts, no flashing.
- Answer landmarks are visual anchors only. Which answer a head movement
  selects is decided in degrees by the engine (clamped to the calibrated
  safe range), never from where the landmark sits on screen.
- Lantern glow is a slow, gentle opacity or brightness change, never a
  flicker fast enough to read as flashing.
- Dusk to night is one slow crossfade (the warm-up uses dusk, questions use
  night).

### 7. Verify without looking

Check numerically: the background around the diorama is plain, piece counts
match the spec, each landmark sits on its side of the board, the variant
shift is zero or small, every lit and night file matches its piece's size,
and stacking every piece onto `base.png` reproduces the master (the village
comes back exactly, mean difference 0.000, in both lightings). Then hand the
paths to the user to look at.

## Current assets

- `village-dusk` (new, awaiting the user's review): the haunted village
  square diorama at dusk, 1536x1024, seed 3131, made with an outside style
  reference (not in the repo).
- `village-night`: the same scene relit at night (identical geometry).
- `village-mask`: its flat-colour mask (pipeline input only).
- `village-layers`: board floor, four landmarks (+ lit), five lanterns, in
  dusk and night, with `scene.json` and the spec.
- `board-top`, `cover`, `planchette`, `ghost-*`: the earlier cute-spooky
  illustrated set, kept only until the UI moves to the village scene. Don't
  make new assets in that style. (A realistic séance-room scene was tried and
  rejected; it is in the git history of the `scene` branch.)
