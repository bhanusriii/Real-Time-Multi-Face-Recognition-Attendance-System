import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Camera,
  CameraOff,
  AlertCircle,
  RefreshCw,
  MapPin,
  Volume2,
  VolumeX,
  ShieldAlert,
  Clock,
  UserCheck,
} from 'lucide-react';
import {
  loadFaceModels,
  detectAllFaces,
  drawDetections,
} from '../services/faceService.ts';
import {
  recognizeAndMarkAttendance,
  fetchAttendanceSessions,
  fetchLocationSettings,
  LocationVerification,
} from '../services/api.ts';

interface LiveAttendancePageProps {
  isAdmin?: boolean;
  locationVerification: LocationVerification | null;
  coords: { latitude: number; longitude: number } | null;
  accuracy: number | null;
  onNavigateToSettings: () => void;
}

interface RecognitionLog {
  id: string;
  name: string;
  roll_number: string;
  department?: string;
  time: string;
  similarity: number;
  status: 'MARKED_PRESENT' | 'ALREADY_MARKED' | 'UNKNOWN';
}

export function LiveAttendancePage({
  isAdmin = false,
  locationVerification,
  coords,
  accuracy,
  onNavigateToSettings,
}: LiveAttendancePageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [modelLoading, setModelLoading] = useState<boolean>(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [serverBlockError, setServerBlockError] = useState<string | null>(null);

  const [recognitionThreshold, setRecognitionThreshold] = useState<number>(0.96);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [frameIntervalMs, setFrameIntervalMs] = useState<number>(800);

  const [activeFacesCount, setActiveFacesCount] = useState<number>(0);
  const [recentLogs, setRecentLogs] = useState<RecognitionLog[]>([]);
  const [sessions, setSessions] = useState<{ session_id: number; session_name: string }[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | undefined>(undefined);

  const isProcessingFrame = useRef<boolean>(false);
  const streamRef = useRef<MediaStream | null>(null);

  const playAttendanceChime = useCallback(() => {
    if (!audioEnabled) return;
    try {
      const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, audioCtx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, audioCtx.currentTime + 0.15);

      gain.gain.setValueAtTime(0.15, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.3);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      osc.start();
      osc.stop(audioCtx.currentTime + 0.3);
    } catch {
      // Ignore audio context autoplay restriction
    }
  }, [audioEnabled]);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        setModelLoading(true);
        await loadFaceModels();
        if (isMounted) setModelLoading(false);
      } catch {
        if (isMounted) {
          setModelLoading(false);
          setCameraError('Failed to load computer vision models from /models.');
        }
      }
    })();

    fetchLocationSettings()
      .then(s => {
        if (isMounted && s.recognition_threshold) {
          setRecognitionThreshold(s.recognition_threshold);
        }
      })
      .catch(() => {});

    fetchAttendanceSessions()
      .then(sess => {
        if (isMounted) {
          setSessions(sess);
          if (sess.length > 0) setSelectedSessionId(sess[0].session_id);
        }
      })
      .catch(() => {});

    return () => {
      isMounted = false;
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setCameraError(null);
    setServerBlockError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      });

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setIsStreaming(true);
    } catch (err: any) {
      let msg = 'Failed to access webcam.';
      if (err.name === 'NotAllowedError') {
        msg = 'Camera permission was denied. Please allow camera access in your browser.';
      } else if (err.name === 'NotFoundError') {
        msg = 'No camera device found on this system.';
      }
      setCameraError(msg);
      setIsStreaming(false);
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
    if (canvasRef.current) {
      const ctx = canvasRef.current.getContext('2d');
      ctx?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    }
    setIsStreaming(false);
    setActiveFacesCount(0);
  };

  useEffect(() => {
    if (!isStreaming) return;

    const intervalId = setInterval(async () => {
      if (isProcessingFrame.current || !videoRef.current || !canvasRef.current) return;
      if (videoRef.current.readyState !== 4) return;

      isProcessingFrame.current = true;

      try {
        const video = videoRef.current;
        const canvas = canvasRef.current;

        const detectedFaces = await detectAllFaces(video);
        setActiveFacesCount(detectedFaces.length);

        if (detectedFaces.length === 0) {
          const ctx = canvas.getContext('2d');
          ctx?.clearRect(0, 0, canvas.width, canvas.height);
          isProcessingFrame.current = false;
          return;
        }

        // Send genuine device GPS coordinates ONLY — never substitute invented campus coordinates!
        const payload = {
          faces: detectedFaces.map(f => ({
            embedding: f.embedding,
            box: f.box,
          })),
          location: {
            latitude: coords?.latitude,
            longitude: coords?.longitude,
            accuracy: accuracy ?? undefined,
          },
          session_id: selectedSessionId,
          method: 'LIVE_CAMERA',
          threshold_override: recognitionThreshold,
        };

        const response = await recognizeAndMarkAttendance(payload);
        setServerBlockError(null);

        drawDetections(
          canvas,
          response.results,
          video.videoWidth || 640,
          video.videoHeight || 480
        );

        // Only log & chime when location is verified and attendance was actually written to SQLite
        if (!response.attendance_blocked) {
          let hasNewAttendance = false;
          const nowStr = new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });

          response.results.forEach(res => {
            if (res.status === 'MARKED_PRESENT') {
              hasNewAttendance = true;
              setRecentLogs(prev => [
                {
                  id: `${res.student_id}_${Date.now()}`,
                  name: res.name,
                  roll_number: res.roll_number || 'N/A',
                  department: res.department,
                  time: nowStr,
                  similarity: res.similarity,
                  status: 'MARKED_PRESENT',
                },
                ...prev.slice(0, 19),
              ]);
            }
          });

          if (hasNewAttendance) {
            playAttendanceChime();
          }
        }
      } catch (err: any) {
        setServerBlockError(err.message || 'Recognition processing error.');
      } finally {
        isProcessingFrame.current = false;
      }
    }, frameIntervalMs);

    return () => clearInterval(intervalId);
  }, [
    isStreaming,
    coords,
    accuracy,
    selectedSessionId,
    frameIntervalMs,
    recognitionThreshold,
    playAttendanceChime,
  ]);

  const isLocationAuthorized = Boolean(locationVerification?.isVerified);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Camera className="w-6 h-6 text-teal-600" />
            <span>Live Multi-Face Attendance</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Simultaneous multi-student detection, L2-normalized FaceNet 128-D cosine matching, unknown rejection & 100m Haversine geofencing.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setAudioEnabled(!audioEnabled)}
            className={`p-2 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
              audioEnabled
                ? 'bg-slate-100 border-slate-200 text-slate-700'
                : 'bg-slate-50 border-slate-200 text-slate-400'
            }`}
            title={audioEnabled ? 'Mute Chime' : 'Enable Chime'}
          >
            {audioEnabled ? <Volume2 className="w-4 h-4 text-teal-600" /> : <VolumeX className="w-4 h-4" />}
            <span className="hidden sm:inline">{audioEnabled ? 'Sound On' : 'Muted'}</span>
          </button>

          {!isStreaming ? (
            <button
              onClick={startCamera}
              disabled={modelLoading}
              className="px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-300 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Start Camera Feed</span>
            </button>
          ) : (
            <button
              onClick={stopCamera}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition shadow-xs cursor-pointer"
            >
              <CameraOff className="w-4 h-4" />
              <span>Stop Camera</span>
            </button>
          )}
        </div>
      </div>

      {/* Geofence Notice Bar when location not verified */}
      {!isLocationAuthorized && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-amber-950">
                Attendance Recording Blocked Until Campus Location Is Verified
              </p>
              <p className="text-amber-800 mt-0.5">
                {locationVerification?.reason ||
                  'A face match alone never marks attendance. Confirm verified LBRCE Mylavaram coordinates and ensure your device is inside the 100m campus boundary.'}
              </p>
            </div>
          </div>
          {isAdmin && (
            <button
              onClick={onNavigateToSettings}
              className="px-3 py-1.5 bg-amber-800 hover:bg-amber-700 text-white font-medium rounded-lg text-xs shrink-0 transition cursor-pointer"
            >
              Configure Campus Location
            </button>
          )}
        </div>
      )}

      {serverBlockError && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{serverBlockError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="bg-slate-950 rounded-2xl border border-slate-800 p-2 sm:p-3 relative shadow-xs overflow-hidden aspect-video flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              className={`w-full h-full object-cover rounded-xl ${!isStreaming ? 'hidden' : 'block'}`}
            />

            <canvas
              ref={canvasRef}
              className={`absolute inset-0 w-full h-full pointer-events-none ${!isStreaming ? 'hidden' : 'block'}`}
            />

            {!isStreaming && (
              <div className="text-center text-slate-400 p-6 space-y-3">
                {modelLoading ? (
                  <>
                    <RefreshCw className="w-10 h-10 animate-spin text-teal-400 mx-auto" />
                    <p className="text-sm font-medium text-slate-200">Loading Computer Vision Models...</p>
                    <p className="text-xs text-slate-500">
                      Initializing face detector, 68-point landmarks & pretrained FaceNet 128-D weights
                    </p>
                  </>
                ) : (
                  <>
                    <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mx-auto text-teal-400">
                      <Camera className="w-7 h-7" />
                    </div>
                    <p className="text-sm font-semibold text-slate-200">Camera Feed is Offline</p>
                    <p className="text-xs text-slate-400 max-w-sm mx-auto">
                      Click below to launch your browser webcam and run live multi-student identification against the 40 enrolled LBRCE profiles.
                    </p>
                    <button
                      onClick={startCamera}
                      className="mt-2 px-5 py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-medium rounded-xl text-xs transition shadow-xs cursor-pointer inline-flex items-center gap-2"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Launch Camera</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-x-4 top-4 p-3 rounded-lg bg-rose-950/90 border border-rose-800 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{cameraError}</span>
              </div>
            )}

            {isStreaming && (
              <div className="absolute top-4 left-4 right-4 flex items-center justify-between text-xs pointer-events-none tabular-nums">
                <div className="flex items-center gap-2 bg-slate-900/85 px-3 py-1.5 rounded-lg border border-slate-700 text-white">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="font-mono font-medium">LIVE</span>
                  <span className="text-slate-500">·</span>
                  <span className="text-slate-300 font-medium">{activeFacesCount} Face(s)</span>
                </div>

                <div className="hidden sm:flex items-center gap-2 bg-slate-900/85 px-3 py-1.5 rounded-lg border border-slate-700 text-white">
                  <MapPin className="w-3.5 h-3.5 text-teal-400" />
                  <span className="text-slate-300">
                    {locationVerification?.isVerified ? 'Campus Verified' : 'Geofence Blocked'}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Configuration and Session Strip */}
          <div className="bg-white rounded-xl p-4 border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Active Class Session</label>
              <select
                value={selectedSessionId || ''}
                onChange={e => setSelectedSessionId(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs focus:ring-1 focus:ring-teal-500"
              >
                {sessions.map(s => (
                  <option key={s.session_id} value={s.session_id}>
                    {s.session_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between font-medium text-slate-700 mb-1 tabular-nums">
                <span>Calibrated Cosine Threshold</span>
                <span className="font-mono text-teal-700 font-bold">
                  {recognitionThreshold.toFixed(3)}
                </span>
              </div>
              <input
                type="range"
                min="0.85"
                max="0.99"
                step="0.005"
                value={recognitionThreshold}
                onChange={e => setRecognitionThreshold(parseFloat(e.target.value))}
                className="w-full accent-teal-600 cursor-pointer"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Analysis Interval</label>
              <select
                value={frameIntervalMs}
                onChange={e => setFrameIntervalMs(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs focus:ring-1 focus:ring-teal-500"
              >
                <option value={500}>500 ms (Fast)</option>
                <option value={800}>800 ms (Recommended)</option>
                <option value={1200}>1200 ms (Low CPU)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Right: Real-time Recognition Feed */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col h-[520px]">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-3">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-teal-600" />
              <h3 className="font-semibold text-sm text-slate-900">Recorded in Session</h3>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">{recentLogs.length} Marked</span>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
            {recentLogs.length > 0 ? (
              recentLogs.map(log => (
                <div
                  key={log.id}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{log.name}</span>
                    <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                      PRESENT
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-slate-500 text-[11px] tabular-nums">
                    <span className="font-mono">{log.roll_number}</span>
                    <div className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      <span>{log.time}</span>
                    </div>
                  </div>

                  <div className="pt-1 flex items-center justify-between text-[11px] text-slate-500 border-t border-slate-200/60 tabular-nums">
                    <span className="truncate max-w-[150px]">{log.department || 'AI&DS'}</span>
                    <span className="text-teal-700 font-mono font-medium">
                      cos={(log.similarity * 100).toFixed(1)}%
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 p-6 space-y-2">
                <Camera className="w-8 h-8 text-slate-300" />
                <p className="text-xs font-medium text-slate-600">No Attendance Recorded Yet</p>
                <p className="text-[11px] text-slate-500">
                  Recognized students inside the confirmed 100m LBRCE campus boundary are logged here automatically.
                </p>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span>Green: Matched</span>
            <span>·</span>
            <span>Amber: Duplicate</span>
            <span>·</span>
            <span>Red: Unknown</span>
          </div>
        </div>
      </div>
    </div>
  );
}
