# Third-party notices

Software by others that ships in the player (`skeleton/player/`) build.

## thinking-orbs 0.3.2 (MIT)

- From Libraries.dev by Jakub Antalik: <https://github.com/Jakubantalik/Libraries.dev>
  (`packages/thinking-orbs`), npm package `thinking-orbs`.
- Used for the small amber orb shown while the player waits: the camera
  starting, the warm-up learning the range, and the pause before the next
  question (`skeleton/player/orb.ts`).
- Only the framework-free `thinking-orbs/engine` entry is imported (frame
  geometry and a 2D-canvas painter). The React component is not used, and no
  React code is in the bundle. npm still installs `react` because the package
  declares it as a peer dependency.
- Only the MIT libraries from Libraries.dev are used. Nothing under the
  Libraries.dev Model License (the models and their kits, such as MagnetKit or
  the Mood recognition kit) is used or included.

```
MIT License

Copyright (c) 2026 Jakub Antalik

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## @mediapipe/tasks-vision 1.3.0 and the Face Landmarker model (Apache-2.0)

- Google MediaPipe: <https://github.com/google-ai-edge/mediapipe>. The wasm
  runtime (copied from the npm package into the build) and
  `face_landmarker.task` (in `skeleton/player/public/mediapipe/`) run head-pose
  estimation in the browser. Camera frames never leave the device.
- Licensed under the Apache License, Version 2.0:
  <https://www.apache.org/licenses/LICENSE-2.0>. The full text ships with the
  package in `node_modules/@mediapipe/tasks-vision/LICENSE`.

## Considered and not used

- **border-beam** (MIT, Libraries.dev). Its only entry is a React component
  (it imports `react` and `react/jsx-runtime` and needs `react-dom`), and the
  player does not use React. The amber line that runs around the answer you
  are holding is the player's own CSS instead.
