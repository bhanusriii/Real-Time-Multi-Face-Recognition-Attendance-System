import { useState, FormEvent } from 'react';
import {
  ScanFace,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  Lock,
  KeyRound,
  CheckCircle2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { forgotPasswordResetApi } from '../services/api.ts';

type AuthPanelMode = 'login' | 'forgot' | 'bootstrap';

export function LoginPage() {
  const { login, bootstrapAdmin, hasAdminSetup } = useAuth();

  const [panelMode, setPanelMode] = useState<AuthPanelMode>('login');

  // Standard Login Form State
  const [identifier, setIdentifier] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const [fieldErrors, setFieldErrors] = useState<{ identifier?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Forgot Password Recovery Form State
  const [recoveryIdentifier, setRecoveryIdentifier] = useState<string>('');
  const [recoveryToken, setRecoveryToken] = useState<string>('');
  const [showRecoveryToken, setShowRecoveryToken] = useState<boolean>(false);
  const [recoveryNewPassword, setRecoveryNewPassword] = useState<string>('');
  const [showRecoveryNewPassword, setShowRecoveryNewPassword] = useState<boolean>(false);
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState<string>('');
  const [showRecoveryConfirmPassword, setShowRecoveryConfirmPassword] = useState<boolean>(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoverySubmitting, setRecoverySubmitting] = useState<boolean>(false);

  // One-time token-protected initial Admin setup (shown ONLY when 0 admins exist in DB)
  const [setupToken, setSetupToken] = useState<string>('');
  const [showSetupToken, setShowSetupToken] = useState<boolean>(false);
  const [adminName, setAdminName] = useState<string>('');
  const [adminUsername, setAdminUsername] = useState<string>('');
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [adminPassword, setAdminPassword] = useState<string>('');
  const [showAdminPassword, setShowAdminPassword] = useState<boolean>(false);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [bootstrapSubmitting, setBootstrapSubmitting] = useState<boolean>(false);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const nextFieldErrors: { identifier?: string; password?: string } = {};
    if (!identifier.trim()) {
      nextFieldErrors.identifier = 'Please enter your institutional email or username.';
    }
    if (!password) {
      nextFieldErrors.password = 'Please enter your password.';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(identifier.trim(), password);
    } catch (err: any) {
      setFormError(
        err.message || 'Invalid credentials. Please verify your email/username and password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);

    if (!recoveryIdentifier.trim()) {
      setRecoveryError('Please enter your registered email address or username.');
      return;
    }
    if (!recoveryToken.trim()) {
      setRecoveryError(
        'Please enter your configured PASSWORD_RECOVERY_TOKEN or the one-time token from .password_recovery_token.'
      );
      return;
    }
    if (
      recoveryNewPassword.length < 8 ||
      !/[A-Za-z]/.test(recoveryNewPassword) ||
      !/[0-9]/.test(recoveryNewPassword)
    ) {
      setRecoveryError('New password must be at least 8 characters and include both letters and numbers.');
      return;
    }
    if (recoveryNewPassword !== recoveryConfirmPassword) {
      setRecoveryError('New password and confirm password do not match.');
      return;
    }

    setRecoverySubmitting(true);
    try {
      const res = await forgotPasswordResetApi({
        identifier: recoveryIdentifier.trim(),
        recovery_token: recoveryToken.trim(),
        new_password: recoveryNewPassword,
      });

      setIdentifier(res.username || recoveryIdentifier.trim());
      setPassword('');
      setRecoveryToken('');
      setRecoveryNewPassword('');
      setRecoveryConfirmPassword('');
      setFormError(null);
      setFormSuccess(res.message);
      setPanelMode('login');
    } catch (err: any) {
      setRecoveryError(err.message || 'Password reset failed. Verify your token and account identifier.');
    } finally {
      setRecoverySubmitting(false);
    }
  };

  const handleBootstrapSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBootstrapError(null);

    if (
      !setupToken.trim() ||
      !adminName.trim() ||
      !adminUsername.trim() ||
      !adminEmail.trim() ||
      !adminPassword
    ) {
      setBootstrapError('All fields including the server setup token are required.');
      return;
    }

    setBootstrapSubmitting(true);
    try {
      await bootstrapAdmin({
        setup_token: setupToken.trim(),
        name: adminName.trim(),
        username: adminUsername.trim(),
        email: adminEmail.trim(),
        password: adminPassword,
      });
    } catch (err: any) {
      setBootstrapError(err.message || 'Initial Administrator setup failed.');
    } finally {
      setBootstrapSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between">
      <div className="flex-1 flex items-center justify-center px-4 py-10 sm:px-6 lg:px-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
          {/* Left Institutional Context Panel (Desktop & Tablet) */}
          <div className="lg:col-span-5 bg-slate-900 text-white p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-8">
            <div className="space-y-6">
              <div className="inline-flex items-center gap-3">
                <div className="w-11 h-11 rounded-xl bg-teal-600 flex items-center justify-center shrink-0">
                  <ScanFace className="w-6 h-6 text-white" />
                </div>
                <div>
                  <p className="text-xs font-medium text-teal-400">
                    Computer Vision Attendance Platform
                  </p>
                  <p className="text-sm font-semibold text-slate-100">LBRCE · Mylavaram, AP</p>
                </div>
              </div>

              <div className="space-y-3">
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white text-balance">
                  Real-Time Multi-Face Recognition Attendance
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Lakireddy Bali Reddy College of Engineering institutional portal for classroom
                  biometric verification, Haversine campus geofencing, and attendance analytics.
                </p>
              </div>
            </div>

            <div className="space-y-3 pt-6 border-t border-slate-800 text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>
                  128-D L2-normalized FaceNet gallery with calibrated cosine threshold (τ* = 0.960)
                </span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>Mandatory server-side campus geofence verification before attendance writes</span>
              </div>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>Role-based access control for authorized Faculty and Administrators</span>
              </div>
            </div>
          </div>

          {/* Right Authentication Form Panel */}
          <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10 flex flex-col justify-center">
            <div className="w-full max-w-md mx-auto space-y-6">
              {/* Brand & Title */}
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700">
                    <ScanFace className="w-5 h-5" />
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                    Smart Attendance System
                  </h1>
                </div>
                <p className="text-sm font-medium text-slate-600">
                  {panelMode === 'forgot'
                    ? 'Reset Forgotten Account Password'
                    : 'Authorized Faculty and Admin Access Only'}
                </p>
              </div>

              {panelMode === 'login' && (
                <>
                  {formSuccess && (
                    <div
                      role="status"
                      className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start justify-between gap-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{formSuccess}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFormSuccess(null)}
                        aria-label="Dismiss message"
                        className="text-emerald-700 hover:text-emerald-950 p-0.5 rounded cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {formError && (
                    <div
                      role="alert"
                      className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2.5"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p>{formError}</p>
                          <button
                            type="button"
                            onClick={() => {
                              setRecoveryIdentifier(identifier.trim());
                              setRecoveryError(null);
                              setFormError(null);
                              setFormSuccess(null);
                              setPanelMode('forgot');
                            }}
                            className="font-semibold text-rose-900 underline hover:text-rose-950 cursor-pointer"
                          >
                            Forgot your password? Reset it here
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setFormError(null)}
                        aria-label="Clear error"
                        className="text-rose-600 hover:text-rose-900 p-0.5 rounded cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor="login-identifier"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Email or Username
                      </label>
                      <input
                        id="login-identifier"
                        type="text"
                        autoComplete="username"
                        value={identifier}
                        onChange={e => {
                          setIdentifier(e.target.value);
                          if (formError) setFormError(null);
                          if (fieldErrors.identifier) {
                            setFieldErrors(prev => ({ ...prev, identifier: undefined }));
                          }
                        }}
                        placeholder="faculty@lbrce.ac.in or username"
                        disabled={submitting}
                        className={`w-full px-3.5 py-2.5 text-sm rounded-xl border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 transition ${
                          fieldErrors.identifier ? 'border-rose-400' : 'border-slate-300'
                        }`}
                      />
                      {fieldErrors.identifier && (
                        <p className="mt-1.5 text-xs text-rose-600 font-medium">
                          {fieldErrors.identifier}
                        </p>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="login-password"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Password
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setRecoveryIdentifier(identifier.trim());
                            setRecoveryError(null);
                            setFormError(null);
                            setFormSuccess(null);
                            setPanelMode('forgot');
                          }}
                          className="text-xs font-semibold text-teal-700 hover:text-teal-800 focus-visible:outline-none focus-visible:underline cursor-pointer whitespace-nowrap"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={e => {
                            setPassword(e.target.value);
                            if (formError) setFormError(null);
                            if (fieldErrors.password) {
                              setFieldErrors(prev => ({ ...prev, password: undefined }));
                            }
                          }}
                          placeholder="Enter your account password"
                          disabled={submitting}
                          className={`w-full pl-3.5 pr-11 py-2.5 text-sm rounded-xl border bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 transition ${
                            fieldErrors.password ? 'border-rose-400' : 'border-slate-300'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(prev => !prev)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 cursor-pointer"
                        >
                          {showPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                      {fieldErrors.password && (
                        <p className="mt-1.5 text-xs text-rose-600 font-medium">
                          {fieldErrors.password}
                        </p>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full py-2.5 px-4 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-sm font-semibold rounded-xl transition flex items-center justify-center gap-2 min-h-[44px] cursor-pointer whitespace-nowrap"
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-teal-400" />
                          <span>Verifying Credentials...</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-4 h-4 text-teal-400" />
                          <span>Sign In</span>
                        </>
                      )}
                    </button>
                  </form>

                  {/* Safe One-Time Setup Notice ONLY when 0 Admin accounts exist */}
                  {!hasAdminSetup && (
                    <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-2.5">
                      <p className="font-semibold">Initial Administrator Setup Required</p>
                      <p className="text-amber-900 leading-relaxed">
                        No Administrator account exists yet (universal default passwords are
                        disabled). Provision the first Admin via{' '}
                        <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">
                          npm run setup-admin
                        </code>{' '}
                        or unlock one-time setup with your server{' '}
                        <code className="font-mono bg-amber-100 px-1 py-0.5 rounded">
                          ADMIN_SETUP_TOKEN
                        </code>
                        .
                      </p>
                      <button
                        type="button"
                        onClick={() => setPanelMode('bootstrap')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-900 hover:bg-amber-800 text-white font-medium rounded-lg transition cursor-pointer whitespace-nowrap"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Unlock One-Time Admin Setup</span>
                      </button>
                    </div>
                  )}

                  <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                    Faculty accounts are provisioned by College Administrators. Faculty can request a
                    reset from an Administrator, or Administrators can recover access using the
                    one-time server recovery token.
                  </div>
                </>
              )}

              {panelMode === 'forgot' && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                    Enter your registered email or username and your{' '}
                    <code className="font-mono text-slate-800">PASSWORD_RECOVERY_TOKEN</code> (or
                    single-use <code className="font-mono text-slate-800">.password_recovery_token</code>
                    ). Faculty members can also ask an Administrator to reset their password from
                    User Management.
                  </div>

                  {recoveryError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <span>{recoveryError}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRecoveryError(null)}
                        aria-label="Clear recovery error"
                        className="text-rose-600 hover:text-rose-900 p-0.5 rounded cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleForgotPasswordSubmit} noValidate className="space-y-3.5 text-xs">
                    <div>
                      <label
                        htmlFor="recovery-identifier"
                        className="block font-semibold text-slate-700 mb-1"
                      >
                        Registered Email or Username
                      </label>
                      <input
                        id="recovery-identifier"
                        type="text"
                        autoComplete="username"
                        value={recoveryIdentifier}
                        onChange={e => {
                          setRecoveryIdentifier(e.target.value);
                          if (recoveryError) setRecoveryError(null);
                        }}
                        placeholder="admin@lbrce.ac.in or username"
                        disabled={recoverySubmitting}
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-token"
                        className="block font-semibold text-slate-700 mb-1"
                      >
                        Server Recovery Token
                      </label>
                      <div className="relative">
                        <input
                          id="recovery-token"
                          type={showRecoveryToken ? 'text' : 'password'}
                          value={recoveryToken}
                          onChange={e => {
                            setRecoveryToken(e.target.value);
                            if (recoveryError) setRecoveryError(null);
                          }}
                          placeholder="Enter PASSWORD_RECOVERY_TOKEN or .password_recovery_token"
                          disabled={recoverySubmitting}
                          className="w-full pl-3.5 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 font-mono bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRecoveryToken(p => !p)}
                          aria-label={showRecoveryToken ? 'Hide recovery token' : 'Show recovery token'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                        >
                          {showRecoveryToken ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-new-password"
                        className="block font-semibold text-slate-700 mb-1"
                      >
                        New Password (min 8 chars, letters + numbers)
                      </label>
                      <div className="relative">
                        <input
                          id="recovery-new-password"
                          type={showRecoveryNewPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={recoveryNewPassword}
                          onChange={e => {
                            setRecoveryNewPassword(e.target.value);
                            if (recoveryError) setRecoveryError(null);
                          }}
                          placeholder="Enter new strong password"
                          disabled={recoverySubmitting}
                          className="w-full pl-3.5 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRecoveryNewPassword(p => !p)}
                          aria-label={showRecoveryNewPassword ? 'Hide new password' : 'Show new password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                        >
                          {showRecoveryNewPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="recovery-confirm-password"
                        className="block font-semibold text-slate-700 mb-1"
                      >
                        Confirm New Password
                      </label>
                      <div className="relative">
                        <input
                          id="recovery-confirm-password"
                          type={showRecoveryConfirmPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          value={recoveryConfirmPassword}
                          onChange={e => {
                            setRecoveryConfirmPassword(e.target.value);
                            if (recoveryError) setRecoveryError(null);
                          }}
                          placeholder="Re-enter new password"
                          disabled={recoverySubmitting}
                          className="w-full pl-3.5 pr-11 py-2.5 text-sm rounded-xl border border-slate-300 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowRecoveryConfirmPassword(p => !p)}
                          aria-label={
                            showRecoveryConfirmPassword
                              ? 'Hide confirm password'
                              : 'Show confirm password'
                          }
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded-lg cursor-pointer"
                        >
                          {showRecoveryConfirmPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPanelMode('login');
                          setRecoveryError(null);
                        }}
                        className="px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer whitespace-nowrap"
                      >
                        Back to Sign In
                      </button>
                      <button
                        type="submit"
                        disabled={recoverySubmitting}
                        className="flex-1 py-2.5 px-4 min-h-[42px] bg-teal-600 hover:bg-teal-500 disabled:bg-slate-400 text-white font-semibold rounded-xl flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                      >
                        {recoverySubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Resetting...</span>
                          </>
                        ) : (
                          <>
                            <KeyRound className="w-4 h-4" />
                            <span>Reset Password</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {panelMode === 'bootstrap' && (
                /* Token-Protected One-Time Initial Admin Bootstrap Form */
                <div className="space-y-4">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                    Enter the secret one-time token from{' '}
                    <code className="font-mono text-slate-800">.admin_setup_token</code> or{' '}
                    <code className="font-mono text-slate-800">ADMIN_SETUP_TOKEN</code>. Once the
                    first Administrator is created, this setup endpoint locks permanently.
                  </div>

                  {bootstrapError && (
                    <div
                      role="alert"
                      className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
                    >
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{bootstrapError}</span>
                    </div>
                  )}

                  <form onSubmit={handleBootstrapSubmit} className="space-y-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Server Setup Token
                      </label>
                      <div className="relative">
                        <input
                          type={showSetupToken ? 'text' : 'password'}
                          value={setupToken}
                          onChange={e => setSetupToken(e.target.value)}
                          placeholder="Paste 40-character token from .admin_setup_token"
                          required
                          className="w-full pl-3 pr-10 py-2 rounded-lg border border-slate-300 font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSetupToken(p => !p)}
                          aria-label={showSetupToken ? 'Hide setup token' : 'Show setup token'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          {showSetupToken ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Full Name</label>
                        <input
                          type="text"
                          value={adminName}
                          onChange={e => setAdminName(e.target.value)}
                          placeholder="Dr. K. Ramesh"
                          required
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Username</label>
                        <input
                          type="text"
                          value={adminUsername}
                          onChange={e => setAdminUsername(e.target.value)}
                          placeholder="admin_lbrce"
                          required
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Institutional Email
                      </label>
                      <input
                        type="email"
                        value={adminEmail}
                        onChange={e => setAdminEmail(e.target.value)}
                        placeholder="admin@lbrce.ac.in"
                        required
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Strong Password (min 8 chars, letters + numbers)
                      </label>
                      <div className="relative">
                        <input
                          type={showAdminPassword ? 'text' : 'password'}
                          value={adminPassword}
                          onChange={e => setAdminPassword(e.target.value)}
                          placeholder="Create a strong administrator password"
                          required
                          className="w-full pl-3 pr-10 py-2 rounded-lg border border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminPassword(p => !p)}
                          aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                        >
                          {showAdminPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPanelMode('login');
                          setBootstrapError(null);
                        }}
                        className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 font-medium cursor-pointer whitespace-nowrap"
                      >
                        Back to Login
                      </button>
                      <button
                        type="submit"
                        disabled={bootstrapSubmitting}
                        className="flex-1 py-2 px-4 bg-teal-600 hover:bg-teal-500 disabled:bg-slate-400 text-white font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                      >
                        {bootstrapSubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Provisioning...</span>
                          </>
                        ) : (
                          <span>Create Initial Admin</span>
                        )}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="py-4 text-center text-xs text-slate-500 border-t border-slate-200 bg-white">
        Lakireddy Bali Reddy College of Engineering (LBRCE) · Department of AI &amp; Data Science ·
        Mylavaram, AP
      </footer>
    </div>
  );
}
