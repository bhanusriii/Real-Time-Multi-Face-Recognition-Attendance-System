import fs from 'node:fs';
import path from 'node:path';
import {
  initServerVisionEngine,
  decodeImageBuffer,
  detectAndExtractFacesRgb,
  l2Normalize,
  cosineSimilarityVec,
  euclideanDistanceVec,
} from '../../ml_pipeline/vision_utils.ts';
import { dbInstance } from './database.ts';

export interface CachedGalleryEntry {
  student_id: number;
  name: string;
  roll_number: string;
  department: string;
  section: string;
  l2Embedding: number[];
}

export interface ServerFacePrediction {
  box?: { x: number; y: number; width: number; height: number };
  detection_score?: number;
  student_id: number | null;
  name: string;
  roll_number: string | null;
  department: string | null;
  section: string | null;
  similarity: number;
  confidence: number;
  euclidean_distance: number;
  is_recognized: boolean;
  decision: 'ACCEPT_MATCH' | 'REJECT_UNKNOWN';
}

class ServerFaceRecognitionSingleton {
  private galleryCache: CachedGalleryEntry[] | null = null;
  private modelConfigCache: any = null;
  private thresholdConfigCache: any = null;
  private evaluationSummaryCache: any = null;
  private warmupPromise: Promise<void> | null = null;

  public async warmupModelOnce(): Promise<void> {
    if (!this.warmupPromise) {
      this.warmupPromise = (async () => {
        await initServerVisionEngine();
        this.loadSavedArtifacts();
        this.getGallery();
      })().catch(err => {
        this.warmupPromise = null;
        throw err;
      });
    }
    return this.warmupPromise;
  }

  public loadSavedArtifacts() {
    const cfgPath = path.resolve(process.cwd(), 'ml_pipeline/configs/model_config.json');
    const prepCfgPath = path.resolve(process.cwd(), 'ml_pipeline/configs/preprocessing_config.json');
    const thrPath = path.resolve(process.cwd(), 'ml_pipeline/configs/threshold_config.json');
    const evalPath = path.resolve(process.cwd(), 'ml_pipeline/reports/evaluation_metrics.json');
    const dsPath = path.resolve(process.cwd(), 'ml_pipeline/reports/dataset_summary.json');
    const prepRepPath = path.resolve(process.cwd(), 'ml_pipeline/reports/preprocessing_report.json');

    if (fs.existsSync(cfgPath)) {
      this.modelConfigCache = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    }
    if (fs.existsSync(thrPath)) {
      this.thresholdConfigCache = JSON.parse(fs.readFileSync(thrPath, 'utf-8'));
    }
    if (fs.existsSync(evalPath) && fs.existsSync(dsPath)) {
      const prepReportRaw = fs.existsSync(prepRepPath)
        ? JSON.parse(fs.readFileSync(prepRepPath, 'utf-8'))
        : null;
      const prepConfigRaw = fs.existsSync(prepCfgPath)
        ? JSON.parse(fs.readFileSync(prepCfgPath, 'utf-8'))
        : null;

      this.evaluationSummaryCache = {
        datasetSummary: JSON.parse(fs.readFileSync(dsPath, 'utf-8')),
        preprocessingConfig: prepConfigRaw,
        preprocessingSummary: prepReportRaw
          ? {
              totalInputImages: prepReportRaw.totalProcessed ?? 40,
              alignedSavedCount: prepReportRaw.validSingleFaceEnrolled ?? 40,
              rejectedCount:
                (prepReportRaw.totalProcessed ?? 40) - (prepReportRaw.validSingleFaceEnrolled ?? 40),
              qualityFlaggedCount: prepReportRaw.flaggedImagesCount ?? 2,
              targetCropSize: '160x160',
            }
          : null,
        modelConfig: this.modelConfigCache,
        thresholdConfig: this.thresholdConfigCache,
        evaluationMetrics: JSON.parse(fs.readFileSync(evalPath, 'utf-8')),
      };
    }
  }

  public invalidateGalleryCache(): void {
    this.galleryCache = null;
  }

  public getGallery(): CachedGalleryEntry[] {
    if (!this.galleryCache || this.galleryCache.length === 0) {
      const rows = dbInstance.getAllEmbeddingsWithStudents();
      this.galleryCache = rows.map(r => ({
        student_id: r.student_id,
        name: r.name,
        roll_number: r.roll_number,
        department: r.department,
        section: r.section,
        l2Embedding: l2Normalize(r.embedding),
      }));
    }
    return this.galleryCache;
  }

  public getCalibratedThreshold(): number {
    const dbSettings = dbInstance.getSettings();
    if (dbSettings.recognition_threshold) {
      return dbSettings.recognition_threshold;
    }
    if (this.thresholdConfigCache?.selectedCosineThreshold) {
      return Number(this.thresholdConfigCache.selectedCosineThreshold);
    }
    return 0.96;
  }

  public getArtifactsReport() {
    if (!this.evaluationSummaryCache) {
      this.loadSavedArtifacts();
    }
    return {
      loaded: Boolean(this.evaluationSummaryCache),
      galleryCount: this.getGallery().length,
      activeThreshold: this.getCalibratedThreshold(),
      ...this.evaluationSummaryCache,
    };
  }

  /**
   * Decodes a Base64 data URL or raw base64 JPEG/PNG string and extracts all faces + 128-D L2 embeddings
   */
  public async extractEmbeddingsFromBase64Image(base64Input: string): Promise<{
    faces: {
      box: { x: number; y: number; width: number; height: number };
      score: number;
      l2Embedding: number[];
    }[];
    latencyMs: number;
  }> {
    let mimeExt = '.jpg';
    let rawB64 = base64Input;
    const dataUrlMatch = base64Input.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (dataUrlMatch) {
      const subtype = dataUrlMatch[1].toLowerCase();
      if (subtype.includes('png')) mimeExt = '.png';
      rawB64 = dataUrlMatch[2];
    }

    const buf = Buffer.from(rawB64, 'base64');
    if (buf.length === 0 || buf.length > 15 * 1024 * 1024) {
      throw new Error('Invalid image size (must be > 0 bytes and <= 15 MB)');
    }

    await this.warmupModelOnce();

    const decoded = decodeImageBuffer(buf, mimeExt);
    const { faces, latencyMs } = await detectAndExtractFacesRgb(
      decoded.rgb,
      decoded.width,
      decoded.height,
      0.45
    );

    return {
      faces: faces.map(f => ({
        box: f.box,
        score: f.score,
        l2Embedding: f.l2Embedding,
      })),
      latencyMs,
    };
  }

  /**
   * Matches L2-normalized embeddings against the cached enrolled gallery.
   * Strictly returns student name & roll_number ONLY when similarity >= threshold;
   * returns "Unknown" and null identifiers for all rejected faces.
   */
  public matchEmbeddingsAgainstGallery(
    faces: { embedding: number[]; box?: { x: number; y: number; width: number; height: number }; score?: number }[],
    overrideThreshold?: number
  ): ServerFacePrediction[] {
    const gallery = this.getGallery();
    const threshold = overrideThreshold ?? this.getCalibratedThreshold();

    return faces.map(face => {
      const queryL2 = l2Normalize(face.embedding);
      let bestEntry: CachedGalleryEntry | null = null;
      let maxSim = -1;
      let minDist = Infinity;

      for (const entry of gallery) {
        const sim = cosineSimilarityVec(queryL2, entry.l2Embedding);
        const dist = euclideanDistanceVec(queryL2, entry.l2Embedding);
        if (sim > maxSim) {
          maxSim = sim;
          minDist = dist;
          bestEntry = entry;
        }
      }

      const isAccepted = maxSim >= threshold && bestEntry !== null;
      const roundedSim = Math.round(Math.max(0, maxSim) * 10000) / 10000;

      if (isAccepted && bestEntry) {
        return {
          box: face.box,
          detection_score: face.score,
          student_id: bestEntry.student_id,
          name: bestEntry.name,
          roll_number: bestEntry.roll_number,
          department: bestEntry.department,
          section: bestEntry.section,
          similarity: roundedSim,
          confidence: Math.round(roundedSim * 100) / 100,
          euclidean_distance: Math.round(minDist * 10000) / 10000,
          is_recognized: true,
          decision: 'ACCEPT_MATCH',
        };
      }

      // Rejected / Unknown person — never leak closest enrolled student's name or roll number!
      return {
        box: face.box,
        detection_score: face.score,
        student_id: null,
        name: 'Unknown',
        roll_number: null,
        department: null,
        section: null,
        similarity: roundedSim,
        confidence: Math.round(roundedSim * 100) / 100,
        euclidean_distance: minDist === Infinity ? 999 : Math.round(minDist * 10000) / 10000,
        is_recognized: false,
        decision: 'REJECT_UNKNOWN',
      };
    });
  }
}

export const serverFaceEngine = new ServerFaceRecognitionSingleton();
