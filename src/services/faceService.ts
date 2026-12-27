import * as faceapi from '@vladmandic/face-api';

let modelsLoaded = false;
let modelLoadingPromise: Promise<void> | null = null;

export async function loadFaceModels(): Promise<void> {
  if (modelsLoaded) return;
  if (modelLoadingPromise) return modelLoadingPromise;

  modelLoadingPromise = (async () => {
    try {
      const MODEL_URL = '/models';
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
      ]);
      modelsLoaded = true;
      console.log('[FaceEngine] Models loaded successfully from /models');
    } catch (err) {
      console.error('[FaceEngine] Failed to load models:', err);
      throw err;
    } finally {
      modelLoadingPromise = null;
    }
  })();

  return modelLoadingPromise;
}

export function areModelsLoaded(): boolean {
  return modelsLoaded;
}

export interface DetectedFace {
  box: { x: number; y: number; width: number; height: number };
  embedding: number[];
  score: number;
}

export function l2NormalizeDescriptor(vec: Float32Array | number[]): number[] {
  const arr = Array.from(vec);
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) {
    sumSq += arr[i] * arr[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return arr;
  return arr.map(v => v / norm);
}

/**
 * Detects all faces in an HTML image, video, or canvas element and computes L2-normalized 128-D embeddings.
 */
export async function detectAllFaces(
  input: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
): Promise<DetectedFace[]> {
  await loadFaceModels();

  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 416,
    scoreThreshold: 0.45,
  });

  const detections = await faceapi
    .detectAllFaces(input, options)
    .withFaceLandmarks()
    .withFaceDescriptors();

  return detections.map(d => ({
    box: {
      x: Math.round(d.detection.box.x),
      y: Math.round(d.detection.box.y),
      width: Math.round(d.detection.box.width),
      height: Math.round(d.detection.box.height),
    },
    embedding: l2NormalizeDescriptor(d.descriptor),
    score: Math.round(d.detection.score * 100) / 100,
  }));
}

/**
 * Detects a single face (for student registration) and returns L2-normalized 128-D embedding.
 */
export async function detectSingleFace(
  input: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement
): Promise<DetectedFace | null> {
  await loadFaceModels();

  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 416,
    scoreThreshold: 0.45,
  });

  const detection = await faceapi
    .detectSingleFace(input, options)
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection) return null;

  return {
    box: {
      x: Math.round(detection.detection.box.x),
      y: Math.round(detection.detection.box.y),
      width: Math.round(detection.detection.box.width),
      height: Math.round(detection.detection.box.height),
    },
    embedding: l2NormalizeDescriptor(detection.descriptor),
    score: Math.round(detection.detection.score * 100) / 100,
  };
}

/**
 * Draws bounding boxes and student labels on a canvas over video/image
 */
export function drawDetections(
  canvas: HTMLCanvasElement,
  results: {
    box?: { x: number; y: number; width: number; height: number };
    name: string;
    roll_number?: string;
    confidence: number;
    similarity?: number;
    status?: string;
    is_recognized: boolean;
  }[],
  width: number,
  height: number
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  canvas.width = width;
  canvas.height = height;
  ctx.clearRect(0, 0, width, height);

  results.forEach(res => {
    if (!res.box) return;
    const { x, y, width: bw, height: bh } = res.box;
    const simScore = res.similarity !== undefined ? res.similarity : res.confidence;

    let strokeColor = '#EF4444'; // Red for rejected / Unknown
    let tagBgColor = 'rgba(220, 38, 38, 0.92)';
    let label = `Unknown (${(simScore * 100).toFixed(1)}%)`;

    if (res.status === 'LOCATION_BLOCKED') {
      strokeColor = '#D97706'; // Amber for geofence-blocked preview
      tagBgColor = 'rgba(180, 83, 9, 0.92)';
      label = `${res.name} • Geofence Blocked (Not Marked)`;
    } else if (res.status === 'ALREADY_MARKED') {
      strokeColor = '#F59E0B'; // Amber
      tagBgColor = 'rgba(217, 119, 6, 0.92)';
      label = `${res.name} (${res.roll_number || ''}) • Marked`;
    } else if (res.status === 'MARKED_PRESENT' || res.is_recognized) {
      strokeColor = '#10B981'; // Green
      tagBgColor = 'rgba(16, 185, 129, 0.92)';
      label = `${res.name} (${res.roll_number || ''}) • ${(simScore * 100).toFixed(1)}%`;
    }

    // Draw bounding box
    ctx.lineWidth = 3;
    ctx.strokeStyle = strokeColor;
    ctx.strokeRect(x, y, bw, bh);

    // Corner accents
    const cornerLen = Math.min(16, bw / 4);
    ctx.lineWidth = 5;
    ctx.strokeStyle = strokeColor;

    // Top-left
    ctx.beginPath();
    ctx.moveTo(x, y + cornerLen);
    ctx.lineTo(x, y);
    ctx.lineTo(x + cornerLen, y);
    ctx.stroke();

    // Top-right
    ctx.beginPath();
    ctx.moveTo(x + bw - cornerLen, y);
    ctx.lineTo(x + bw, y);
    ctx.lineTo(x + bw, y + cornerLen);
    ctx.stroke();

    // Bottom-left
    ctx.beginPath();
    ctx.moveTo(x, y + bh - cornerLen);
    ctx.lineTo(x, y + bh);
    ctx.lineTo(x + cornerLen, y + bh);
    ctx.stroke();

    // Bottom-right
    ctx.beginPath();
    ctx.moveTo(x + bw - cornerLen, y + bh);
    ctx.lineTo(x + bw, y + bh);
    ctx.lineTo(x + bw, y + bh - cornerLen);
    ctx.stroke();

    // Tag background & text
    ctx.font = 'bold 12px Inter, sans-serif';
    const textMetrics = ctx.measureText(label);
    const textWidth = textMetrics.width;
    const tagHeight = 22;
    const tagY = Math.max(0, y - tagHeight);

    ctx.fillStyle = tagBgColor;
    ctx.fillRect(x, tagY, textWidth + 14, tagHeight);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label, x + 7, tagY + 15);
  });
}
