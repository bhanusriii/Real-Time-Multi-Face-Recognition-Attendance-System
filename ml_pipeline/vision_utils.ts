import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import * as tf from '@tensorflow/tfjs';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import '@tensorflow/tfjs-backend-wasm';
import * as faceapi from '@vladmandic/face-api/dist/face-api.node-wasm.js';

export interface DecodedImage {
  width: number;
  height: number;
  rgb: Uint8Array; // length = width * height * 3
  format: 'jpeg' | 'png';
}

export interface QualityMetrics {
  laplacianVariance: number;
  meanLuminance: number;
  rmsContrast: number;
  isBlurry: boolean;
  isLowLight: boolean;
  isOverExposed: boolean;
}

export interface FaceDetectionOutput {
  box: { x: number; y: number; width: number; height: number };
  score: number;
  landmarks: { x: number; y: number }[];
  eyeRollAngleDeg: number;
  interOcularDistPx: number;
  rawDescriptor: number[];
  l2Embedding: number[];
}

let engineInitialized = false;

export async function initServerVisionEngine(modelDir?: string): Promise<{
  backend: string;
  tfVersion: string;
  faceApiVersion: string;
}> {
  if (!engineInitialized) {
    const wasmDir = path.resolve(process.cwd(), 'node_modules/@tensorflow/tfjs-backend-wasm/dist/') + '/';
    setWasmPaths(wasmDir);
    await tf.setBackend('wasm');
    await tf.ready();

    const resolvedModels = modelDir || path.resolve(process.cwd(), 'public/models');
    await faceapi.nets.ssdMobilenetv1.loadFromDisk(resolvedModels);
    await faceapi.nets.tinyFaceDetector.loadFromDisk(resolvedModels);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(resolvedModels);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(resolvedModels);

    engineInitialized = true;
  }

  return {
    backend: tf.getBackend(),
    tfVersion: tf.version.tfjs || '4.x',
    faceApiVersion: (faceapi as any).version || '1.7.x',
  };
}

export function decodeImageBuffer(buf: Buffer, extHint = '.jpg'): DecodedImage {
  const lower = extHint.toLowerCase();
  // Check magic bytes
  const isJpeg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isPng =
    buf.length > 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47;

  if (isJpeg || (!isPng && (lower === '.jpg' || lower === '.jpeg'))) {
    const raw = jpeg.decode(buf, { useTArray: true, maxMemoryUsageInMB: 512 });
    const rgb = new Uint8Array(raw.width * raw.height * 3);
    for (let i = 0; i < raw.width * raw.height; i++) {
      rgb[i * 3] = raw.data[i * 4];
      rgb[i * 3 + 1] = raw.data[i * 4 + 1];
      rgb[i * 3 + 2] = raw.data[i * 4 + 2];
    }
    return { width: raw.width, height: raw.height, rgb, format: 'jpeg' };
  }

  if (isPng || lower === '.png') {
    const raw = PNG.sync.read(buf);
    const rgb = new Uint8Array(raw.width * raw.height * 3);
    for (let i = 0; i < raw.width * raw.height; i++) {
      rgb[i * 3] = raw.data[i * 4];
      rgb[i * 3 + 1] = raw.data[i * 4 + 1];
      rgb[i * 3 + 2] = raw.data[i * 4 + 2];
    }
    return { width: raw.width, height: raw.height, rgb, format: 'png' };
  }

  throw new Error('Unsupported or corrupted image header (expected JPEG or PNG)');
}

export function encodeJpegBuffer(rgb: Uint8Array, width: number, height: number, quality = 92): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rgb[i * 3];
    rgba[i * 4 + 1] = rgb[i * 3 + 1];
    rgba[i * 4 + 2] = rgb[i * 3 + 2];
    rgba[i * 4 + 3] = 255;
  }
  const encoded = jpeg.encode({ data: rgba, width, height }, quality);
  return Buffer.from(encoded.data);
}

export function computeSha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 64-bit Difference Perceptual Hash (dHash) via 9x8 area-averaged grayscale grid
 */
export function computeDHash64(rgb: Uint8Array, width: number, height: number): string {
  const cols = 9;
  const rows = 8;
  const grid = new Float64Array(cols * rows);

  for (let r = 0; r < rows; r++) {
    const y0 = Math.floor((r * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * height) / rows));
    for (let c = 0; c < cols; c++) {
      const x0 = Math.floor((c * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * width) / cols));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 3;
          sum += 0.299 * rgb[idx] + 0.587 * rgb[idx + 1] + 0.114 * rgb[idx + 2];
          count++;
        }
      }
      grid[r * cols + c] = sum / Math.max(1, count);
    }
  }

  let bits = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols - 1; c++) {
      bits += grid[r * cols + c] < grid[r * cols + c + 1] ? '1' : '0';
    }
  }
  return bits; // 64-char bitstring
}

export function hammingDistanceBits(a: string, b: string): number {
  let dist = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

/**
 * Computes Laplacian Variance (focus/blur), Mean Luminance, and RMS Contrast
 */
export function computeImageQualityMetrics(
  rgb: Uint8Array,
  width: number,
  height: number,
  blurThreshold = 35.0
): QualityMetrics {
  const n = width * height;
  const gray = new Float64Array(n);
  let sumLum = 0;

  for (let i = 0; i < n; i++) {
    const y = 0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2];
    gray[i] = y;
    sumLum += y;
  }

  const meanLuminance = sumLum / Math.max(1, n);
  let sumSqContrast = 0;
  for (let i = 0; i < n; i++) {
    const d = gray[i] - meanLuminance;
    sumSqContrast += d * d;
  }
  const rmsContrast = Math.sqrt(sumSqContrast / Math.max(1, n));

  // 3x3 Laplacian [[0,1,0],[1,-4,1],[0,1,0]] on interior pixels
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      const lap =
        gray[idx - width] +
        gray[idx + width] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const laplacianVariance = lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 0;

  return {
    laplacianVariance: Math.round(laplacianVariance * 100) / 100,
    meanLuminance: Math.round(meanLuminance * 100) / 100,
    rmsContrast: Math.round(rmsContrast * 100) / 100,
    isBlurry: laplacianVariance < blurThreshold,
    isLowLight: meanLuminance < 40,
    isOverExposed: meanLuminance > 235,
  };
}

export function l2Normalize(vec: number[] | Float32Array): number[] {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) {
    sq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sq);
  if (norm === 0) return Array.from(vec);
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function cosineSimilarityVec(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    ma += a[i] * a[i];
    mb += b[i] * b[i];
  }
  const denom = Math.sqrt(ma) * Math.sqrt(mb);
  return denom === 0 ? 0 : dot / denom;
}

export function euclideanDistanceVec(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * Computes eye centroids & roll angle from 68-point landmarks
 */
export function computeEyeGeometry(landmarks: { x: number; y: number }[]): {
  leftEye: { x: number; y: number };
  rightEye: { x: number; y: number };
  rollAngleDeg: number;
  interOcularDistPx: number;
} {
  // Left eye: 36..41, Right eye: 42..47
  let lx = 0, ly = 0;
  for (let i = 36; i <= 41; i++) {
    lx += landmarks[i].x;
    ly += landmarks[i].y;
  }
  lx /= 6;
  ly /= 6;

  let rx = 0, ry = 0;
  for (let i = 42; i <= 47; i++) {
    rx += landmarks[i].x;
    ry += landmarks[i].y;
  }
  rx /= 6;
  ry /= 6;

  const dx = rx - lx;
  const dy = ry - ly;
  const rollAngleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const interOcularDistPx = Math.sqrt(dx * dx + dy * dy);

  return {
    leftEye: { x: lx, y: ly },
    rightEye: { x: rx, y: ry },
    rollAngleDeg: Math.round(rollAngleDeg * 100) / 100,
    interOcularDistPx: Math.round(interOcularDistPx * 100) / 100,
  };
}

/**
 * Aligns face horizontally using eye landmarks, crops with margin, and resizes to targetSize x targetSize
 */
export function alignAndCropFaceRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  box: { x: number; y: number; width: number; height: number },
  landmarks: { x: number; y: number }[],
  targetSize = 160,
  marginRatio = 0.18
): { alignedRgb: Uint8Array; normalizedFloat: Float32Array; rollAngleDeg: number } {
  const { leftEye, rightEye, rollAngleDeg } = computeEyeGeometry(landmarks);
  const eyeMidX = (leftEye.x + rightEye.x) / 2;
  const eyeMidY = (leftEye.y + rightEye.y) / 2;

  // Rotate by -rollAngle to make eyes horizontal
  const rad = (-rollAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(-rad); // inverse map from target to source uses +rollAngle
  const sinA = Math.sin(-rad);

  const boxCx = box.x + box.width / 2;
  const boxCy = box.y + box.height / 2;
  const side = Math.max(box.width, box.height) * (1 + 2 * marginRatio);
  const halfSide = side / 2;

  const alignedRgb = new Uint8Array(targetSize * targetSize * 3);
  const normalizedFloat = new Float32Array(targetSize * targetSize * 3);

  for (let ty = 0; ty < targetSize; ty++) {
    const relY = ((ty + 0.5) / targetSize) * side - halfSide + (boxCy - eyeMidY);
    for (let tx = 0; tx < targetSize; tx++) {
      const relX = ((tx + 0.5) / targetSize) * side - halfSide + (boxCx - eyeMidX);

      // Inverse rotation back to original image coordinates
      const sx = eyeMidX + relX * cosA - relY * sinA;
      const sy = eyeMidY + relX * sinA + relY * cosA;

      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const outIdx = (ty * targetSize + tx) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const v00 = rgb[(y0 * width + x0) * 3 + ch];
        const v10 = rgb[(y0 * width + x1) * 3 + ch];
        const v01 = rgb[(y1 * width + x0) * 3 + ch];
        const v11 = rgb[(y1 * width + x1) * 3 + ch];
        const val =
          v00 * (1 - fx) * (1 - fy) +
          v10 * fx * (1 - fy) +
          v01 * (1 - fx) * fy +
          v11 * fx * fy;
        const clamped = Math.max(0, Math.min(255, Math.round(val)));
        alignedRgb[outIdx + ch] = clamped;
        // Standard [-1, 1] FaceNet normalization: (x - 127.5) / 128.0
        normalizedFloat[outIdx + ch] = (clamped - 127.5) / 128.0;
      }
    }
  }

  return { alignedRgb, normalizedFloat, rollAngleDeg };
}

/**
 * Runs multi-face detection + 68-landmark alignment + 128-D L2-normalized embedding extraction
 */
export async function detectAndExtractFacesRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  minConfidence = 0.45
): Promise<{ faces: FaceDetectionOutput[]; latencyMs: number }> {
  await initServerVisionEngine();
  const t0 = performance.now();

  const int32Rgb = new Int32Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) int32Rgb[i] = rgb[i];

  const tensor = tf.tensor3d(int32Rgb, [height, width, 3], 'int32');
  try {
    const ssdOpts = new faceapi.SsdMobilenetv1Options({ minConfidence, maxResults: 50 });
    let detections = await faceapi
      .detectAllFaces(tensor as any, ssdOpts)
      .withFaceLandmarks()
      .withFaceDescriptors();

    // Fallback to TinyFaceDetector if SSD finds 0 on small crops
    if (detections.length === 0) {
      const tinyOpts = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: minConfidence });
      detections = await faceapi
        .detectAllFaces(tensor as any, tinyOpts)
        .withFaceLandmarks()
        .withFaceDescriptors();
    }

    const faces: FaceDetectionOutput[] = detections.map(d => {
      const pts = d.landmarks.positions.map(p => ({ x: p.x, y: p.y }));
      const eyeGeom = computeEyeGeometry(pts);
      const rawArr = Array.from(d.descriptor);
      const l2Emb = l2Normalize(rawArr);

      return {
        box: {
          x: Math.max(0, Math.round(d.detection.box.x)),
          y: Math.max(0, Math.round(d.detection.box.y)),
          width: Math.round(d.detection.box.width),
          height: Math.round(d.detection.box.height),
        },
        score: Math.round(d.detection.score * 10000) / 10000,
        landmarks: pts,
        eyeRollAngleDeg: eyeGeom.rollAngleDeg,
        interOcularDistPx: eyeGeom.interOcularDistPx,
        rawDescriptor: rawArr,
        l2Embedding: l2Emb,
      };
    });

    const latencyMs = Math.round((performance.now() - t0) * 100) / 100;
    return { faces, latencyMs };
  } finally {
    tensor.dispose();
  }
}

/**
 * Image transformation utilities for multi-condition & multi-face stress evaluation (Section 7)
 */
export function adjustBrightnessContrast(
  rgb: Uint8Array,
  alpha = 1.0,
  beta = 0
): Uint8Array {
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < rgb.length; i++) {
    out[i] = Math.max(0, Math.min(255, Math.round(rgb[i] * alpha + beta)));
  }
  return out;
}

export function rotateImageRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  angleDeg: number
): { rgb: Uint8Array; width: number; height: number } {
  const out = new Uint8Array(width * height * 3);
  const cx = width / 2;
  const cy = height / 2;
  const rad = (-angleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.round(cx + (x - cx) * cosA - (y - cy) * sinA);
      const sy = Math.round(cy + (x - cx) * sinA + (y - cy) * cosA);
      const dst = (y * width + x) * 3;
      if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
        const src = (sy * width + sx) * 3;
        out[dst] = rgb[src];
        out[dst + 1] = rgb[src + 1];
        out[dst + 2] = rgb[src + 2];
      } else {
        out[dst] = 240;
        out[dst + 1] = 240;
        out[dst + 2] = 240;
      }
    }
  }
  return { rgb: out, width, height };
}

export function resizeImageRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  newWidth: number,
  newHeight: number
): { rgb: Uint8Array; width: number; height: number } {
  const out = new Uint8Array(newWidth * newHeight * 3);
  for (let y = 0; y < newHeight; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / newHeight));
    for (let x = 0; x < newWidth; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / newWidth));
      const dst = (y * newWidth + x) * 3;
      const src = (sy * width + sx) * 3;
      out[dst] = rgb[src];
      out[dst + 1] = rgb[src + 1];
      out[dst + 2] = rgb[src + 2];
    }
  }
  return { rgb: out, width: newWidth, height: newHeight };
}

export function boxBlurRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  radius = 3
): Uint8Array {
  const out = new Uint8Array(rgb.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const idx = (ny * width + nx) * 3;
          r += rgb[idx];
          g += rgb[idx + 1];
          b += rgb[idx + 2];
          c++;
        }
      }
      const dst = (y * width + x) * 3;
      out[dst] = Math.round(r / c);
      out[dst + 1] = Math.round(g / c);
      out[dst + 2] = Math.round(b / c);
    }
  }
  return out;
}

export function applyPartialOcclusionRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  box: { x: number; y: number; width: number; height: number }
): Uint8Array {
  const out = new Uint8Array(rgb);
  // Mask lower 32% of detected face bounding box (chin/mouth occlusion like mask/hand)
  const yStart = Math.max(0, Math.floor(box.y + box.height * 0.68));
  const yEnd = Math.min(height, Math.floor(box.y + box.height * 0.98));
  const xStart = Math.max(0, Math.floor(box.x + box.width * 0.15));
  const xEnd = Math.min(width, Math.floor(box.x + box.width * 0.85));

  for (let y = yStart; y < yEnd; y++) {
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * width + x) * 3;
      out[idx] = 60;
      out[idx + 1] = 75;
      out[idx + 2] = 95;
    }
  }
  return out;
}

/**
 * Stitches multiple real images side-by-side / in a grid to create a multi-face test frame
 */
export function stitchMultiFaceScene(
  tiles: { rgb: Uint8Array; width: number; height: number }[],
  cols = 3,
  tileW = 240,
  tileH = 200,
  padding = 16
): { rgb: Uint8Array; width: number; height: number } {
  const rows = Math.ceil(tiles.length / cols);
  const canvasW = cols * tileW + (cols + 1) * padding;
  const canvasH = rows * tileH + (rows + 1) * padding;
  const canvas = new Uint8Array(canvasW * canvasH * 3).fill(245);

  tiles.forEach((tile, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const resized = resizeImageRgb(tile.rgb, tile.width, tile.height, tileW, tileH);
    const ox = padding + c * (tileW + padding);
    const oy = padding + r * (tileH + padding);

    for (let y = 0; y < tileH; y++) {
      for (let x = 0; x < tileW; x++) {
        const dst = ((oy + y) * canvasW + (ox + x)) * 3;
        const src = (y * tileW + x) * 3;
        canvas[dst] = resized.rgb[src];
        canvas[dst + 1] = resized.rgb[src + 1];
        canvas[dst + 2] = resized.rgb[src + 2];
      }
    }
  });

  return { rgb: canvas, width: canvasW, height: canvasH };
}
