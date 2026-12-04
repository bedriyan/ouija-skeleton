---
inclusion: manual
---

# New game (run with `/new-game`)

Same workflow as the `new-game` hook in `.kiro/hooks/new-game.json`. The IDE
cannot create or run Manual hooks, so this file gives the IDE a slash command
for it.

Ask me for two things in plain words:

1. The physiotherapist's prescription, for example "gentle left and right
   turns, hold 3 seconds, 10 reps, no extension".
2. The patient's interests, for example "loves horror movies and cats".

Also ask for a short kebab-case folder name; if none is given, derive one from
the interests.

Then run the forge from the repo root:

```
npm run forge -- "<prescription and interests>" --out apps/<name>
```

- Quote the prescription safely for the shell.
- The forge runs on local open-source models (`llm-gen`, `voice-gen`,
  `flux-gen`) and takes several minutes; it needs no API key. If a model
  command is missing or the forge fails, say so and stop. Do not hand-write a
  game in `apps/`; an app is only generated output plus config.
- If the prescription is ambiguous, the forge must pick the more conservative
  reading and record it in the recipe. Point that out.

When it finishes:

1. Run `node tools/hooks/validate-recipe.mjs apps/<name>/recipe.json`.
2. Use the `ouija-lab` MCP tools (`recipePath: apps/<name>/recipe.json`) to
   simulate a gentle trace against the new game's targets, and report targets out of reach, jerk pauses, and edge
   warnings.
3. Remind me that the game is entertainment that can complement a
   physiotherapist's program, and is not a medical device.
