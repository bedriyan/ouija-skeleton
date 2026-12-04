---
description: Cute-spooky tone for all game UI copy. Applies to UI files only (templates, styles, pages, and app UI code)
globs: **/*.tsx, **/*.css, **/*.html, apps/**/src/**, skeleton/src/ghost-voice/**
alwaysApply: false
---

# UX voice

Applies to UI files: HTML, templates, styles, and the app/generation code that
renders what the player sees and hears.

## Cute-spooky, never actually scary

- The tone is a friendly Halloween decoration, not a haunted house: playful
  ghosts, softly glowing planchette, gentle "ooooh"s.
- **Never actually scary.** No jump scares, no sudden loud sounds, no
  flashing, no disturbing imagery, no death or harm imagery, nothing that
  startles. Remember a child may be the patient, and sudden movements of the
  head are a safety issue (see safety.md).
- Warm and encouraging. The ghost is the player's companion, not a threat.

## Every ghost line says what to do next

- **Every ghost line, especially an error, tells the player what to do
  next.** No dead ends, no bare "error", no spooky silence that leaves the
  player stuck.
- Good: "Oooh, the spirit board is sleepy! Sit up straight and look at the
  candle, and we'll try again."
- Bad: "Camera error." or "The spirits are silent..." with no follow-up.
- Errors stay in character but always end with a concrete next step: where to
  look, how to move, what to click.
