# Kiro tooling

What ships in `.kiro/` and `tools/` so that anyone who clones the skeleton can
make and check new games with Kiro. The games are entertainment that can
complement a physiotherapist's program. They are not a medical device, and the
physiotherapist's prescription and judgment always come first.

## One-time setup after cloning

```
npm install                          # repo root (skeleton + apps)
npm install --prefix tools/ouija-lab # the ouija-lab MCP server
```

`tools/ouija-lab` is deliberately not an npm workspace, so it never touches the
root `package.json` or lockfile.

## Hooks (`.kiro/hooks/`)

| Hook | Trigger | What it does |
| --- | --- | --- |
| `head-motion-tests-on-save` | `PostFileSave`, `skeleton/src/pose/**/*.ts` | Runs `npm run test --workspace skeleton -- src/pose`, which includes the fast-check property tests. |
| `validate-recipe-on-save` | `PostFileSave`, `apps/**/recipe.json` | Runs `tools/hooks/validate-recipe.mjs`: valid JSON, safe range includes neutral, every target inside the range, every asset the recipe mentions exists (existence only, images are never opened). |
| `ghost-voice-check-on-save` | `PostFileSave`, UI text under `skeleton/src/ghost-voice/` and `apps/*/src`, `apps/*/public`, `apps/*/index.*` | Asks the agent to check each ghost line against `ux-voice.md`: calm, clean and dry-witted (not babyish or gushing), never scary, and says what to do next. |
| `new-game` | `Manual` | Asks for the prescription and patient interests, runs `npm run forge -- "<prescription>" --out apps/<name>`, validates the recipe, then simulates it in ouija-lab. The forge does not exist yet. |
| `demo-screenshots` | `Manual` | Starts each app, captures screenshots with a fake camera into `docs/screenshots/`, never opens them. |

Limits worth knowing, from the Kiro hooks docs:

- File hooks fire on files **the agent** saves or changes. A save typed by hand
  in the editor does not trigger them.
- The IDE cannot create or run `Manual` hooks, and CLI V3 lists them without a
  way to invoke them. So the same two workflows also exist as manual steering
  files, which run as slash commands: `/new-game` and `/demo-screenshots`.
- The file-save trigger is spelled `PostFileSave` in the hooks schema docs and in
  the IDE bundle. The types page calls it "File Save". If a future Kiro version
  rejects it, change the `trigger` value to `FileSave`.

## Agent: `safety-reviewer` (`.kiro/agents/safety-reviewer.json`)

Read-only. Tools are limited to `read` plus the ouija-lab server, and
permissions deny file writes, shell, and web access. It reviews a change for
three things: a target that could land beyond the calibrated range, a skipped
pause on jerky movement, and a dropped edge warning. It can run ouija-lab to
confirm a claim instead of arguing from the code.

It is a JSON agent, because Kiro CLI only discovers `*.json` agents (a `.md`
agent is skipped, so `kiro-cli agent list` did not show it). The system prompt
lives in `.kiro/agents/prompts/safety-reviewer.md`, referenced with `file://`;
the IDE reads the same JSON file. Run it from the repo root (the MCP command
uses repo-relative paths):

```
kiro-cli agent list                       # safety-reviewer appears as Workspace
kiro-cli chat --agent safety-reviewer     # interactive
kiro-cli chat --v3 --agent safety-reviewer --no-interactive \
  --trust-tools=@ouija-lab,fs_read,read --trust-workspace "Review <what>"
```

`--v3` is needed in non-interactive mode, where the default engine (v2) does
not load v3-format agents. The first full run is in
`.kiro/specs/head-motion/safety-review.md`.

## MCP server: `ouija-lab` (`tools/ouija-lab/`)

Wired up in `.kiro/settings/mcp.json`. It lets Kiro "play" a game with
simulated head movements before a human does. It imports the real head-motion
engine from `skeleton/src/pose` (relative imports, no copy), so the
simulation uses the same calibration, clamping, jerk detection, dwell
selection and edge bands a player gets.

| Tool | Input | Output |
| --- | --- | --- |
| `simulate_game` | Calibration (`safeRange`, `prescription`, `calibrateFromTrace`, or a `recipePath`), `targets`, and a head-angle `trace` (or compact `traceMoves`). | Adopted safe range and conservative choices; per target requested vs. placed angles, clamped axes, dwell fill and selection time; selections; jerk pauses, other pauses, resumes; edge warnings with axis and ghost cue; the full event list. |
| `check_targets` | `safeRange` or `prescription` or `recipePath`, plus `targets`. | Which targets would be clamped (out of reach) and on which axis. No trace needed. |
| `calibrate` | A calibration-walk `trace`, optional `prescription`. | The calibrated safe range, fallback axes, conservative choices. |

All angles are degrees. `recipePath` reads a generated game's `recipe.json`
(`name`, `targets[{id, angles, zoneRadiusDeg}]`, optional `safeRange`,
`prescription`). That schema is an assumption until the forge exists; adjust
`tools/ouija-lab/src/recipe.ts` and `tools/hooks/validate-recipe.mjs` together
when it lands.

Run its tests with `npm test --prefix tools/ouija-lab`. They need
`skeleton/src/pose` present, so run them after the head-motion branch is merged.

## Powers

Powers install per user (`~/.kiro/powers`), not per project, so a clone does not
carry them. Install with `kiro-cli powers install <name>`.

I listed the catalog by trying every name I could find. It has no Vercel or
Netlify power, no docs power, and no testing power. These installed:

| Power | Kept? | Why |
| --- | --- | --- |
| `postman` | Kept | Test the serverless function that holds API keys (`skeleton/server/` or an app's `api/`) once it exists, without the keys touching the client. |
| `neon` | Removed | A Postgres backend. The project has no database; game events are not stored. |
| `datadog`, `dynatrace` | Removed | Production observability for a hackathon game with no backend yet. |
| `figma` | Removed | Art is generated by the `make-art` skill, not designed in Figma. |
| `stripe` | Removed | No payments. |
| `strands` | Removed | An agent SDK. Nothing here builds one. |

For deploying to Vercel there is no power. Use the Vercel CLI or the Vercel
dashboard; keep API keys in the function's environment variables only.
