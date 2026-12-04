---
description: Repo layout and what a generated app is allowed to contain
alwaysApply: true
---

# Structure

## Repo layout

```
/
├── skeleton/            # the game-generation engine (npm workspace package)
├── apps/
│   ├── neck-quiz/       # generated game: adult trivia
│   └── kids-true-false/ # generated game: kids true/false
├── .kiro/steering/      # these steering docs
└── tsconfig.base.json
```

## The skeleton

`skeleton/` owns everything that is shared or dangerous to duplicate:
angle math and clamping, safe-range logic, head-pose tracking integration,
question templating, game generation, and the ghost voice helpers. Engine
code never depends on an app; apps depend on the engine.

## The one rule about apps

**An app is only a generated game folder plus config.** `apps/<name>/`
contains exactly the game the skeleton generated (questions, theme, planchette
styling, safe-range defaults supplied by the physiotherapist) plus its build
config. No hand-written engine logic, no copied safety code, no bespoke
angle math. If a game needs behavior the engine doesn't have, that behavior
is added to the skeleton and the app is regenerated.
