/**
 * Face Embedding Comparison Engine
 * Computes L2 Normalization, Cosine Similarity, and Euclidean Distance
 * on 128-dimensional FaceNet facial representation vectors.
 */

export function dotProduct(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

export function magnitude(a: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * a[i];
  }
  return Math.sqrt(sum);
}

export function l2NormalizeVector(a: number[]): number[] {
  const mag = magnitude(a);
  if (mag === 0) return a.slice();
  return a.map(v => v / mag);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  const magA = magnitude(a);
  const magB = magnitude(b);
  if (magA === 0 || magB === 0) return 0;
  return dotProduct(a, b) / (magA * magB);
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

export interface RegisteredFaceEntry {
  student_id: number;
  name: string;
  roll_number: string;
  department: string;
  section: string;
  embedding: number[];
}

export interface MatchResult {
  student_id?: number;
  name: string;
  roll_number?: string;
  department?: string;
  section?: string;
  confidence: number;
  similarity: number;
  euclidean_distance: number;
  is_recognized: boolean;
  box?: { x: number; y: number; width: number; height: number };
}

/**
 * Compares an L2-normalized 128-D descriptor against all registered face embeddings.
 * Default threshold = 0.960 (calibrated on validation impostor distribution).
 * Never exposes closest student's identity when below threshold.
 */
export function matchSingleFace(
  queryEmbedding: number[],
  registeredFaces: RegisteredFaceEntry[],
  threshold = 0.96
): MatchResult {
  const queryL2 = l2NormalizeVector(queryEmbedding);
  let bestStudentId: number | undefined;
  let bestName = 'Unknown';
  let bestRoll: string | undefined;
  let bestDept: string | undefined;
  let bestSec: string | undefined;
  let maxSimilarity = -1;
  let minDistance = Infinity;

  for (const entry of registeredFaces) {
    const galleryL2 = l2NormalizeVector(entry.embedding);
    const sim = cosineSimilarity(queryL2, galleryL2);
    const dist = euclideanDistance(queryL2, galleryL2);

    if (sim > maxSimilarity) {
      maxSimilarity = sim;
      minDistance = dist;
      bestStudentId = entry.student_id;
      bestName = entry.name;
      bestRoll = entry.roll_number;
      bestDept = entry.department;
      bestSec = entry.section;
    }
  }

  const isRecognized = maxSimilarity >= threshold && bestStudentId !== undefined;
  const roundedSim = Math.round(Math.max(0, maxSimilarity) * 10000) / 10000;

  return {
    student_id: isRecognized ? bestStudentId : undefined,
    name: isRecognized ? bestName : 'Unknown',
    roll_number: isRecognized ? bestRoll : undefined,
    department: isRecognized ? bestDept : undefined,
    section: isRecognized ? bestSec : undefined,
    similarity: roundedSim,
    confidence: Math.round(roundedSim * 100) / 100,
    euclidean_distance: minDistance === Infinity ? 999 : Math.round(minDistance * 10000) / 10000,
    is_recognized: isRecognized,
  };
}

/**
 * Matches multiple detected faces in a single frame or image against the database.
 */
export function matchMultipleFaces(
  detectedFaces: { embedding: number[]; box?: { x: number; y: number; width: number; height: number } }[],
  registeredFaces: RegisteredFaceEntry[],
  threshold = 0.96
): MatchResult[] {
  return detectedFaces.map(detected => {
    const match = matchSingleFace(detected.embedding, registeredFaces, threshold);
    if (detected.box) {
      match.box = detected.box;
    }
    return match;
  });
}
