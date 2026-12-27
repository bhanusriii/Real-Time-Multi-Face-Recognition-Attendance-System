import { useState, useEffect, FormEvent } from 'react';
import {
  ScanFace,
  MapPin,
  Calendar,
  Clock,
  UserCheck,
  AlertTriangle,
  Menu,
  X,
  Info,
  LogOut,
  KeyRound,
  Eye,
  EyeOff,
  Loader2,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { AuthUser, LocationVerification, changeOwnPasswordApi } from '../services/api.ts';

interface HeaderProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  locationVerification: LocationVerification | null;
  locationLoading: boolean;
  gpsError: string | null;
  refreshLocation: () => void;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;
  onNavigateToLocationSettings: () => void;
}

export function Header({
  user,
  onLogout,
  locationVerification,
  locationLoading,
  gpsError,
  refreshLocation,
  mobileMenuOpen,
  setMobileMenuOpen,
  onNavigateToLocationSettings,
}: HeaderProps) {
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // Self-Service Change Password Modal State
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const [time, setTime] = useState(
    new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setTime(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const campusCoords = locationVerification?.campusCoordinates;
  const coordsConfirmed = locationVerification?.coordinatesConfirmed;
  const isAdmin = user.role === 'admin';

  const handleSignOut = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const openChangePasswordModal = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwdError(null);
    setPwdSuccess(null);
    setShowPasswordModal(true);
  };

  const handleChangePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (!currentPassword) {
      setPwdError('Please enter your current password.');
      return;
    }
    if (
      newPassword.length < 8 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      setPwdError('New password must be at least 8 characters and include both letters and numbers.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('New password and confirmation do not match.');
      return;
    }
    if (currentPassword === newPassword) {
      setPwdError('New password must be different from your current password.');
      return;
    }

    setPwdSaving(true);
    try {
      const res = await changeOwnPasswordApi({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setPwdSuccess(res.message);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      setPwdError(err.message || 'Failed to update password.');
    } finally {
      setPwdSaving(false);
    }
  };

  return (
    <header className="bg-slate-900 border-b border-slate-800 text-white sticky top-0 z-30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-3">
          {/* Left Brand info */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="md:hidden p-2 text-slate-300 hover:text-white rounded-lg focus:outline-none cursor-pointer"
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-teal-600 flex items-center justify-center font-bold text-white shrink-0">
                <ScanFace className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
                  Smart Attendance System
                </h1>
                <p className="text-xs text-slate-400 hidden sm:block truncate">
                  Lakireddy Bali Reddy College of Engineering (LBRCE) · Mylavaram, AP
                </p>
              </div>
            </div>
          </div>

          {/* Right Header items */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Date & Time display */}
            <div className="hidden xl:flex items-center gap-2.5 text-xs text-slate-300 border-r border-slate-700 pr-3.5 tabular-nums">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-teal-400" />
                <span>{today}</span>
              </div>
              <span aria-hidden="true">·</span>
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-teal-400" />
                <span>{time}</span>
              </div>
            </div>

            {/* Interactive Campus Geofence Status Button */}
            <button
              onClick={() => setShowLocationModal(true)}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer border whitespace-nowrap ${
                locationLoading
                  ? 'bg-amber-950/60 border-amber-800/80 text-amber-300'
                  : locationVerification?.isVerified
                  ? 'bg-emerald-950/60 border-emerald-800/80 text-emerald-300'
                  : !coordsConfirmed
                  ? 'bg-amber-950/60 border-amber-800/80 text-amber-300'
                  : 'bg-rose-950/60 border-rose-800/80 text-rose-300'
              }`}
              title="Inspect Campus GPS Verification Status"
            >
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline truncate max-w-[140px]">
                {locationLoading
                  ? 'Checking GPS...'
                  : locationVerification?.isVerified
                  ? 'Campus Verified'
                  : !coordsConfirmed
                  ? 'Setup Coords'
                  : 'Outside Campus'}
              </span>
              <Info className="w-3 h-3 opacity-60 hidden sm:inline" />
            </button>

            {/* Logged-in User Identity & Role */}
            <div className="hidden md:flex items-center gap-2 text-xs border-l border-slate-700 pl-3">
              <UserCheck className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <div className="leading-tight">
                <div className="font-semibold text-slate-100 max-w-[140px] truncate">
                  {user.name}
                </div>
                <div className="text-[11px] text-teal-400 font-medium">
                  {isAdmin ? 'Administrator' : 'Faculty'}
                </div>
              </div>
            </div>

            {/* Self-Service Change Password Button */}
            <button
              type="button"
              onClick={openChangePasswordModal}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 transition cursor-pointer whitespace-nowrap"
              title="Change your account password"
            >
              <KeyRound className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <span className="hidden sm:inline">Change Password</span>
            </button>

            {/* Sign Out Button */}
            <button
              type="button"
              onClick={handleSignOut}
              disabled={loggingOut}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white border border-slate-700 transition cursor-pointer whitespace-nowrap"
              title="Sign out of Smart Attendance System"
            >
              <LogOut className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span>{loggingOut ? 'Signing Out...' : 'Logout'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Self-Service Change Password Modal */}
      {showPasswordModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 text-slate-100 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-teal-400" />
                <div>
                  <h3 className="font-semibold text-base">Change Account Password</h3>
                  <p className="text-xs text-slate-400">
                    Signed in as {user.name} (@{user.username})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswordModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-md cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pwdSuccess && (
              <div
                role="status"
                className="mb-3.5 p-3 rounded-lg bg-emerald-950/50 border border-emerald-800/70 text-emerald-300 text-xs flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <span>{pwdSuccess}</span>
              </div>
            )}

            {pwdError && (
              <div
                role="alert"
                className="mb-3.5 p-3 rounded-lg bg-rose-950/50 border border-rose-800/70 text-rose-300 text-xs flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{pwdError}</span>
              </div>
            )}

            <form onSubmit={handleChangePasswordSubmit} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-medium text-slate-300 mb-1">Current Password</label>
                <div className="relative">
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                    placeholder="Enter your current password"
                    disabled={pwdSaving}
                    className="w-full pl-3 pr-10 py-2.5 text-sm rounded-lg bg-slate-800 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(p => !p)}
                    aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  New Password (min 8 chars, letters + numbers)
                </label>
                <div className="relative">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="Enter new strong password"
                    disabled={pwdSaving}
                    className="w-full pl-3 pr-10 py-2.5 text-sm rounded-lg bg-slate-800 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(p => !p)}
                    aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    disabled={pwdSaving}
                    className="w-full pl-3 pr-10 py-2.5 text-sm rounded-lg bg-slate-800 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(p => !p)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="flex-1 py-2.5 px-3 min-h-[40px] text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 transition cursor-pointer whitespace-nowrap"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={pwdSaving}
                  className="flex-1 py-2.5 px-3 min-h-[40px] text-xs font-semibold bg-teal-600 hover:bg-teal-500 disabled:bg-slate-600 text-white rounded-lg transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {pwdSaving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Updating...</span>
                    </>
                  ) : (
                    <span>Update Password</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Geofence Info Modal */}
      {showLocationModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 text-slate-100 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <div className="flex items-center gap-2">
                <MapPin className="w-5 h-5 text-teal-400" />
                <h3 className="font-semibold text-base">Campus Geofence Verification</h3>
              </div>
              <button
                onClick={() => setShowLocationModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-sm">
              <div className="p-3 rounded-lg bg-slate-800/80 border border-slate-700">
                <p className="text-xs text-slate-400 mb-1">Authorized Institution</p>
                <p className="font-medium text-white">
                  {locationVerification?.campusName ||
                    'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, AP'}
                </p>
                <p className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                  {coordsConfirmed &&
                  campusCoords?.latitude !== null &&
                  campusCoords?.longitude !== null
                    ? `Confirmed Coords: ${campusCoords?.latitude?.toFixed(6)}° N, ${campusCoords?.longitude?.toFixed(6)}° E (Radius: ${locationVerification?.allowedRadiusMeters ?? 100}m)`
                    : 'Coordinates not yet confirmed by administrator'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                <div className="p-2.5 rounded-lg bg-slate-800 border border-slate-700">
                  <span className="text-slate-400">Attendance Write Access:</span>
                  <p className="font-semibold mt-0.5 text-slate-200">
                    {locationVerification?.isVerified ? 'Authorized' : 'Blocked by Backend'}
                  </p>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-800 border border-slate-700">
                  <span className="text-slate-400">Haversine Distance:</span>
                  <p className="font-semibold mt-0.5 text-slate-200">
                    {locationVerification?.distanceMeters !== undefined &&
                    locationVerification.distanceMeters >= 0
                      ? `${locationVerification.distanceMeters} m`
                      : 'Unavailable'}
                  </p>
                </div>
              </div>

              {locationVerification?.reason && (
                <div
                  className={`p-2.5 rounded-lg text-xs border ${
                    locationVerification.isVerified
                      ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300'
                      : 'bg-rose-950/40 border-rose-800/60 text-rose-300'
                  }`}
                >
                  {locationVerification.reason}
                </div>
              )}

              {gpsError && (
                <div className="p-2.5 rounded-lg text-xs bg-amber-950/40 border border-amber-800/60 text-amber-300 flex items-start gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{gpsError}</span>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  onClick={refreshLocation}
                  className="flex-1 py-2 px-3 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-white rounded-lg transition border border-slate-700 cursor-pointer whitespace-nowrap"
                >
                  Refresh GPS
                </button>
                {isAdmin && (
                  <button
                    onClick={() => {
                      setShowLocationModal(false);
                      onNavigateToLocationSettings();
                    }}
                    className="flex-1 py-2 px-3 text-xs font-medium bg-teal-600 hover:bg-teal-500 text-white rounded-lg transition cursor-pointer whitespace-nowrap"
                  >
                    Configure Geofence
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
