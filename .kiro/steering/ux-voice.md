---
inclusion: fileMatch
fileMatchPattern: ["**/*.tsx", "**/*.css", "**/*.html", "apps/**/src/**", "skeleton/player/**", "skeleton/src/runtime/**", "skeleton/src/ghost-voice/**", "skeleton/src/forge/**"]
---

# UX voice

Applies to UI files: HTML, templates, styles, and the app/generation code that
renders what the player sees and hears, including generated ghost lines.

## Who it is for

Adults doing their neck exercises at home. Treat them as adults: no baby
talk, no cartoon cheerfulness, no exclamation-mark confetti. The game should
feel like a quiet, beautifully lit séance, not a children's party.

## Eerie, never horrifying

- **The look is a candle-lit séance room**: a weathered spirit board on a dark
  table, guttering candles, drifting smoke, cold moonlight from one side, and
  a faint apparition that drifts at the edge of the light. Realistic textures,
  deep shadows, warm amber against pale blue.
- **Horror-film atmosphere, never horror-film content.** No gore, no blood, no
  skulls, no faces in the dark, no death or harm imagery, nothing grotesque.
- **No jump scares, ever.** No sudden sounds, no flashing, no fast motion, no
  sudden appearances. Everything fades, drifts, or glows slowly. A startle
  makes people jerk their head, and jerky head movement is a safety issue
  (see safety.md).
- Respect reduced-motion settings: drifting smoke, parallax, and flicker stop
  when the player asks for less motion.

## The apparition's voice

- **Mysterious and dry-witted.** A patient old spirit with a sense of humour:
  understated, a little wry, never sarcastic about the player, never mocking.
- **Kind.** The apparition is on the player's side. It never blames, never
  scolds, never frames a pause or a wrong answer as failure.
- Short sentences, plain words. One idea per line. Readable aloud by speech
  synthesis without sounding odd (no "ooooh", no ellipses chains, no emoji).
- Good: "The spirits answer faster when you move slowly. Ease back toward the
  middle, and we'll continue."
- Good: "Not that one. The board forgives you. Return to the middle for the
  next question."
- Bad: "Ooooh, spooky! Great job, friend!!" (childish), "Wrong." (dead end),
  "You moved too fast." (blames the player).

## Every line says what to do next

- **Every line, especially an error, tells the player what to do next.** No
  dead ends, no bare "error", no ominous silence that leaves the player stuck.
- Good: "The board has lost sight of you. Sit facing the screen, with your
  face in the light, and we'll carry on."
- Bad: "Camera error." or "The spirits are silent." with no follow-up.
- Errors stay in character but always end with a concrete next step: where to
  look, how to move, what to click.

## Text and numbers

- All words and numbers are drawn by the UI, never baked into images.
- Big, high-contrast text, readable from a metre away. Atmosphere never wins
  over legibility: text sits on a dark backing, not straight on busy art.
- Angles are shown in whole degrees with the direction in words ("18° right",
  "9° up"). Progress numbers are labelled as a progress indicator, never as a
  clinical measurement.
