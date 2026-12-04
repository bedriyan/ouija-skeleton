---
name: make-art
description: Generate game artwork with the local flux-gen command (FLUX 3 Image Klein / Z-Image Turbo). Use when creating or editing any image asset for the Ouija games - backgrounds, planchette, ghosts, icons, decorations - and for recording how each asset was made.
---

# Make Art

Generate one image at a time with the local `flux-gen` command. The look must
stay cute-spooky: never gory, never actually scary.

## Tool

- `flux-gen --out <path> --prompt "..." [--model klein|zit] [--width N] [--height N] [--seed N] [--steps N] [--ref input.png]`
- **Models:** `klein` (default; detailed scenes, and `--ref` does an edit from
  a reference image) and `zit` (faster, clean single objects).
- One image at a time. A run takes roughly 75-100 s at 1024x1024; don't
  parallelize, the tool queues anyway.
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
  was made. Never commit an image without its prompt file.

## The Ouija look

Every prompt describes this same style, adjusting only the subject:

> An old wooden Ouija spirit board, warm candlelight, soft fog, a friendly
> little ghost, cute-spooky Halloween illustration, cozy and inviting,
> hand-painted texture, muted warm palette.

- Old wooden board, weathered but cared-for.
- Warm candlelight (amber glow, soft shadows), never harsh lighting.
- Soft fog for atmosphere, never obscuring the subject.
- The little ghost is a friendly companion: rounded, smiling, big soft eyes.
- **Never:** gore, wounds, blood, rot, threatening figures, horror-movie
  dread, disturbing imagery. The ghost is a friend, not a threat.
- **No logos, brands, or famous characters** in prompts. Not the name, not
  "in the style of" a famous character or franchise. If a prompt needs a
  character, describe an original one.
- Start every prompt with a style sentence from the block above so all
  assets feel like one world.

## No text in board art

**Never put letters, numbers, or words in a board background prompt.**
Image models render text unreliably (garbled letters, repeated numbers, wrong
characters). All game text — the alphabet arc, numbers, YES/NO, question
copy, answer labels — is drawn in the UI layer so it is always crisp and
correct. Board art should be clean carved wood surface, decorative border,
atmospheric details, and characters only. Explicitly include "no text, no
letters, no numbers, no writing" in every board background prompt.

## Never preview images

The agent session crashes when it opens a generated image, so the agent
never reads, opens, or embeds the image files. The workflow is: generate,
report the file path, and let the user look at the image. Feedback comes
back through the user. Any temp preview file (e.g. a downscaled jpg) is
disposable and never committed.

## Sizes

- Default 1024x1024 for objects, the ghost, icons, planchette.
- 1536x1024 (wide) for board backgrounds and full-screen scenes.
- Small UI decorations: 1024x1024 too; downscaling is a rendering concern.
- Always state `--width`/`--height` explicitly in the command.

## Workflow

1. Decide the asset name (kebab-case, e.g. `board-top`).
2. Write the prompt, starting from the style block, then the subject.
3. Generate one image:
   `flux-gen --out skeleton/assets/<name>/image.png --prompt "<prompt>" --width W --height H`
   (`--model klein` for scenes/edits, `--model zit` for single objects).
4. Write `prompt.txt` next to the image (full prompt, model, size, seed,
   steps, reference).
5. **Do not open, read, or preview the image.** Reading images back
   crashes the session. Generate, tell the user the file path, and the
   user checks the image themselves. Iterate on their feedback only.
6. Move approved assets out of `concepts/` when they're final (the user
   approves; approval is never assumed from the model side).

## Current assets

- `board-top` (approved): the old wooden Ouija board seen from above, the
  game background. 1536x1024. Blank carved surface, decorative border,
  candles and fog, no text.
