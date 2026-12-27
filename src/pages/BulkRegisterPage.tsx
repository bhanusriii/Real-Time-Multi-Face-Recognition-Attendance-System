import { useState, useRef } from 'react';
import {
  Users,
  Upload,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Trash2,
  ShieldCheck,
  ArrowRight,
  UserPlus,
} from 'lucide-react';
import { detectAllFaces, detectSingleFace, DetectedFace } from '../services/faceService.ts';
import { bulkRegisterStudentsApi, BulkRegisterStudentsResponse } from '../services/api.ts';

interface BulkRegisterPageProps {
  onSuccess: () => void;
}

type UploadMode = 'SOLO_PHOTOS' | 'GROUP_PHOTO';

interface DraftStudentRow {
  id: string;
  selected: boolean;
  sourceLabel: string;
  thumbnailDataUrl: string;
  name: string;
  rollNumber: string;
  department: string;
  section: string;
  embedding: number[];
  score: number;
}

const DEPARTMENTS = [
  'Artificial Intelligence & Data Science',
  'Computer Science and Engineering',
  'Electronics & Communication Engg',
  'Information Technology',
  'Electrical & Electronics Engg',
  'Mechanical Engineering',
  'Civil Engineering',
];

function guessStudentFieldsFromFilename(filename: string): { roll: string; name: string } {
  const base = filename.replace(/\.[^/.]+$/, '').trim();
  const rollMatch = base.match(/([0-9]{2}[A-Z0-9]{3,}[0-9]{2,})/i);
  const roll = rollMatch ? rollMatch[1].toUpperCase() : '';

  let cleanedName = base;
  if (rollMatch) {
    cleanedName = cleanedName.replace(rollMatch[0], ' ');
  }
  cleanedName = cleanedName
    .replace(/^P[-_\s]+/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanedName && roll) {
    cleanedName = `Student ${roll}`;
  }
  return { roll, name: cleanedName };
}

function cropFaceThumbnail(
  sourceCanvas: HTMLCanvasElement,
  box: { x: number; y: number; width: number; height: number },
  outputSize = 240
): string {
  const padX = Math.round(box.width * 0.28);
  const padTop = Math.round(box.height * 0.35);
  const padBottom = Math.round(box.height * 0.25);

  const sx = Math.max(0, box.x - padX);
  const sy = Math.max(0, box.y - padTop);
  const maxW = sourceCanvas.width - sx;
  const maxH = sourceCanvas.height - sy;
  const sw = Math.min(maxW, Math.max(1, box.width + padX * 2));
  const sh = Math.min(maxH, Math.max(1, box.height + padTop + padBottom));

  const thumb = document.createElement('canvas');
  thumb.width = outputSize;
  thumb.height = outputSize;
  const ctx = thumb.getContext('2d');
  if (!ctx) return sourceCanvas.toDataURL('image/jpeg', 0.85);

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, outputSize, outputSize);
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, outputSize, outputSize);
  return thumb.toDataURL('image/jpeg', 0.88);
}

async function loadFileToCanvas(file: File, maxDim = 1280): Promise<HTMLCanvasElement> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(`Unable to decode image ${file.name}`));
      img.src = objectUrl;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas context unavailable');
    ctx.drawImage(img, 0, 0, width, height);
    return canvas;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function drawIndexedFaceBoxes(
  overlay: HTMLCanvasElement,
  faces: DetectedFace[],
  width: number,
  height: number
) {
  overlay.width = width;
  overlay.height = height;
  const ctx = overlay.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  faces.forEach((face, idx) => {
    const { x, y, width: bw, height: bh } = face.box;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0D9488';
    ctx.strokeRect(x, y, bw, bh);

    const label = `Face #${idx + 1}`;
    ctx.font = 'bold 13px sans-serif';
    const textW = ctx.measureText(label).width;
    const tagH = 22;
    const tagY = Math.max(0, y - tagH);
    ctx.fillStyle = 'rgba(13, 148, 136, 0.92)';
    ctx.fillRect(x, tagY, textW + 14, tagH);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(label, x + 7, tagY + 15);
  });
}

export function BulkRegisterPage({ onSuccess }: BulkRegisterPageProps) {
  const [mode, setMode] = useState<UploadMode>('SOLO_PHOTOS');
  const [defaultDepartment, setDefaultDepartment] = useState<string>(
    'Artificial Intelligence & Data Science'
  );
  const [defaultSection, setDefaultSection] = useState<string>('A');

  const [rows, setRows] = useState<DraftStudentRow[]>([]);
  const [groupPreviewUrl, setGroupPreviewUrl] = useState<string | null>(null);
  const [groupCanvasSize, setGroupCanvasSize] = useState<{ w: number; h: number } | null>(null);

  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractStatus, setExtractStatus] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [consentGiven, setConsentGiven] = useState<boolean>(false);

  const [error, setError] = useState<string | null>(null);
  const [submitResult, setSubmitResult] = useState<BulkRegisterStudentsResponse | null>(null);

  const soloInputRef = useRef<HTMLInputElement | null>(null);
  const groupInputRef = useRef<HTMLInputElement | null>(null);
  const groupOverlayRef = useRef<HTMLCanvasElement | null>(null);

  const handleModeSwitch = (nextMode: UploadMode) => {
    setMode(nextMode);
    setError(null);
    setSubmitResult(null);
    if (nextMode === 'SOLO_PHOTOS') {
      setGroupPreviewUrl(null);
      setGroupCanvasSize(null);
    }
  };

  const handleSoloFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsExtracting(true);
    setError(null);
    setSubmitResult(null);

    const fileList = Array.from(files).slice(0, 50);
    const addedRows: DraftStudentRow[] = [];
    const noFaceFiles: string[] = [];

    try {
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        setExtractStatus(`Extracting face ${i + 1} of ${fileList.length}: ${file.name}`);

        try {
          const canvas = await loadFileToCanvas(file, 960);
          let face = await detectSingleFace(canvas);
          if (!face) {
            const all = await detectAllFaces(canvas);
            if (all.length > 0) {
              all.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height);
              face = all[0];
            }
          }

          if (!face) {
            noFaceFiles.push(file.name);
            continue;
          }

          const thumb = cropFaceThumbnail(canvas, face.box, 240);
          const guessed = guessStudentFieldsFromFilename(file.name);

          addedRows.push({
            id: `solo_${Date.now()}_${i}_${Math.random()}`,
            selected: true,
            sourceLabel: file.name,
            thumbnailDataUrl: thumb,
            name: guessed.name,
            rollNumber: guessed.roll,
            department: defaultDepartment,
            section: defaultSection,
            embedding: face.embedding,
            score: face.score,
          });
        } catch {
          noFaceFiles.push(file.name);
        }
      }

      if (addedRows.length > 0) {
        setRows(prev => [...prev, ...addedRows]);
      }

      if (noFaceFiles.length > 0) {
        setError(
          `No clear face was detected in ${noFaceFiles.length} file(s): ${noFaceFiles
            .slice(0, 5)
            .join(', ')}${noFaceFiles.length > 5 ? '...' : ''}`
        );
      }
    } finally {
      setIsExtracting(false);
      setExtractStatus(null);
      if (soloInputRef.current) soloInputRef.current.value = '';
    }
  };

  const handleGroupPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsExtracting(true);
    setError(null);
    setSubmitResult(null);
    setExtractStatus('Detecting and cropping all student faces from group photo...');

    try {
      const canvas = await loadFileToCanvas(file, 1440);
      const previewUrl = canvas.toDataURL('image/jpeg', 0.9);
      setGroupPreviewUrl(previewUrl);
      setGroupCanvasSize({ w: canvas.width, h: canvas.height });

      const faces = await detectAllFaces(canvas);
      // Order left-to-right then top-to-bottom so Face #1..#N are intuitive
      faces.sort((a, b) => {
        const rowDiff = Math.abs(a.box.y - b.box.y);
        if (rowDiff > a.box.height * 0.6) return a.box.y - b.box.y;
        return a.box.x - b.box.x;
      });

      if (faces.length === 0) {
        setError('Zero faces detected in this group photo. Upload a clearer, well-lit photograph.');
        if (groupOverlayRef.current) {
          const ctx = groupOverlayRef.current.getContext('2d');
          ctx?.clearRect(0, 0, groupOverlayRef.current.width, groupOverlayRef.current.height);
        }
        return;
      }

      requestAnimationFrame(() => {
        if (groupOverlayRef.current) {
          drawIndexedFaceBoxes(groupOverlayRef.current, faces, canvas.width, canvas.height);
        }
      });

      const detectedRows: DraftStudentRow[] = faces.map((face, idx) => ({
        id: `grp_${Date.now()}_${idx}_${Math.random()}`,
        selected: true,
        sourceLabel: `Face #${idx + 1}`,
        thumbnailDataUrl: cropFaceThumbnail(canvas, face.box, 240),
        name: '',
        rollNumber: '',
        department: defaultDepartment,
        section: defaultSection,
        embedding: face.embedding,
        score: face.score,
      }));

      setRows(detectedRows);
    } catch (err: any) {
      setError(err?.message || 'Failed to analyze group photograph');
    } finally {
      setIsExtracting(false);
      setExtractStatus(null);
      if (groupInputRef.current) groupInputRef.current.value = '';
    }
  };

  const applyDefaultsToAll = () => {
    setRows(prev =>
      prev.map(r => ({
        ...r,
        department: defaultDepartment,
        section: defaultSection.trim() || 'A',
      }))
    );
  };

  const updateRow = (id: string, patch: Partial<DraftStudentRow>) => {
    setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows(prev => prev.filter(r => r.id !== id));
  };

  const clearQueue = () => {
    setRows([]);
    setGroupPreviewUrl(null);
    setGroupCanvasSize(null);
    setError(null);
    setSubmitResult(null);
  };

  const selectedRows = rows.filter(r => r.selected);

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitResult(null);

    if (selectedRows.length === 0) {
      setError('Select at least one detected student row to register.');
      return;
    }

    const missingFields = selectedRows.filter(
      r => !r.name.trim() || !r.rollNumber.trim() || !r.department.trim()
    );
    if (missingFields.length > 0) {
      setError(
        `${missingFields.length} selected row(s) are missing Student Name, Roll Number, or Department.`
      );
      return;
    }

    if (!consentGiven) {
      setError('Please confirm institutional biometric consent before saving enrollments.');
      return;
    }

    // Group multiple selected samples that share the same Roll Number into one student record (up to 5 embeddings)
    const groupedMap = new Map<
      string,
      {
        name: string;
        roll_number: string;
        department: string;
        section: string;
        photo_url: string;
        embeddings: number[][];
      }
    >();

    for (const row of selectedRows) {
      const roll = row.rollNumber.trim().toUpperCase();
      const existing = groupedMap.get(roll);
      if (existing) {
        if (existing.embeddings.length < 5) {
          existing.embeddings.push(row.embedding);
        }
      } else {
        groupedMap.set(roll, {
          name: row.name.trim(),
          roll_number: roll,
          department: row.department.trim(),
          section: row.section.trim() || 'A',
          photo_url: row.thumbnailDataUrl,
          embeddings: [row.embedding],
        });
      }
    }

    const payloadList = Array.from(groupedMap.values());
    setIsSubmitting(true);

    try {
      const allRegistered: BulkRegisterStudentsResponse['registered'] = [];
      const allSkipped: BulkRegisterStudentsResponse['skipped'] = [];

      for (let i = 0; i < payloadList.length; i += 25) {
        const chunk = payloadList.slice(i, i + 25);
        const res = await bulkRegisterStudentsApi(chunk);
        allRegistered.push(...res.registered);
        allSkipped.push(...res.skipped);
      }

      const combined: BulkRegisterStudentsResponse = {
        success: allRegistered.length > 0,
        registeredCount: allRegistered.length,
        skippedCount: allSkipped.length,
        registered: allRegistered,
        skipped: allSkipped,
        message: `Registered ${allRegistered.length} student(s) into the gallery.${
          allSkipped.length > 0 ? ` ${allSkipped.length} skipped.` : ''
        }`,
      };
      setSubmitResult(combined);

      // Keep only skipped/unselected rows in the queue so admin can fix duplicates if needed
      const registeredRollSet = new Set(allRegistered.map(r => r.roll_number.toUpperCase()));
      setRows(prev => prev.filter(r => !r.selected || !registeredRollSet.has(r.rollNumber.trim().toUpperCase())));
      setConsentGiven(false);
    } catch (err: any) {
      setError(err?.message || 'Batch registration failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-6 h-6 text-teal-600" />
            <span>Batch Register Students</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Enroll multiple students at once from individual student photos or crop every face from a group photograph.
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0 self-start">
          <button
            type="button"
            onClick={() => handleModeSwitch('SOLO_PHOTOS')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
              mode === 'SOLO_PHOTOS'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Multiple Student Photos</span>
          </button>
          <button
            type="button"
            onClick={() => handleModeSwitch('GROUP_PHOTO')}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
              mode === 'GROUP_PHOTO'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Group Photo (Multi-Face)</span>
          </button>
        </div>
      </div>

      {/* Upload & Defaults Panel */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Department</label>
            <select
              value={defaultDepartment}
              onChange={e => setDefaultDepartment(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            >
              {DEPARTMENTS.map(dept => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Section</label>
            <input
              type="text"
              value={defaultSection}
              onChange={e => setDefaultSection(e.target.value.toUpperCase())}
              maxLength={4}
              placeholder="A"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <div className="flex items-center gap-2">
            {rows.length > 0 && (
              <button
                type="button"
                onClick={applyDefaultsToAll}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-medium transition cursor-pointer whitespace-nowrap"
              >
                Apply Defaults to All
              </button>
            )}
            {rows.length > 0 && (
              <button
                type="button"
                onClick={clearQueue}
                className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-lg font-medium transition cursor-pointer whitespace-nowrap"
              >
                Clear List
              </button>
            )}
          </div>
        </div>

        {/* Upload Dropzone */}
        {mode === 'SOLO_PHOTOS' ? (
          <div
            onClick={() => !isExtracting && soloInputRef.current?.click()}
            className="border-2 border-dashed border-slate-300 hover:border-teal-500 rounded-xl p-6 text-center cursor-pointer transition bg-slate-50/70"
          >
            <input
              ref={soloInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              onChange={handleSoloFilesSelected}
              className="hidden"
            />
            <Upload className="w-8 h-8 text-teal-600 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-900">
              Click to select multiple student photos (up to 50 at once)
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Files named with roll numbers (e.g., <span className="font-mono">24761A5401.jpg</span> or{' '}
              <span className="font-mono">24761A5401_Name.jpg</span>) auto-fill Roll Number and Name.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div
              onClick={() => !isExtracting && groupInputRef.current?.click()}
              className="border-2 border-dashed border-slate-300 hover:border-teal-500 rounded-xl p-6 text-center cursor-pointer transition bg-slate-50/70"
            >
              <input
                ref={groupInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleGroupPhotoSelected}
                className="hidden"
              />
              <ImageIcon className="w-8 h-8 text-teal-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-900">
                Click to upload a group photo containing multiple students
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Every visible face is detected, numbered, and cropped automatically so you can assign Roll Numbers and register them together.
              </p>
            </div>

            {groupPreviewUrl && (
              <div className="relative bg-slate-950 rounded-xl overflow-hidden border border-slate-200 max-h-[380px] flex items-center justify-center">
                <div className="relative inline-block">
                  <img
                    src={groupPreviewUrl}
                    alt="Detected faces in group photograph"
                    className="max-h-[380px] w-auto object-contain block"
                  />
                  {groupCanvasSize && (
                    <canvas
                      ref={groupOverlayRef}
                      className="absolute inset-0 w-full h-full pointer-events-none"
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {isExtracting && extractStatus && (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-teal-600 shrink-0" />
            <span>{extractStatus}</span>
          </div>
        )}
      </div>

      {/* Feedback Banners */}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {submitResult && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{submitResult.message}</span>
            </div>
            <button
              type="button"
              onClick={onSuccess}
              className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-medium flex items-center gap-1.5 cursor-pointer self-start whitespace-nowrap"
            >
              <span>View Enrolled Students</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {submitResult.skipped.length > 0 && (
            <div className="pt-2 border-t border-emerald-200 text-amber-900 space-y-1">
              <p className="font-semibold">Skipped items:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {submitResult.skipped.map((item, idx) => (
                  <li key={`${item.roll_number}_${idx}`}>
                    <span className="font-mono font-semibold">{item.roll_number}</span> ({item.name}):{' '}
                    {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Editable Batch Queue */}
      {rows.length > 0 && (
        <form
          onSubmit={handleBulkSubmit}
          className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
            <div className="text-xs font-semibold text-slate-900 tabular-nums">
              Detected Faces Ready to Enroll ({selectedRows.length} selected of {rows.length})
            </div>
            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: true })))}
                className="text-teal-700 hover:text-teal-800 font-medium cursor-pointer"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setRows(prev => prev.map(r => ({ ...r, selected: false })))}
                className="text-slate-600 hover:text-slate-800 font-medium cursor-pointer"
              >
                Deselect All
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-3 py-3 w-10 text-center">Use</th>
                  <th className="px-3 py-3">Face</th>
                  <th className="px-3 py-3">Roll Number</th>
                  <th className="px-3 py-3">Student Name</th>
                  <th className="px-3 py-3">Department</th>
                  <th className="px-3 py-3 w-20">Section</th>
                  <th className="px-3 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(row => (
                  <tr key={row.id} className={row.selected ? 'bg-white' : 'bg-slate-50/70 opacity-65'}>
                    <td className="px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={e => updateRow(row.id, { selected: e.target.checked })}
                        className="w-4 h-4 accent-teal-600 rounded cursor-pointer"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={row.thumbnailDataUrl}
                          alt={row.sourceLabel}
                          className="w-12 h-12 rounded-lg object-cover border border-slate-200 bg-slate-100 shrink-0"
                        />
                        <div className="min-w-0 max-w-[110px]">
                          <p className="text-[11px] font-medium text-slate-700 truncate">
                            {row.sourceLabel}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {(row.score * 100).toFixed(0)}% face
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        value={row.rollNumber}
                        onChange={e =>
                          updateRow(row.id, { rollNumber: e.target.value.toUpperCase() })
                        }
                        placeholder="e.g. 24761A5401"
                        className="w-36 px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        value={row.name}
                        onChange={e => updateRow(row.id, { name: e.target.value })}
                        placeholder="Full Name"
                        className="w-44 px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={row.department}
                        onChange={e => updateRow(row.id, { department: e.target.value })}
                        className="w-48 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      >
                        {DEPARTMENTS.map(dept => (
                          <option key={dept} value={dept}>
                            {dept}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="text"
                        value={row.section}
                        onChange={e =>
                          updateRow(row.id, { section: e.target.value.toUpperCase() })
                        }
                        maxLength={4}
                        className="w-16 px-2.5 py-1.5 rounded-lg border border-slate-300 text-center text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => removeRow(row.id)}
                        title="Remove row"
                        className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-4 sm:p-5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer max-w-xl">
              <input
                type="checkbox"
                checked={consentGiven}
                onChange={e => setConsentGiven(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-teal-600 rounded cursor-pointer shrink-0"
              />
              <span>
                I confirm institutional consent has been obtained for storing the 128-D FaceNet vectors and portrait thumbnails of all selected students.
              </span>
            </label>

            <button
              type="submit"
              disabled={isSubmitting || selectedRows.length === 0}
              className="px-5 py-2.5 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-300 text-white font-semibold rounded-xl text-xs transition shadow-xs flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Registering Batch...</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>Register {selectedRows.length} Student(s)</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {rows.length === 0 && !isExtracting && !submitResult && (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-xs text-slate-600 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-teal-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-slate-900">How Batch Registration Works</p>
            <p className="text-slate-500 leading-relaxed">
              Upload multiple individual student photos—or a single classroom group photo—to extract 128-D L2 FaceNet vectors and portrait thumbnails in one pass. Review or edit each student&apos;s Roll Number and Name, then enroll everyone into SQLite together.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
