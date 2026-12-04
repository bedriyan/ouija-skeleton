---
inclusion: fileMatch
fileMatchPattern: ["**/*.tsx", "**/*.css", "**/*.html", "apps/**/src/**", "skeleton/player/**", "skeleton/src/runtime/**", "skeleton/src/ghost-voice/**", "skeleton/src/forge/**"]
---

# UX voice

Applies to UI files: HTML, templates, styles, and the app/generation code that
renders what the player sees and hears, including generated ghost lines.

## Who it is for

Adults (and sometimes children) doing their neck exercises at home. Treat
them as adults: no baby talk, no cartoon cheerfulness, no exclamation-mark
confetti.

## Calm, clean and premium

- **A modern web app, calm and premium.** A quiet dark page with one small
  isometric miniature diorama in the middle: a haunted village square at
  dusk, with the spirit board as its floor. Lots of empty space around it.
- **The UI is simple and rounded.** The question and its answers live in a
  rounded bottom sheet; other panels are rounded cards. A crisp sans-serif
  typeface, big type, and one warm candle-amber accent colour. Everything
  else is neutral: dusk navy, slate and soft white.
- **Focus by light.** When the planchette nears an answer, that answer and
  its landmark light up in amber and everything else dims a little. Nothing
  else competes for attention.
- **Halloween comes from the palette and the props** (dusk blue, warm lit
  windows, lanterns, pumpkins, low mist), not from scares. Not childish, not
  gloomy, never gory.
- **Never actually scary.** No jump scares, no sudden sounds, no flashing, no
  fast motion, no sudden appearances, no disturbing or harm imagery. A
  startle makes people jerk their head, and jerky head movement is a safety
  issue (see safety.md).
- **Motion is slow and small.** Fades, soft glows, a gentle parallax that
  follows the head. Everything that moves for decoration stops when the
  player asks for reduced motion.
- **Waiting is calm.** Moments of waiting (the camera starting, the warm-up
  learning the range, the pause before the next question) show a small amber
  thinking orb and a short line saying what is happening.

## The ghost's voice

- **Mysterious and dry-witted.** Short, understated lines with a wink. Never
  babyish, never gushing, never menacing, and its humour is never at the
  player's expense.
- **Kind.** The ghost is on the player's side. It never blames, never scolds,
  and never frames a pause or a wrong answer as failure.
- Plain words, one idea per line, readable aloud by speech synthesis (no
  "ooooh", no ellipsis chains, no emoji).
- Good: "The spirits are patient. Turn gently to the left when you're ready."
- Good: "Not that one. The board forgives you. Return to the middle for the
  next question."
- Bad: "Yaaay, spooky wooky! Great job!!!" (childish), "Something is
  watching you" (menacing, no next step), "You moved too fast." (blames the
  player).

## Every line says what to do next

- **Every line, especially an error, tells the player what to do next.** No
  dead ends, no bare "error", no silence that leaves the player stuck.
- Good: "The board has lost sight of you. Sit facing the screen, with your
  face in the light, and we'll carry on."
- Bad: "Camera error." or "The spirits are silent." with no follow-up.
- Errors stay in character but always end with a concrete next step: where to
  look, how to move, what to click.

## Text and numbers

- All words and numbers are drawn by the UI, never baked into images.
- Big, high-contrast text, readable from a metre away. Text sits on the dark
  sheet or a card, never straight on the artwork.
- Angles are shown in whole degrees with the direction in words ("18° right",
  "9° up"). Progress numbers are labelled as a progress indicator, never as a
  clinical measurement.
- The note "Not a substitute for your physiotherapist." is visible on every
  screen.
