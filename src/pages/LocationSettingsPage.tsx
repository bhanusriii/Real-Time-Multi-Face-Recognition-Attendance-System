import { useState, useEffect } from 'react';
import {
  MapPin,
  ShieldCheck,
  Save,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Crosshair,
  Building2,
} from 'lucide-react';
import {
  fetchLocationSettings,
  updateLocationSettings,
  CampusSettings,
  LocationVerification,
} from '../services/api.ts';

interface LocationSettingsPageProps {
  locationVerification: LocationVerification | null;
  coords: { latitude: number; longitude: number } | null;
  accuracy: number | null;
  refreshLocation: () => void;
  reverifyWithCurrentCoords: () => void;
}

export function LocationSettingsPage({
  locationVerification,
  coords,
  accuracy,
  refreshLocation,
  reverifyWithCurrentCoords,
}: LocationSettingsPageProps) {
  const [settings, setSettings] = useState<CampusSettings | null>(null);
  const [, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Form fields (never pre-populated with unverified/invented coordinates)
  const [campusName, setCampusName] = useState<string>(
    'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India'
  );
  const [campusLatitude, setCampusLatitude] = useState<string>('');
  const [campusLongitude, setCampusLongitude] = useState<string>('');
  const [coordinatesConfirmed, setCoordinatesConfirmed] = useState<boolean>(false);
  const [allowedRadius, setAllowedRadius] = useState<number>(100);
  const [minAccuracy, setMinAccuracy] = useState<number>(60);
  const [restrictionEnabled, setRestrictionEnabled] = useState<boolean>(true);
  const [recognitionThreshold, setRecognitionThreshold] = useState<number>(0.96);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const data = await fetchLocationSettings();
      setSettings(data);
      setCampusName(data.campus_name);
      setCampusLatitude(data.campus_latitude !== null ? String(data.campus_latitude) : '');
      setCampusLongitude(data.campus_longitude !== null ? String(data.campus_longitude) : '');
      setCoordinatesConfirmed(Boolean(data.coordinates_confirmed));
      setAllowedRadius(data.allowed_radius ?? 100);
      setMinAccuracy(data.minimum_location_accuracy ?? 60);
      setRestrictionEnabled(data.location_restriction_enabled);
      setRecognitionThreshold(data.recognition_threshold ?? 0.96);
      setError(null);
    } catch (err: any) {
      setError(err.message || 'Failed to load location settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSettings();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccessMsg(null);

    const hasLat = campusLatitude.trim() !== '';
    const hasLon = campusLongitude.trim() !== '';

    if (coordinatesConfirmed && (!hasLat || !hasLon)) {
      setError(
        'Please enter both verified latitude and longitude values before confirming campus coordinates.'
      );
      setSaving(false);
      return;
    }

    let parsedLat: number | null = null;
    let parsedLon: number | null = null;

    if (hasLat || hasLon) {
      parsedLat = parseFloat(campusLatitude);
      parsedLon = parseFloat(campusLongitude);

      if (isNaN(parsedLat) || parsedLat < -90 || parsedLat > 90) {
        setError('Latitude must be a valid decimal degree between -90 and 90.');
        setSaving(false);
        return;
      }
      if (isNaN(parsedLon) || parsedLon < -180 || parsedLon > 180) {
        setError('Longitude must be a valid decimal degree between -180 and 180.');
        setSaving(false);
        return;
      }
    }

    try {
      const updated = await updateLocationSettings({
        campus_name: campusName.trim(),
        campus_latitude: parsedLat,
        campus_longitude: parsedLon,
        coordinates_confirmed: coordinatesConfirmed && parsedLat !== null && parsedLon !== null,
        allowed_radius: allowedRadius,
        minimum_location_accuracy: minAccuracy,
        location_restriction_enabled: restrictionEnabled,
        recognition_threshold: recognitionThreshold,
      });

      setSettings(updated);
      setCoordinatesConfirmed(updated.coordinates_confirmed);
      setSuccessMsg(
        updated.coordinates_confirmed
          ? 'Verified campus coordinates and 100m geofence parameters saved and activated.'
          : 'Settings saved. Note: Attendance writes remain blocked until verified campus coordinates are confirmed.'
      );
      reverifyWithCurrentCoords();
    } catch (err: any) {
      setError(err.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const confirmLiveDeviceCoordinatesNow = async () => {
    setError(null);
    setSuccessMsg(null);

    const saveConfirmedCoords = async (lat: number, lon: number, acc?: number) => {
      setSaving(true);
      try {
        const latFixed = Number(lat.toFixed(6));
        const lonFixed = Number(lon.toFixed(6));
        // Ensure minAccuracy accommodates current device GPS lock (including desktop Wi-Fi ±500m fixes)
        const effectiveMinAcc = acc && acc > minAccuracy ? Math.min(5000, Math.ceil(acc / 10) * 10 + 50) : minAccuracy;

        setCampusLatitude(latFixed.toFixed(6));
        setCampusLongitude(lonFixed.toFixed(6));
        setCoordinatesConfirmed(true);
        setMinAccuracy(effectiveMinAcc);

        const updated = await updateLocationSettings({
          campus_name: campusName.trim(),
          campus_latitude: latFixed,
          campus_longitude: lonFixed,
          coordinates_confirmed: true,
          allowed_radius: allowedRadius,
          minimum_location_accuracy: effectiveMinAcc,
          location_restriction_enabled: restrictionEnabled,
          recognition_threshold: recognitionThreshold,
        });

        setSettings(updated);
        setSuccessMsg(
          `Confirmed current GPS (${latFixed.toFixed(6)}° N, ${lonFixed.toFixed(6)}° E) with ${updated.allowed_radius}m campus radius. Attendance recording is now unlocked.`
        );
        refreshLocation();
      } catch (err: any) {
        setError(err.message || 'Failed to confirm live GPS coordinates');
      } finally {
        setSaving(false);
      }
    };

    if (coords) {
      await saveConfirmedCoords(coords.latitude, coords.longitude, accuracy ?? undefined);
      return;
    }

    if (!navigator.geolocation) {
      setError('Browser geolocation is unavailable. Enter verified latitude and longitude manually below.');
      return;
    }

    setSaving(true);
    navigator.geolocation.getCurrentPosition(
      async pos => {
        await saveConfirmedCoords(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
      },
      () => {
        setSaving(false);
        setError(
          'Browser GPS permission was denied or timed out. Enter verified LBRCE latitude & longitude manually in the fields below, check confirmation, and click Save.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <MapPin className="w-6 h-6 text-teal-600" />
          <span>Campus Geofence & Threshold Settings</span>
        </h2>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Configure verified campus coordinates for Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India.
        </p>
      </div>

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Live GPS Diagnostics Card */}
      <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Crosshair className="w-4 h-4 text-teal-600" />
            <h3 className="font-semibold text-sm text-slate-900">Live Device GPS Diagnostics</h3>
          </div>
          <button
            type="button"
            onClick={refreshLocation}
            className="text-xs font-medium text-teal-600 hover:text-teal-700 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Re-query Browser GPS</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <span className="text-slate-500">Device Latitude / Longitude</span>
            <p className="font-mono font-semibold text-slate-800">
              {coords ? `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}` : 'Awaiting GPS...'}
            </p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <span className="text-slate-500">GPS Accuracy</span>
            <p className="font-mono font-semibold text-slate-800">
              {accuracy ? `±${Math.round(accuracy)} m` : 'Awaiting lock...'}
            </p>
          </div>

          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
            <span className="text-slate-500">Haversine Distance to Campus</span>
            <p className="font-mono font-semibold text-slate-800">
              {locationVerification?.distanceMeters !== undefined &&
              locationVerification.distanceMeters >= 0
                ? `${locationVerification.distanceMeters} m`
                : 'Unverified'}
            </p>
          </div>
        </div>

        <div
          className={`p-3 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            locationVerification?.isVerified
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>Backend Verification: </strong>
              {locationVerification?.reason ||
                'Enter and confirm verified LBRCE coordinates below to enable campus geofence matching.'}
            </span>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={confirmLiveDeviceCoordinatesNow}
            className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-400 text-white rounded-lg text-xs font-semibold shrink-0 transition cursor-pointer"
          >
            {saving ? 'Confirming...' : 'Use & Confirm My Current GPS'}
          </button>
        </div>
      </div>

      {/* Geofence Configuration Form */}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5"
      >
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-teal-600" />
            <h3 className="font-semibold text-sm text-slate-900">
              Authorized Campus & FaceNet Threshold Configuration
            </h3>
          </div>
          <span className="text-xs text-slate-500">
            Status: {settings?.coordinates_confirmed ? 'Confirmed' : 'Pending Admin Confirmation'}
          </span>
        </div>

        <div className="space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Campus Institution Name</label>
            <input
              type="text"
              value={campusName}
              onChange={e => setCampusName(e.target.value)}
              required
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 focus:ring-1 focus:ring-teal-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Verified Campus Latitude (° N)
              </label>
              <input
                type="text"
                placeholder="Enter verified LBRCE latitude (e.g., from on-site GPS survey)"
                value={campusLatitude}
                onChange={e => setCampusLatitude(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900 focus:ring-1 focus:ring-teal-500"
              />
              <span className="text-[11px] text-slate-500 mt-1 block">
                Not pre-filled with unverified coordinates. Enter surveyed LBRCE Mylavaram latitude.
              </span>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Verified Campus Longitude (° E)
              </label>
              <input
                type="text"
                placeholder="Enter verified LBRCE longitude (e.g., from on-site GPS survey)"
                value={campusLongitude}
                onChange={e => setCampusLongitude(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono text-slate-900 focus:ring-1 focus:ring-teal-500"
              />
              <span className="text-[11px] text-slate-500 mt-1 block">
                Enter surveyed LBRCE Mylavaram longitude and check confirmation below.
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={coordinatesConfirmed}
                onChange={e => setCoordinatesConfirmed(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-teal-600 rounded cursor-pointer"
              />
              <div>
                <span className="font-semibold text-slate-900">
                  Administrator Coordinate Verification Confirmation
                </span>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                  I confirm that the latitude and longitude entered above are verified physical coordinates for{' '}
                  <strong>Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India</strong>.
                  Until confirmed, the backend blocks all attendance writes.
                </p>
              </div>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div>
              <div className="flex items-center justify-between font-medium text-slate-700 mb-1 tabular-nums">
                <span>Permitted Campus Radius</span>
                <span className="font-mono text-teal-700 font-bold">{allowedRadius} m</span>
              </div>
              <input
                type="range"
                min="25"
                max="1000"
                step="25"
                value={allowedRadius}
                onChange={e => setAllowedRadius(parseInt(e.target.value, 10))}
                className="w-full accent-teal-600 cursor-pointer"
              />
              <span className="text-[11px] text-slate-500">Initialized to 100 metres</span>
            </div>

            <div>
              <div className="flex items-center justify-between font-medium text-slate-700 mb-1 tabular-nums">
                <span>Max GPS Uncertainty</span>
                <span className="font-mono text-teal-700 font-bold">±{minAccuracy} m</span>
              </div>
              <input
                type="range"
                min="25"
                max="2000"
                step="25"
                value={minAccuracy}
                onChange={e => setMinAccuracy(parseInt(e.target.value, 10))}
                className="w-full accent-teal-600 cursor-pointer"
              />
              <span className="text-[11px] text-slate-500">
                Use ±500m–±1000m for desktop Wi-Fi; ±60m for mobile GPS
              </span>
            </div>

            <div>
              <div className="flex items-center justify-between font-medium text-slate-700 mb-1 tabular-nums">
                <span>FaceNet Cosine Threshold</span>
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
              <span className="text-[11px] text-slate-500">
                Calibrated on LBRCE val split: 0.960
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100">
            <label className="flex items-center justify-between cursor-pointer">
              <div>
                <span className="font-semibold text-slate-800">
                  Enforce Server-Side Haversine Geofencing
                </span>
                <p className="text-slate-500 text-[11px]">
                  Backend validates spherical Haversine distance before every attendance write. A face match alone never marks attendance.
                </p>
              </div>
              <input
                type="checkbox"
                checked={restrictionEnabled}
                onChange={e => setRestrictionEnabled(e.target.checked)}
                className="w-4 h-4 accent-teal-600 rounded cursor-pointer"
              />
            </label>
          </div>
        </div>

        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-300 text-white font-semibold rounded-xl text-xs transition shadow-xs flex items-center gap-2 cursor-pointer"
          >
            {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Campus & Threshold Settings</span>
          </button>
        </div>
      </form>

      <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1.5">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
          <ShieldCheck className="w-4 h-4 text-teal-600" />
          <span>Security & Threat-Model Note</span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500">
          All geofence checks execute server-side using the Haversine formula prior to SQLite insertion. Client browser geolocation can still be spoofed on rooted devices or developer tools; production deployments should pair campus Wi-Fi BSSID / subnet attestation or classroom TOTP beacons alongside biometric liveness detection.
        </p>
      </div>
    </div>
  );
}
