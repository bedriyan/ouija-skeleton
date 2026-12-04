---
inclusion: manual
---

# Demo screenshots (run with `/demo-screenshots`)

Same workflow as the `demo-screenshots` hook in
`.kiro/hooks/demo-screenshots.json`. The IDE cannot create or run Manual
hooks, so this file gives the IDE a slash command for it.

Take screenshots of the running app for the README and the Devpost gallery.

1. Ask which game (default: the demo and every folder under `apps/` that has
   a `recipe.json`).
2. Start the player once in the background (`npm run player`; Vite prints the
   URL, usually `http://localhost:5173`) and wait until it answers. Open each
   game with `?game=<name>`.
3. Capture the title or calibration screen, a question screen, and an
   edge-warning moment, using headless Chromium with a **fake camera** so no
   real person's face is ever captured. `npx playwright screenshot --browser
   chromium --viewport-size=1280,720 --wait-for-timeout=3000 <url> <file>` works
   for static scenes. For the camera flags
   (`--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`) use a
   small throwaway script and delete it afterwards.
4. Save into `docs/screenshots/` as `<game>-<scene>.png`.
5. **Do not open, view, or preview the image files.** Confirm they exist and
   report their sizes.
6. Stop the dev server you started.
7. List the files and suggest README image lines with plain alt text that
   describes each scene. Never describe the game as treating or assessing
   anything; it is entertainment.
