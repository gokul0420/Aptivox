"use client";

import type { FaceLandmarker, FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type { ObjectDetection } from "@tensorflow-models/coco-ssd";
import { encode as encodeBlurhash } from "blurhash";
import type { ProctorConfig } from "@/types/config";

let facePromise: Promise<FaceLandmarker> | null = null;
let cocoPromise: Promise<ObjectDetection> | null = null;

/** Loads the MediaPipe face landmarker once. Falls back to the CPU delegate when WebGL is unavailable. */
export function loadFaceLandmarker(cfg: ProctorConfig): Promise<FaceLandmarker> {
  facePromise ??= (async () => {
    const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
    const fileset = await FilesetResolver.forVisionTasks(cfg.mediapipe_wasm_url);
    const options = (delegate: "GPU" | "CPU") => ({
      baseOptions: { modelAssetPath: cfg.face_model_url, delegate },
      runningMode: "VIDEO" as const,
      numFaces: 3,
      minFaceDetectionConfidence: cfg.face_min_confidence,
      minFacePresenceConfidence: cfg.face_min_confidence,
      minTrackingConfidence: 0.5,
      outputFacialTransformationMatrixes: true,
    });
    try {
      return await FaceLandmarker.createFromOptions(fileset, options("GPU"));
    } catch {
      return FaceLandmarker.createFromOptions(fileset, options("CPU"));
    }
  })();
  facePromise.catch(() => {
    facePromise = null;
  });
  return facePromise;
}

export function loadObjectDetector(cfg: ProctorConfig): Promise<ObjectDetection> {
  cocoPromise ??= (async () => {
    const tf = await import("@tensorflow/tfjs");
    await tf.ready();
    const coco = await import("@tensorflow-models/coco-ssd");
    return coco.load({ base: cfg.coco_base });
  })();
  cocoPromise.catch(() => {
    cocoPromise = null;
  });
  return cocoPromise;
}

/** Yaw and pitch in degrees from MediaPipe's column-major facial transformation matrix. */
export function headPose(m: ArrayLike<number>): { yaw: number; pitch: number } {
  const r = (row: number, col: number) => m[col * 4 + row];
  const deg = 180 / Math.PI;
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r(2, 0)))) * deg;
  const pitch = Math.atan2(r(2, 1), r(2, 2)) * deg;
  return { yaw, pitch };
}

export interface FaceReading {
  faces: number;
  yaw: number | null;
  pitch: number | null;
}

export function readFaces(res: FaceLandmarkerResult): FaceReading {
  const faces = res.faceLandmarks?.length ?? 0;
  const matrix = res.facialTransformationMatrixes?.[0]?.data;
  if (faces >= 1 && matrix) {
    const { yaw, pitch } = headPose(matrix);
    return { faces, yaw, pitch };
  }
  return { faces, yaw: null, pitch: null };
}

/** Counts faces over a few frames and keeps the most common answer, to steady the pre-test check. */
export async function sampleFaces(video: HTMLVideoElement, cfg: ProctorConfig, frames = 8): Promise<FaceReading> {
  const lm = await loadFaceLandmarker(cfg);
  const counts = new Map<number, FaceReading>();
  const tally = new Map<number, number>();
  for (let i = 0; i < frames; i++) {
    await new Promise((r) => setTimeout(r, 120));
    if (video.readyState < 2) continue;
    const reading = readFaces(lm.detectForVideo(video, performance.now()));
    counts.set(reading.faces, reading);
    tally.set(reading.faces, (tally.get(reading.faces) ?? 0) + 1);
  }
  const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? counts.get(best[0])! : { faces: 0, yaw: null, pitch: null };
}

function frame(video: HTMLVideoElement, w: number, h: number): ImageData | null {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || video.readyState < 2) return null;
  ctx.drawImage(video, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Share of pixels on a strong edge (Sobel), a proxy for a busy background, plus mean brightness. */
export function backgroundStats(video: HTMLVideoElement): { density: number; brightness: number } | null {
  const w = 160;
  const h = 120;
  const img = frame(video, w, h);
  if (!img) return null;
  const g = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) {
    const v = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
    g[i] = v;
    sum += v;
  }
  let edges = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = -g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1] + g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1];
      const gy = -g[i - w - 1] - 2 * g[i - w] - g[i - w + 1] + g[i + w - 1] + 2 * g[i + w] + g[i + w + 1];
      if (Math.hypot(gx, gy) > 160) edges++;
    }
  }
  return { density: edges / ((w - 2) * (h - 2)), brightness: sum / (w * h) };
}

/** JPEG snapshot under the size cap, plus a BlurHash placeholder for instant thumbnails. */
export async function snapshot(video: HTMLVideoElement, maxKb: number): Promise<{ blob: Blob; blurhash: string } | null> {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext("2d");
  if (!ctx || video.readyState < 2) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  let blob: Blob | null = null;
  for (const q of [0.8, 0.65, 0.5, 0.35, 0.2]) {
    blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
    if (blob && blob.size <= maxKb * 1024) break;
  }
  if (!blob) return null;
  const small = frame(video, 32, 24);
  const blurhash = small ? encodeBlurhash(small.data, 32, 24, 4, 3) : "";
  return { blob, blurhash };
}
