/**
 * MediaPipe browser adapter — the ONLY file that touches
 * getUserMedia or @mediapipe/tasks-vision. Camera frames stay inside
 * this closure; only derived, non-identifying values (angles in
 * degrees, faceSpread, reliable) cross the PoseSource port. Nothing
 * is uploaded, logged, or stored.
 *
 * Angle extraction (landmark indices are MediaPipe FaceMesh ones):
 *   - roll: eye-line tilt, atan2(rightEye.y - leftEye.y, dx)
 *   - yaw: nose x offset from the eye midpoint, normalized by the
 *     interocular distance, scaled to degrees
 *   - pitch: nose y offset below the eye line, normalized by the
 *     interocular distance, de-biased, scaled to degrees
 * Sign conventions follow skeleton/src/angles.ts (right-hand rule);
 * the pixel→degree constants below are calibration data, not a
 * redefinition of the conventions.
 */

import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from "@mediapipe/tasks-vision";
import type { PoseSource } from "../pose-source.js";
import type { PoseSample } from "../types.js";

// MediaPipe FaceMesh landmark indices.
const LM_LEFT_EYE = 33;
const LM_RIGHT_EYE = 263;
const LM_NOSE_TIP = 1;
const LM_CHIN = 152;
const LM_FOREHEAD = 10;

/** Normalized-landmark geometry helpers (pure, exported for tests). */
export interface Landmark {
  readonly x: number;
  readonly y: number;
}

export interface FaceGeometry {
  readonly angles: { yaw: number; pitch: number; roll: number };
  readonly faceSpread: number;
}

const YAW_SCALE = 120; // deg per (noseOffset/interocular)
const PITCH_SCALE = 150;
const PITCH_BIAS = 0.35; // rest pose: nose sits ~0.35 interoculars below the eye line

export function geometryFromLandmarks(
  lm: ReadonlyArray<Landmark>,
  frameWidth: number,
): FaceGeometry | null {
  const left = lm[LM_LEFT_EYE];
  const right = lm[LM_RIGHT_EYE];
  const nose = lm[LM_NOSE_TIP];
  const chin = lm[LM_CHIN];
  const forehead = lm[LM_FOREHEAD];
  if (!left || !right || !nose || !chin || !forehead) return null;

  const dx = right.x - left.x;
  const dy = right.y - left.y;
  const interocular = Math.hypot(dx, dy);
  if (interocular < 1e-6) return null;

  // The camera image is not mirrored: the player's right eye (landmark 33)
  // sits on the image's left. Turning or tilting toward the player's right
  // therefore moves landmarks toward the image's left, so the image-space
  // measures are negated to match angles.ts (positive yaw = turn right,
  // positive roll = tilt toward the right shoulder).
  // roll: eye-line tilt.
  const roll = -(Math.atan2(dy, dx) * 180) / Math.PI;

  // yaw: nose offset from the eye midpoint along the eye line's normal
  // (horizontal in a level face), normalized by interocular distance.
  const midX = (left.x + right.x) / 2;
  const yaw = clamp90(-((nose.x - midX) / interocular) * YAW_SCALE);

  // pitch: nose drop below the eye line relative to the rest pose
  // (drop < bias means the nose rode up → chin up → positive pitch).
  const midY = (left.y + right.y) / 2;
  const drop = (nose.y - midY) / interocular;
  const pitch = clamp90((PITCH_BIAS - drop) * PITCH_SCALE);

  // Face spread: interocular distance as a fraction of frame width
  // (landmarks are normalized to [0,1], so the ratio is already that).
  const faceSpread = Math.abs(interocular);
  void frameWidth;
  return { angles: { yaw, pitch, roll }, faceSpread };
}

function clamp90(v: number): number {
  return Math.min(90, Math.max(-90, v));
}

export interface MediaPipePoseSourceOptions {
  /** Absolute or CDN URL of the face_landmarker.task model. */
  readonly modelAssetPath: string;
  /** wasm root; defaults to the jsDelivr CDN for the installed version. */
  readonly wasmRoot?: string;
  readonly onDenied?: (err: Error) => void;
}

export class MediaPipePoseSource implements PoseSource {
  private landmarker: FaceLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private raf = 0;
  private latestSample: PoseSample | null = null;
  private listeners = new Set<(s: PoseSample) => void>();
  private lastVideoTime = -1;

  constructor(private readonly opts: MediaPipePoseSourceOptions) {}

  async start(): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
    });
    const video = document.createElement("video");
    video.srcObject = this.stream;
    video.muted = true;
    await video.play();
    this.video = video;

    const fileset = await FilesetResolver.forVisionTasks(
      this.opts.wasmRoot ??
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm",
    );
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: this.opts.modelAssetPath, delegate: "GPU" },
      runningMode: "VIDEO",
      numFaces: 1,
    });

    const loop = (): void => {
      if (!this.landmarker || !this.video || this.video.readyState < 2) {
        this.raf = requestAnimationFrame(loop);
        return;
      }
      if (this.video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = this.video.currentTime;
        const result = this.landmarker.detectForVideo(this.video, performance.now());
        const sample = this.toSample(result, this.video.videoWidth || 640);
        this.latestSample = sample;
        for (const l of [...this.listeners]) l(sample);
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private toSample(result: FaceLandmarkerResult, frameWidth: number): PoseSample {
    const faces = result.faceLandmarks;
    const t = performance.now();
    if (!faces || faces.length === 0) {
      // No face: keep angles but mark unreliable; the watchdog pauses.
      const prev = this.latestSample;
      return {
        t,
        angles: prev?.angles ?? { yaw: 0, pitch: 0, roll: 0 },
        faceSpread: null,
        reliable: false,
      };
    }
    const geo = geometryFromLandmarks(faces[0]!, frameWidth);
    if (geo === null) {
      return { t, angles: { yaw: 0, pitch: 0, roll: 0 }, faceSpread: null, reliable: false };
    }
    return { t, angles: geo.angles, faceSpread: geo.faceSpread, reliable: true };
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.landmarker?.close();
    this.landmarker = null;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.video = null;
  }

  latest(): PoseSample | null {
    return this.latestSample;
  }

  onSample(cb: (s: PoseSample) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
