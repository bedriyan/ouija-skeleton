// Dev harness entry for `npm run dev` inside skeleton/.
// Wires the head-motion engine to the webcam and prints events as text.
// Entertainment only: this is not a medical device, and a
// physiotherapist's prescription and judgment always come first.
import { HeadMotionEngine } from "./pose/head-motion.js";
import { MediaPipePoseSource } from "./pose/browser/mediapipe-pose-source.js";

const log = document.createElement("pre");
const pauseBtn = document.createElement("button");
pauseBtn.textContent = "Pause";
const note = document.createElement("p");
note.textContent =
  "Entertainment that can complement a physiotherapist's program. Their prescription and judgment always come first. Camera frames never leave this device.";
document.body.append(note, pauseBtn, log);

const pose = new MediaPipePoseSource({
  modelAssetPath:
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
});
const engine = new HeadMotionEngine({ pose });
engine.on((e) => {
  log.textContent = `${JSON.stringify(e)}\n${log.textContent ?? ""}`.slice(0, 4000);
});

let paused = false;
pauseBtn.onclick = () => {
  paused = !paused;
  if (paused) engine.pause();
  else engine.resume();
  pauseBtn.textContent = paused ? "Resume" : "Pause";
};

engine.startCalibration();
void engine.start();
// Ghost prompt stub: finish calibration after 20 s of gentle left/right/up/down.
setTimeout(() => engine.finishCalibration(), 20000);
