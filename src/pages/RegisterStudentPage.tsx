import { useState, useRef, useEffect } from 'react';
import { 
  UserPlus, 
  Camera, 
  Upload, 
  Trash2, 
  CheckCircle2, 
  AlertCircle, 
  RefreshCw, 
  ShieldCheck, 
  Sparkles,
  Info
} from 'lucide-react';
import { loadFaceModels, detectSingleFace } from '../services/faceService.ts';
import { registerStudent } from '../services/api.ts';

interface RegisterStudentPageProps {
  onSuccess: () => void;
}

interface CapturedSample {
  id: string;
  dataUrl: string;
  embedding: number[];
  score: number;
}

export function RegisterStudentPage({ onSuccess }: RegisterStudentPageProps) {
  const [name, setName] = useState<string>('');
  const [rollNumber, setRollNumber] = useState<string>('');
  const [department, setDepartment] = useState<string>('Computer Science and Engineering');
  const [section, setSection] = useState<string>('A');
  const [consentGiven, setConsentGiven] = useState<boolean>(false);

  const [samples, setSamples] = useState<CapturedSample[]>([]);
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [isProcessingSample, setIsProcessingSample] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Initialize models on mount
  useEffect(() => {
    loadFaceModels().catch(err => {
      setError('Failed to initialize computer vision models for face enrollment.');
    });

    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err: any) {
      setError('Camera access denied or unavailable. Please enable browser permissions or use file upload.');
      setCameraActive(false);
    }
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  // Capture current camera frame and compute 128-d face embedding
  const captureFromCamera = async () => {
    if (!videoRef.current || isProcessingSample) return;
    if (samples.length >= 5) {
      setError('Maximum of 5 face samples allowed per student.');
      return;
    }

    setIsProcessingSample(true);
    setError(null);

    try {
      const video = videoRef.current;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 480;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context not available');

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

      // Run face detection on the canvas image
      const detection = await detectSingleFace(canvas);
      if (!detection) {
        setError('No face detected in capture. Please look directly at the camera with clear lighting.');
        setIsProcessingSample(false);
        return;
      }

      setSamples(prev => [
        ...prev,
        {
          id: `sample_${Date.now()}_${Math.random()}`,
          dataUrl,
          embedding: detection.embedding,
          score: detection.score,
        },
      ]);
    } catch (err: any) {
      setError(err.message || 'Failed to analyze face sample.');
    } finally {
      setIsProcessingSample(false);
    }
  };

  // Handle image files upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setError(null);
    setIsProcessingSample(true);

    try {
      for (let i = 0; i < files.length; i++) {
        if (samples.length + i >= 5) break;
        const file = files[i];

        const img = new Image();
        const objectUrl = URL.createObjectURL(file);

        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = objectUrl;
        });

        const detection = await detectSingleFace(img);
        if (!detection) {
          setError(`No face detected in file "${file.name}". Please ensure face is clearly visible.`);
          continue;
        }

        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        canvas.getContext('2d')?.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);

        setSamples(prev => [
          ...prev,
          {
            id: `sample_${Date.now()}_${i}`,
            dataUrl,
            embedding: detection.embedding,
            score: detection.score,
          },
        ]);
        URL.revokeObjectURL(objectUrl);
      }
    } catch (err: any) {
      setError(err.message || 'Error processing uploaded images.');
    } finally {
      setIsProcessingSample(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const removeSample = (id: string) => {
    setSamples(prev => prev.filter(s => s.id !== id));
  };

  // Form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!name.trim()) {
      setError('Please enter the student\'s full name.');
      return;
    }
    if (!rollNumber.trim()) {
      setError('Please enter a valid unique roll number (e.g. 21761A0501).');
      return;
    }
    if (samples.length < 1) {
      setError('Please capture or upload at least 1 consented face sample (3-5 recommended).');
      return;
    }
    if (!consentGiven) {
      setError('Biometric data consent must be accepted before storing facial embeddings.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerStudent({
        name: name.trim(),
        roll_number: rollNumber.trim().toUpperCase(),
        department,
        section,
        photo_url: samples[0]?.dataUrl,
        embeddings: samples.map(s => s.embedding),
      });

      setSuccessMsg(res.message);
      stopCamera();
      // Reset form
      setName('');
      setRollNumber('');
      setSamples([]);
      setConsentGiven(false);

      setTimeout(() => {
        onSuccess();
      }, 1800);
    } catch (err: any) {
      setError(err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Page Title */}
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <UserPlus className="w-6 h-6 text-teal-600" />
          <span>Student Biometric Registration</span>
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Enroll student details and generate 128-dimensional facial embeddings for automatic camera recognition.
        </p>
      </div>

      {/* Notifications */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Step 1: Academic & Personal Info */}
        <div className="bg-white rounded-xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
          <h3 className="font-semibold text-sm text-slate-900 border-b border-slate-100 pb-2">
            1. Student Academic Details
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Full Name <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                placeholder="e.g. Bhanu Sri Anikalla"
                value={name}
                onChange={e => setName(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 focus:ring-1 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                College Roll Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                placeholder="e.g. 21761A0501"
                value={rollNumber}
                onChange={e => setRollNumber(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 font-mono focus:ring-1 focus:ring-teal-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Department / Branch <span className="text-rose-500">*</span>
              </label>
              <select
                value={department}
                onChange={e => setDepartment(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 bg-white focus:ring-1 focus:ring-teal-500"
              >
                <option value="Computer Science and Engineering">Computer Science & Engineering (CSE)</option>
                <option value="Electronics & Communication Engg">Electronics & Communication Engg (ECE)</option>
                <option value="Artificial Intelligence & Data Science">AI & Data Science (AI&DS)</option>
                <option value="Information Technology">Information Technology (IT)</option>
                <option value="Mechanical Engineering">Mechanical Engineering (MECH)</option>
                <option value="Civil Engineering">Civil Engineering (CIVIL)</option>
                <option value="Electrical & Electronics Engg">Electrical & Electronics Engg (EEE)</option>
                <option value="Aerospace Engineering">Aerospace Engineering (ASE)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Class Section</label>
              <select
                value={section}
                onChange={e => setSection(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 bg-white focus:ring-1 focus:ring-teal-500"
              >
                <option value="A">Section A</option>
                <option value="B">Section B</option>
                <option value="C">Section C</option>
                <option value="D">Section D</option>
              </select>
            </div>
          </div>
        </div>

        {/* Step 2: Biometric Face Capture */}
        <div className="bg-white rounded-xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <h3 className="font-semibold text-sm text-slate-900">
                2. Face Image Capture & Feature Extraction
              </h3>
              <p className="text-xs text-slate-500">
                Capture 3 to 5 clear facial photos. Deep Neural Network extracts 128-D embedding vectors.
              </p>
            </div>
            <span className="text-xs font-mono font-bold text-teal-600 bg-teal-50 px-2 py-1 rounded-md">
              {samples.length} / 5 Samples
            </span>
          </div>

          {/* Camera preview & Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Live Camera View */}
            <div className="bg-slate-950 rounded-xl p-2 relative aspect-video flex items-center justify-center overflow-hidden">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`w-full h-full object-cover rounded-lg ${!cameraActive ? 'hidden' : 'block'}`}
              />

              {!cameraActive && (
                <div className="text-center p-4 text-slate-400 space-y-2">
                  <Camera className="w-8 h-8 text-slate-500 mx-auto" />
                  <p className="text-xs">Camera is currently inactive</p>
                  <button
                    type="button"
                    onClick={startCamera}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition"
                  >
                    Open Camera
                  </button>
                </div>
              )}

              {cameraActive && (
                <div className="absolute bottom-3 inset-x-0 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={captureFromCamera}
                    disabled={isProcessingSample || samples.length >= 5}
                    className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-700 text-white font-medium rounded-lg text-xs shadow-md transition flex items-center gap-1.5 cursor-pointer"
                  >
                    {isProcessingSample ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>Capture Face ({samples.length}/5)</span>
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-3 py-2 bg-slate-800/90 text-slate-300 hover:text-white rounded-lg text-xs transition"
                  >
                    Close
                  </button>
                </div>
              )}
            </div>

            {/* Upload Option & Guidance */}
            <div className="space-y-3 flex flex-col justify-between">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <Info className="w-4 h-4 text-teal-600" />
                  <span>Face Quality Guidelines</span>
                </div>
                <ul className="list-disc list-inside space-y-1 text-slate-500 text-[11px]">
                  <li>Ensure good ambient lighting on the student's face</li>
                  <li>Maintain a neutral, forward-facing expression</li>
                  <li>Include slight head variations (frontal, slight left, slight right)</li>
                  <li>Avoid masks, sunglasses, or deep shadows</li>
                </ul>
              </div>

              <div>
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isProcessingSample || samples.length >= 5}
                  className="w-full py-2.5 px-4 rounded-xl border border-dashed border-slate-300 hover:border-teal-500 hover:bg-teal-50/50 text-slate-700 text-xs font-medium flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-slate-400" />
                  <span>Or Upload Student Photos (JPG, PNG)</span>
                </button>
              </div>
            </div>
          </div>

          {/* Captured Samples Strip */}
          {samples.length > 0 && (
            <div className="pt-2 border-t border-slate-100">
              <p className="text-xs font-medium text-slate-700 mb-2">Enrolled Face Samples:</p>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {samples.map((s, idx) => (
                  <div
                    key={s.id}
                    className="relative group rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-square"
                  >
                    <img src={s.dataUrl} alt={`Sample ${idx + 1}`} className="w-full h-full object-cover" />
                    <div className="absolute inset-x-0 bottom-0 bg-slate-900/80 text-white text-[10px] px-1.5 py-0.5 flex justify-between items-center">
                      <span>#{idx + 1}</span>
                      <span className="text-teal-400 font-mono">{Math.round(s.score * 100)}%</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeSample(s.id)}
                      className="absolute top-1 right-1 p-1 bg-rose-600/90 text-white rounded-md opacity-0 group-hover:opacity-100 transition"
                      title="Remove sample"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Step 3: Privacy Consent & Submit */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs space-y-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={consentGiven}
              onChange={e => setConsentGiven(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-teal-600 rounded cursor-pointer"
            />
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Biometric Data Collection Consent</span>
              <p className="text-slate-500 mt-0.5 leading-relaxed">
                I confirm that the student has consented to the storage of their facial embedding features for academic attendance verification at Lakireddy Bali Reddy College of Engineering. Stored facial vectors cannot be reconstructed back into photographic images.
              </p>
            </div>
          </label>

          <div className="flex justify-end pt-2 border-t border-slate-100">
            <button
              type="submit"
              disabled={submitting || samples.length === 0 || !consentGiven}
              className="px-6 py-2.5 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-300 text-white font-semibold rounded-xl text-xs transition shadow-md flex items-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Registering Student...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Complete Student Registration</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
