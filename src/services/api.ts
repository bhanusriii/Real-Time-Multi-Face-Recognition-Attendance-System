export type UserRole = 'admin' | 'faculty';

export interface AuthUser {
  id: number;
  user_id: number;
  name: string;
  username: string;
  email: string;
  role: UserRole;
  department: string;
  is_active: boolean;
  last_login_at: string | null;
  created_at?: string;
}

export interface StudentData {
  student_id: number;
  name: string;
  roll_number: string;
  department: string;
  section: string;
  photo_url?: string | null;
  sample_count?: number;
  created_at: string;
}

export interface CampusSettings {
  campus_name: string;
  campus_latitude: number | null;
  campus_longitude: number | null;
  coordinates_confirmed: boolean;
  allowed_radius: number;
  minimum_location_accuracy: number;
  location_restriction_enabled: boolean;
  recognition_threshold: number;
}

export interface LocationVerification {
  isVerified: boolean;
  coordinatesConfirmed: boolean;
  distanceMeters: number;
  allowedRadiusMeters: number;
  accuracyMeters?: number;
  minimumAccuracyMeters: number;
  reason: string;
  campusName: string;
  clientCoordinates: { latitude: number | null; longitude: number | null };
  campusCoordinates: { latitude: number | null; longitude: number | null };
}

export interface AttendanceRecord {
  attendance_id: number;
  student_id: number;
  name: string;
  roll_number: string;
  department: string;
  section: string;
  session_id: number;
  session_name: string;
  attendance_date: string;
  attendance_time: string;
  status: string;
  recognition_confidence: number;
  location_verified: number;
  distance_from_campus: number;
  method: string;
  created_at: string;
}

export interface DashboardResponse {
  totalStudents: number;
  presentToday: number;
  absentToday: number;
  attendancePercentage: number;
  recentRecords: AttendanceRecord[];
  trends: { date: string; present: number; total: number }[];
  departmentBreakdown: { department: string; total: number; present: number }[];
  campusSettings: CampusSettings;
  userSummary?: {
    totalUsers: number;
    activeFaculty: number;
    activeAdmins: number;
  };
}

const API_BASE = '/api';
const SESSION_STORAGE_KEY = 'lbrce_auth_session_v1';

interface StoredClientSession {
  token: string;
  csrfToken: string;
}

export function getStoredClientSession(): StoredClientSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.token) {
      return { token: String(parsed.token), csrfToken: String(parsed.csrfToken || '') };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredClientSession(token: string, csrfToken: string): void {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token, csrfToken }));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredClientSession(): void {
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const stored = getStoredClientSession();
  const headers = new Headers(init.headers || {});

  if (stored?.token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${stored.token}`);
  }
  if (stored?.csrfToken && !headers.has('X-CSRF-Token')) {
    headers.set('X-CSRF-Token', stored.csrfToken);
  }

  return fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });
}

/**
 * Safely parses JSON from an HTTP response, gracefully handling reverse-proxy HTML error pages
 * and dispatching session-expiration events on HTTP 401.
 */
async function parseJsonResponse<T>(
  res: Response,
  fallbackError: string,
  options?: { isLoginAttempt?: boolean; forbiddenMessage?: string }
): Promise<T> {
  const rawText = await res.text();
  let parsed: any = null;

  if (rawText && rawText.trim().length > 0) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (res.status === 401) {
        if (!options?.isLoginAttempt) {
          clearStoredClientSession();
          window.dispatchEvent(new CustomEvent('lbrce:auth-expired'));
        }
        throw new Error(
          options?.isLoginAttempt
            ? 'Invalid credentials. Please verify your email/username and password.'
            : 'Your session has expired. Please sign in again.'
        );
      }
      if (res.status === 403) {
        throw new Error(
          options?.forbiddenMessage ||
            'Forbidden: Administrator privileges are required for this action.'
        );
      }
      if (res.status === 413) {
        throw new Error(
          'Uploaded file is too large for the network proxy. Please use a smaller image or video.'
        );
      }
      if (res.status === 429) {
        throw new Error('Too many failed login attempts. Please wait a few minutes and try again.');
      }
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        throw new Error('Backend server is temporarily reloading. Please try again in a few seconds.');
      }
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !options?.isLoginAttempt) {
      clearStoredClientSession();
      window.dispatchEvent(new CustomEvent('lbrce:auth-expired'));
    }
    throw new Error(parsed?.message || parsed?.error || `${fallbackError} (HTTP ${res.status})`);
  }

  return parsed as T;
}

// ============================================================================
// AUTHENTICATION & USER MANAGEMENT APIs
// ============================================================================

export async function fetchAuthSetupStatus(): Promise<{ hasAdmin: boolean }> {
  const res = await apiFetch('/auth/setup-status');
  return parseJsonResponse<{ hasAdmin: boolean }>(res, 'Failed to check authentication setup', {
    isLoginAttempt: true,
  });
}

export async function bootstrapInitialAdminApi(payload: {
  setup_token: string;
  name: string;
  username: string;
  email: string;
  password: string;
}): Promise<{ user: AuthUser; token: string; csrf_token: string }> {
  const res = await apiFetch('/auth/bootstrap-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{
    success: boolean;
    user: AuthUser;
    token: string;
    csrf_token: string;
  }>(res, 'Initial administrator setup failed', {
    isLoginAttempt: true,
    forbiddenMessage:
      'Invalid Server Setup Token. Enter the exact 40-character token from .admin_setup_token or ADMIN_SETUP_TOKEN.',
  });
  saveStoredClientSession(data.token, data.csrf_token);
  return data;
}

export async function loginApi(
  identifier: string,
  password: string
): Promise<{ user: AuthUser; token: string; csrf_token: string }> {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const data = await parseJsonResponse<{
    success: boolean;
    user: AuthUser;
    token: string;
    csrf_token: string;
  }>(res, 'Sign-in failed', { isLoginAttempt: true });
  saveStoredClientSession(data.token, data.csrf_token);
  return data;
}

export async function fetchCurrentUserApi(): Promise<{ user: AuthUser; csrf_token: string }> {
  const res = await apiFetch('/auth/me');
  const data = await parseJsonResponse<{
    authenticated: boolean;
    user: AuthUser;
    csrf_token: string;
  }>(res, 'Session check failed', { isLoginAttempt: true });
  const existing = getStoredClientSession();
  if (existing?.token && data.csrf_token) {
    saveStoredClientSession(existing.token, data.csrf_token);
  }
  return data;
}

export async function forgotPasswordResetApi(payload: {
  identifier: string;
  recovery_token: string;
  new_password: string;
}): Promise<{ success: boolean; username: string; message: string }> {
  const res = await apiFetch('/auth/forgot-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ success: boolean; username: string; message: string }>(
    res,
    'Password recovery failed',
    {
      isLoginAttempt: true,
      forbiddenMessage:
        'Invalid Server Recovery Token. Enter the exact 40-character one-time token from .password_recovery_token or PASSWORD_RECOVERY_TOKEN.',
    }
  );
}

export async function changeOwnPasswordApi(payload: {
  current_password: string;
  new_password: string;
}): Promise<{ success: boolean; message: string }> {
  const res = await apiFetch('/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ success: boolean; message: string }>(res, 'Failed to update password');
}

export async function logoutApi(): Promise<void> {
  try {
    await apiFetch('/auth/logout', { method: 'POST' });
  } finally {
    clearStoredClientSession();
  }
}

export async function fetchUsersApi(): Promise<AuthUser[]> {
  const res = await apiFetch('/users');
  return parseJsonResponse<AuthUser[]>(res, 'Failed to fetch user accounts');
}

export async function createUserApi(payload: {
  name: string;
  username: string;
  email: string;
  password: string;
  role: UserRole;
  department?: string;
  is_active?: boolean;
}): Promise<{ user: AuthUser; message: string }> {
  const res = await apiFetch('/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ user: AuthUser; message: string }>(res, 'Failed to create user account');
}

export async function updateUserApi(
  userId: number,
  payload: {
    name?: string;
    email?: string;
    role?: UserRole;
    department?: string;
    is_active?: boolean;
  }
): Promise<{ user: AuthUser }> {
  const res = await apiFetch(`/users/${userId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<{ user: AuthUser }>(res, 'Failed to update user account');
}

export async function setUserStatusApi(
  userId: number,
  is_active: boolean
): Promise<{ user: AuthUser; message: string }> {
  const res = await apiFetch(`/users/${userId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_active }),
  });
  return parseJsonResponse<{ user: AuthUser; message: string }>(
    res,
    'Failed to change user status'
  );
}

export async function resetUserPasswordApi(
  userId: number,
  password: string
): Promise<{ message: string }> {
  const res = await apiFetch(`/users/${userId}/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  return parseJsonResponse<{ message: string }>(res, 'Failed to reset user password');
}

// ============================================================================
// ATTENDANCE, STUDENTS, ML ARTIFACTS & GEOFENCE APIs
// ============================================================================

export async function fetchDashboard(): Promise<DashboardResponse> {
  const res = await apiFetch('/dashboard');
  return parseJsonResponse<DashboardResponse>(res, 'Failed to fetch dashboard data');
}

export async function fetchMlEvaluationReport(): Promise<any> {
  const res = await apiFetch('/ml/report');
  return parseJsonResponse<any>(res, 'Failed to fetch ML evaluation report');
}

export async function fetchMlPlotDataUrl(plotName: string): Promise<string> {
  const res = await apiFetch(`/ml/plots/${encodeURIComponent(plotName)}`);
  if (!res.ok) {
    throw new Error(`Failed to load plot ${plotName}`);
  }
  const svgText = await res.text();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}

export async function reloadFaceGalleryApi(): Promise<{
  galleryCount: number;
  activeThreshold: number;
  message: string;
}> {
  const res = await apiFetch('/ml/reload-gallery', { method: 'POST' });
  return parseJsonResponse<{ galleryCount: number; activeThreshold: number; message: string }>(
    res,
    'Failed to reload biometric gallery'
  );
}

export async function fetchStudents(): Promise<StudentData[]> {
  const res = await apiFetch('/students');
  return parseJsonResponse<StudentData[]>(res, 'Failed to fetch students list');
}

export async function fetchStudent(id: number): Promise<StudentData> {
  const res = await apiFetch(`/students/${id}`);
  return parseJsonResponse<StudentData>(res, 'Failed to fetch student details');
}

export async function registerStudent(data: {
  name: string;
  roll_number: string;
  department: string;
  section?: string;
  photo_url?: string;
  embeddings?: number[][];
  images_base64?: string[];
}): Promise<{ student_id: number; message: string }> {
  const res = await apiFetch('/students', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  return parseJsonResponse<{ student_id: number; message: string }>(
    res,
    'Failed to register student'
  );
}

export interface BulkRegisterStudentPayload {
  name: string;
  roll_number: string;
  department: string;
  section?: string;
  photo_url?: string;
  embeddings: number[][];
}

export interface BulkRegisterStudentsResponse {
  success: boolean;
  registeredCount: number;
  skippedCount: number;
  registered: { student_id: number; roll_number: string; name: string }[];
  skipped: { roll_number: string; name: string; reason: string }[];
  message: string;
}

export async function bulkRegisterStudentsApi(
  students: BulkRegisterStudentPayload[]
): Promise<BulkRegisterStudentsResponse> {
  const res = await apiFetch('/students/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ students }),
  });
  return parseJsonResponse<BulkRegisterStudentsResponse>(res, 'Batch student registration failed');
}

export async function updateStudent(id: number, data: Partial<StudentData>): Promise<void> {
  const res = await apiFetch(`/students/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  await parseJsonResponse<any>(res, 'Failed to update student');
}

export async function deleteStudent(id: number): Promise<void> {
  const res = await apiFetch(`/students/${id}`, {
    method: 'DELETE',
  });
  await parseJsonResponse<any>(res, 'Failed to delete student');
}

export async function exportStudentsCsvApi(includeEmbeddings = false): Promise<Blob> {
  const qs = includeEmbeddings ? '?include_embeddings=true' : '';
  const res = await apiFetch(`/students/export${qs}`);
  if (!res.ok) {
    await parseJsonResponse<any>(res, 'Failed to export students CSV');
  }
  return res.blob();
}

export async function bulkUploadStudentPhotosApi(
  photos: { filename: string; roll_number?: string; data_url: string }[]
): Promise<{
  success: boolean;
  matched: number;
  unmatched: string[];
  updated: { student_id: number; roll_number: string; name: string }[];
  message: string;
}> {
  const res = await apiFetch('/students/photos/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photos }),
  });
  return parseJsonResponse(res, 'Failed to attach student photos');
}

export async function fetchLocationSettings(): Promise<CampusSettings> {
  const res = await apiFetch('/settings/location');
  return parseJsonResponse<CampusSettings>(res, 'Failed to fetch location settings');
}

export async function updateLocationSettings(
  settings: Partial<CampusSettings>
): Promise<CampusSettings> {
  const res = await apiFetch('/settings/location', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
  const json = await parseJsonResponse<{ success: boolean; settings: CampusSettings }>(
    res,
    'Failed to update location settings'
  );
  return json.settings;
}

export async function verifyLocation(coords?: {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
}): Promise<LocationVerification> {
  const res = await apiFetch('/location/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(coords || {}),
  });
  return parseJsonResponse<LocationVerification>(res, 'Location verification request failed');
}

export interface RecognitionResponsePayload {
  success: boolean;
  attendance_blocked?: boolean;
  message?: string;
  threshold_used: number;
  location: LocationVerification;
  results: {
    student_id?: number;
    name: string;
    roll_number?: string;
    department?: string;
    section?: string;
    similarity: number;
    confidence: number;
    is_recognized: boolean;
    status: 'MARKED_PRESENT' | 'ALREADY_MARKED' | 'LOCATION_BLOCKED' | 'UNKNOWN';
    box?: { x: number; y: number; width: number; height: number };
  }[];
  summary: {
    total_detected: number;
    recognized: number;
    newly_marked: number;
    already_marked: number;
    unknown: number;
    location_blocked?: number;
  };
}

export async function recognizeAndMarkAttendance(payload: {
  faces?: { embedding: number[]; box?: { x: number; y: number; width: number; height: number } }[];
  image_base64?: string;
  location?: { latitude?: number; longitude?: number; accuracy?: number };
  session_id?: number;
  method?: string;
  threshold_override?: number;
}): Promise<RecognitionResponsePayload> {
  const res = await apiFetch('/attendance/recognize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<RecognitionResponsePayload>(res, 'Recognition request failed');
}

export async function uploadMediaAttendance(payload: {
  faces?: { embedding: number[]; box?: { x: number; y: number; width: number; height: number } }[];
  image_base64?: string;
  media_type: 'PHOTO' | 'VIDEO';
  location?: { latitude?: number; longitude?: number; accuracy?: number };
  session_id?: number;
}): Promise<RecognitionResponsePayload> {
  const res = await apiFetch('/attendance/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<RecognitionResponsePayload>(res, 'Upload processing failed');
}

export async function fetchAttendanceRecords(filters?: {
  search?: string;
  date?: string;
  from_date?: string;
  to_date?: string;
  department?: string;
  status?: string;
  session_id?: number;
}): Promise<AttendanceRecord[]> {
  const params = new URLSearchParams();
  if (filters?.search) params.append('search', filters.search);
  if (filters?.date) params.append('date', filters.date);
  if (filters?.from_date) params.append('from_date', filters.from_date);
  if (filters?.to_date) params.append('to_date', filters.to_date);
  if (filters?.department) params.append('department', filters.department);
  if (filters?.status) params.append('status', filters.status);
  if (filters?.session_id) params.append('session_id', String(filters.session_id));

  const res = await apiFetch(`/attendance?${params.toString()}`);
  return parseJsonResponse<AttendanceRecord[]>(res, 'Failed to fetch attendance records');
}

export async function fetchAttendanceSessions(): Promise<
  { session_id: number; session_name: string; session_date: string; record_count: number }[]
> {
  const res = await apiFetch('/attendance/sessions');
  return parseJsonResponse<
    { session_id: number; session_name: string; session_date: string; record_count: number }[]
  >(res, 'Failed to fetch sessions');
}
