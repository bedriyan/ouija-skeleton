---
inclusion: always
---

# Product

## Who it's for

Two users, and neither of them is us:

- **The physiotherapist** writes a neck-exercise prescription in plain words
  ("gentle left and right turns, hold 3 seconds, 10 reps, no extension") plus
  the patient's interests ("loves horror movies and cats"). They get a
  complete, playable game generated from that input.
- **The patient** (adult or child) plays a calm, Halloween-themed Ouija
  trivia game in the browser and answers every question by making the
  prescribed head movements, within their calibrated safe range.

## The problem

Research on home exercise for musculoskeletal pain finds that many people
don't keep up their programmes, and that patients point to a lack of
motivation and feedback as reasons. None of this research is about neck pain
specifically:

- **Non-specific chronic low back pain.** A 2025 systematic review reports
  that adherence to exercise therapy stays low, and finds low-certainty
  evidence that feedback affects adherence. (Meuwissen et al., J Clin Med
  2025;14(17):6251, https://www.mdpi.com/2077-0383/14/17/6251)
- **Knee osteoarthritis.** A 2018 systematic review of eHealth-supported home
  exercise states in its background that patients report a lack of
  motivation, feedback and personal contact as the main barriers to home
  exercise. (Schäfer et al., J Med Internet Res 2018;20(4):e152,
  https://www.jmir.org/2018/4/e152/)

The Ouija skeleton puts the prescribed neck movements into a short game:
every answer is a head movement, and the planchette and the ghost respond to
it straight away. That is the whole claim: a more engaging way to do the
movements the physiotherapist prescribed, with immediate feedback.

- Never claim the game reduces pain, improves adherence, or improves any
  outcome.
- Never claim boredom is the main reason people stop their exercises.
- Never present the research above as evidence about neck pain.

## The look and feel

- Calm, clean and premium: a modern web app over one isometric miniature
  diorama (a haunted village square at dusk, the spirit board as its floor),
  with a simple rounded UI, big crisp type, one accent colour and lots of
  space.
- Halloween comes from the palette and the props (dusk blue, warm lit
  windows, pumpkins, lanterns, mist), not from scares. Not childish, not
  gloomy, never gory. Art direction details live in the make-art skill.

## Never a medical device

- This project is **never** presented as a medical device, a diagnostic tool,
  a treatment, or a replacement for a physiotherapist.
- Never claim, imply, or suggest that the games treat, cure, rehabilitate, or
  assess any condition.
- Every app and the README carry a plain-language disclaimer: the games are
  entertainment that can complement a physiotherapist's program; the
  physiotherapist's prescription and judgment always come first.
- The physiotherapist defines the safe range. The engine only works inside
  it. If a prescription is ambiguous, the engine picks the more conservative
  interpretation and says so in the generated game's config.
