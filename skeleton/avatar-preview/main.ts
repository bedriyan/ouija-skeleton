/**
 * Preview page for the head avatar. Self-contained: sliders, or the webcam
 * through the existing MediaPipe pose source when it is present on this branch.
 */
import type { HeadAngles, SafeRange } from "../src/angles.js";
import { HeadAvatar } from "../src/avatar/head-avatar.js";

const RANGE: SafeRange = { minYaw: -40, maxYaw: 40, minPitch: -25, maxPitch: 25, minRoll: -20, maxRoll: 20 };

function el<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found as T;
}

const avatar = new HeadAvatar(el("corner"), { size: 190, range: RANGE });
avatar.start();

const axes = ["yaw", "pitch", "roll"] as const;
const sliders = Object.fromEntries(axes.map((a) => [a, el<HTMLInputElement>(a)])) as Record<(typeof axes)[number], HTMLInputElement>;

function show(angles: HeadAngles): void {
  for (const a of axes) {
    sliders[a].value = String(angles[a]);
    el(`${a}-out`).textContent = `${Math.round(angles[a])}°`;
  }
}

function fromSliders(): HeadAngles {
  return { yaw: Number(sliders.yaw.value), pitch: Number(sliders.pitch.value), roll: Number(sliders.roll.value) };
}

for (const a of axes) {
  sliders[a].addEventListener("input", () => {
    const angles = fromSliders();
    show(angles);
    avatar.setPose(angles);
  });
}
el("center").addEventListener("click", () => {
  const zero = { yaw: 0, pitch: 0, roll: 0 };
  show(zero);
  avatar.setPose(zero);
});

el<HTMLInputElement>("show-range").addEventListener("change", (e) => avatar.setRange((e.target as HTMLInputElement).checked ? RANGE : null));
el<HTMLInputElement>("size").addEventListener("input", (e) => {
  const px = Number((e.target as HTMLInputElement).value);
  avatar.setSize(px);
  el("size-out").textContent = `${px}px`;
});
el<HTMLSelectElement>("motion").addEventListener("change", (e) => {
  const v = (e.target as HTMLSelectElement).value;
  avatar.setReducedMotion(v === "on" ? true : v === "off" ? false : "auto");
});

// Webcam: loaded only if the head-motion code is on this branch. A glob that matches nothing is just empty.
interface PoseSample {
  readonly angles: HeadAngles;
  readonly reliable: boolean;
}
interface CameraSource {
  start(): Promise<void>;
  stop(): void;
  onSample(cb: (s: PoseSample) => void): () => void;
}
interface CameraModule {
  MediaPipePoseSource: new (opts: { modelAssetPath: string; wasmRoot: string }) => CameraSource;
}
const cameraModules = import.meta.glob<CameraModule>("../src/pose/browser/mediapipe-pose-source.ts");
const loadCamera = Object.values(cameraModules)[0];

const useCamera = el<HTMLInputElement>("use-camera");
const setNeutral = el<HTMLButtonElement>("set-neutral");
const status = el("status");
const manual = el<HTMLFieldSetElement>("manual");

let source: CameraSource | null = null;
let unsubscribe: (() => void) | null = null;
let offset: HeadAngles = { yaw: 0, pitch: 0, roll: 0 };
let lastRaw: HeadAngles | null = null;

function stopCamera(): void {
  unsubscribe?.();
  source?.stop();
  source = null;
  unsubscribe = null;
  lastRaw = null;
  offset = { yaw: 0, pitch: 0, roll: 0 };
  setNeutral.disabled = true;
  manual.disabled = false;
  avatar.setPose(fromSliders());
}

if (!loadCamera) {
  useCamera.disabled = true;
  status.textContent = "The head-motion code is not on this branch yet, so the webcam option turns on after the merge.";
}

useCamera.addEventListener("change", async () => {
  if (!useCamera.checked) {
    stopCamera();
    status.textContent = "";
    return;
  }
  if (!loadCamera) return;
  status.textContent = "Starting the camera…";
  try {
    const { MediaPipePoseSource } = await loadCamera();
    const cam = new MediaPipePoseSource({
      modelAssetPath: new URL("face_landmarker.task", location.href).href,
      wasmRoot: new URL("mediapipe/wasm", location.href).href,
    });
    await cam.start();
    if (!useCamera.checked) {
      cam.stop();
      return;
    }
    source = cam;
    manual.disabled = true;
    setNeutral.disabled = false;
    status.textContent = "Camera on. Sit comfortably facing the screen and press the button to set your neutral.";
    unsubscribe = cam.onSample((s) => {
      if (!s.reliable) {
        avatar.setTracking(false);
        status.textContent = "No clear view of the head right now, so the avatar is holding still.";
        return;
      }
      lastRaw = s.angles;
      const angles = {
        yaw: s.angles.yaw - offset.yaw,
        pitch: s.angles.pitch - offset.pitch,
        roll: s.angles.roll - offset.roll,
      };
      avatar.setPose(angles);
      show(angles);
    });
  } catch (err) {
    useCamera.checked = false;
    stopCamera();
    status.textContent = err instanceof Error && err.name === "NotAllowedError" ? "The camera was not allowed. The sliders still work." : "The camera could not start. The sliders still work.";
  }
});

setNeutral.addEventListener("click", () => {
  if (lastRaw) offset = { ...lastRaw };
});

addEventListener("pagehide", () => {
  stopCamera();
  avatar.dispose();
});
