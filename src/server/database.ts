import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import crypto from 'node:crypto';
import fs from 'node:fs';

const DB_PATH = path.resolve(process.cwd(), 'attendance.db');
const BOOTSTRAP_TOKEN_PATH = path.resolve(process.cwd(), '.admin_setup_token');
const RECOVERY_TOKEN_PATH = path.resolve(process.cwd(), '.password_recovery_token');

const PBKDF2_ITERATIONS = 210000;
const PBKDF2_KEYLEN = 64;
const PBKDF2_DIGEST = 'sha256';
const PASSWORD_ALGO = 'pbkdf2_sha256_210000';

const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_PER_IDENTIFIER = 5;
const MAX_FAILED_PER_IP = 12;

const DUMMY_SALT_HEX = crypto.randomBytes(32).toString('hex');

export type UserRole = 'admin' | 'faculty';

export interface PublicUser {
  id: number;
  user_id: number;
  name: string;
  username: string;
  email: string;
  role: UserRole;
  department: string;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export interface AuthenticatedSession {
  user: PublicUser;
  csrf_token: string;
  expires_at: string;
}

export interface Student {
  student_id: number;
  name: string;
  roll_number: string;
  department: string;
  section: string;
  photo_url?: string;
  created_at: string;
}

export interface FaceEmbedding {
  embedding_id: number;
  student_id: number;
  embedding_json: string;
  image_sample_index: number;
  created_at: string;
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

export function validatePasswordStrength(password: string): string | null {
  if (!password || password.length < 8) {
    return 'Password must be at least 8 characters long';
  }
  if (password.length > 128) {
    return 'Password must not exceed 128 characters';
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include both letters and numbers';
  }
  return null;
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_STUDENT_PHOTO_DATA_URL_CHARS = 2_800_000;

export function isSafeImageDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 24 &&
    value.length <= MAX_STUDENT_PHOTO_DATA_URL_CHARS &&
    SAFE_IMAGE_DATA_URL_RE.test(value.trim())
  );
}

export class AttendanceDatabase {
  private db: DatabaseSync;

  constructor(customDbPath?: string) {
    this.db = new DatabaseSync(customDbPath || DB_PATH);
    this.initTables();
    this.migrateAuthSchema();
    this.seedDefaults();
  }

  /**
   * Self-heals SQLite connection & schema if attendance.db was deleted at runtime.
   */
  private ensureDatabaseReady() {
    if (!fs.existsSync(DB_PATH)) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors on unlinked file
      }
      this.db = new DatabaseSync(DB_PATH);
      this.initTables();
      this.migrateAuthSchema();
      this.seedDefaults();
    }
  }

  private initTables() {
    this.db.exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS users (
        user_id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL DEFAULT '',
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        password_algo TEXT NOT NULL DEFAULT 'pbkdf2_sha256_210000',
        role TEXT NOT NULL DEFAULT 'faculty',
        department TEXT DEFAULT 'Artificial Intelligence & Data Science',
        is_active INTEGER NOT NULL DEFAULT 1,
        last_login_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS auth_sessions (
        session_token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        csrf_token TEXT NOT NULL,
        ip_address TEXT,
        user_agent TEXT,
        expires_at TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS login_attempts (
        attempt_id INTEGER PRIMARY KEY AUTOINCREMENT,
        identifier TEXT NOT NULL,
        ip_address TEXT NOT NULL,
        attempted_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        student_id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        roll_number TEXT UNIQUE NOT NULL,
        department TEXT NOT NULL,
        section TEXT DEFAULT 'A',
        photo_url TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS face_embeddings (
        embedding_id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id INTEGER NOT NULL,
        embedding_json TEXT NOT NULL,
        image_sample_index INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (student_id) REFERENCES students(student_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS attendance_sessions (
        session_id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_name TEXT NOT NULL,
        session_date TEXT NOT NULL,
        created_by TEXT DEFAULT 'Admin',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS attendance (
        attendance_id INTEGER PRIMARY KEY AUTOINCREMENT,
        student_id INTEGER NOT NULL,
        session_id INTEGER NOT NULL,
        attendance_date TEXT NOT NULL,
        attendance_time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PRESENT',
        recognition_confidence REAL,
        location_verified INTEGER NOT NULL DEFAULT 1,
        distance_from_campus REAL,
        method TEXT DEFAULT 'LIVE_CAMERA',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (student_id) REFERENCES students(student_id) ON DELETE CASCADE,
        FOREIGN KEY (session_id) REFERENCES attendance_sessions(session_id) ON DELETE CASCADE,
        UNIQUE(student_id, session_id, attendance_date)
      );

      CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(attendance_date);
      CREATE INDEX IF NOT EXISTS idx_students_roll ON students(roll_number);
      CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_login_attempts_time ON login_attempts(attempted_at);
    `);
  }

  /**
   * Non-destructive migration for existing `users` tables without touching students,
   * face_embeddings, attendance records, or campus geofence settings.
   */
  private migrateAuthSchema() {
    const columns = this.db.prepare('PRAGMA table_info(users)').all() as { name: string }[];
    const colNames = new Set(columns.map(c => c.name));

    if (!colNames.has('name')) {
      this.db.exec("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''");
    }
    if (!colNames.has('email')) {
      this.db.exec('ALTER TABLE users ADD COLUMN email TEXT');
    }
    if (!colNames.has('password_algo')) {
      this.db.exec("ALTER TABLE users ADD COLUMN password_algo TEXT NOT NULL DEFAULT 'scrypt_legacy'");
    }
    if (!colNames.has('department')) {
      this.db.exec(
        "ALTER TABLE users ADD COLUMN department TEXT DEFAULT 'Artificial Intelligence & Data Science'"
      );
    }
    if (!colNames.has('is_active')) {
      this.db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
    }
    if (!colNames.has('last_login_at')) {
      this.db.exec('ALTER TABLE users ADD COLUMN last_login_at DATETIME');
    }

    this.db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(email) WHERE email IS NOT NULL AND email != ''"
    );

    // Security hardening: purge ONLY any legacy auto-seeded default password ('admin123')
    // so zero universal default passwords exist in the database.
    const legacyAdmin = this.db
      .prepare('SELECT user_id, password_hash, salt, password_algo FROM users WHERE username = ?')
      .get('admin') as
      | { user_id: number; password_hash: string; salt: string; password_algo: string }
      | undefined;

    if (legacyAdmin) {
      const legacyScrypt = crypto.scryptSync('admin123', legacyAdmin.salt, 64).toString('hex');
      const legacyPbkdf2 = crypto
        .pbkdf2Sync('admin123', Buffer.from(legacyAdmin.salt, 'hex'), 100000, 32, 'sha256')
        .toString('hex');
      if (legacyAdmin.password_hash === legacyScrypt || legacyAdmin.password_hash === legacyPbkdf2) {
        this.db.prepare('DELETE FROM users WHERE user_id = ?').run(legacyAdmin.user_id);
        console.log(
          '[Security Migration] Removed legacy universal default account. Provision an Admin securely via `npm run setup-admin`, env vars, or one-time server setup token.'
        );
      }
    }
  }

  public derivePasswordHash(password: string, saltHex: string, algo = PASSWORD_ALGO): string {
    if (algo === 'scrypt_legacy') {
      return crypto.scryptSync(password, saltHex, 64).toString('hex');
    }
    return crypto
      .pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), PBKDF2_ITERATIONS, PBKDF2_KEYLEN, PBKDF2_DIGEST)
      .toString('hex');
  }

  private hashSessionToken(rawToken: string): string {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  private mapPublicUser(row: any): PublicUser {
    return {
      id: Number(row.user_id),
      user_id: Number(row.user_id),
      name: row.name || row.username,
      username: row.username,
      email: row.email || '',
      role: row.role === 'admin' ? 'admin' : 'faculty',
      department: row.department || 'Artificial Intelligence & Data Science',
      is_active: Number(row.is_active ?? 1) === 1,
      last_login_at: row.last_login_at || null,
      created_at: row.created_at,
    };
  }

  private seedDefaults() {
    // 1. Optional environment-configured initial Admin bootstrap (ONLY when 0 admins exist & no universal default password)
    this.bootstrapFromEnvOrPrepareSetupToken();

    // 2. Seed campus settings for Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, AP
    // Never invent campus coordinates: require explicit administrator entry & confirmation, default radius = 100m
    const getSettingStmt = this.db.prepare('SELECT value FROM settings WHERE key = ?');
    const setSettingStmt = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');

    const existingConfirmed = getSettingStmt.get('coordinates_confirmed') as { value: string } | undefined;
    if (!existingConfirmed) {
      setSettingStmt.run(
        'campus_name',
        'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India'
      );
      setSettingStmt.run('campus_latitude', '');
      setSettingStmt.run('campus_longitude', '');
      setSettingStmt.run('coordinates_confirmed', 'false');
      setSettingStmt.run('allowed_radius', '100');
      setSettingStmt.run('minimum_location_accuracy', '60');
      setSettingStmt.run('location_restriction_enabled', 'true');
      setSettingStmt.run('recognition_threshold', '0.96');
    } else {
      const defaultSettings: Record<string, string> = {
        campus_name: 'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India',
        campus_latitude: '',
        campus_longitude: '',
        coordinates_confirmed: 'false',
        allowed_radius: '100',
        minimum_location_accuracy: '60',
        location_restriction_enabled: 'true',
        recognition_threshold: '0.96',
      };
      for (const [key, val] of Object.entries(defaultSettings)) {
        const existing = getSettingStmt.get(key);
        if (!existing) {
          setSettingStmt.run(key, val);
        }
      }
    }

    const curThr = getSettingStmt.get('recognition_threshold') as { value: string } | undefined;
    if (curThr && parseFloat(curThr.value) === 0.6) {
      setSettingStmt.run('recognition_threshold', '0.96');
    }

    // 3. Ensure a default attendance session for today exists
    const today = new Date().toISOString().split('T')[0];
    const sessionStmt = this.db.prepare('SELECT session_id FROM attendance_sessions WHERE session_date = ?');
    const existingSession = sessionStmt.get(today);
    if (!existingSession) {
      const createSession = this.db.prepare(
        'INSERT INTO attendance_sessions (session_name, session_date, created_by) VALUES (?, ?, ?)'
      );
      createSession.run('Main Classroom Lecture - Period 1', today, 'System');
    }

    // 4. Restore real enrolled LBRCE student gallery from saved artifact if students table is empty
    const studentCountRow = this.db.prepare('SELECT COUNT(*) as count FROM students').get() as { count: number };
    if (studentCountRow.count === 0) {
      this.restoreEnrolledGalleryFromArtifact();
    }
  }

  private bootstrapFromEnvOrPrepareSetupToken() {
    const adminCount = this.getAdminCount();
    if (adminCount > 0) {
      if (fs.existsSync(BOOTSTRAP_TOKEN_PATH)) {
        try {
          fs.unlinkSync(BOOTSTRAP_TOKEN_PATH);
        } catch {
          // Ignore unlink error
        }
      }
      this.ensurePasswordRecoveryToken();
      return;
    }

    const envPwd = (process.env.INITIAL_ADMIN_PASSWORD || '').trim();
    const envEmail = (process.env.INITIAL_ADMIN_EMAIL || '').trim();
    const envUsername = (process.env.INITIAL_ADMIN_USERNAME || '').trim();
    const envName = (process.env.INITIAL_ADMIN_NAME || 'System Administrator').trim();

    if (
      envPwd.length >= 8 &&
      envPwd !== 'MY_INITIAL_ADMIN_PASSWORD' &&
      (envEmail.length > 0 || envUsername.length > 0)
    ) {
      const pwdErr = validatePasswordStrength(envPwd);
      if (!pwdErr) {
        this.createUser({
          name: envName,
          username: envUsername || envEmail.split('@')[0],
          email: envEmail || `${envUsername}@lbrce.ac.in`,
          password: envPwd,
          role: 'admin',
          department: 'Administration',
        });
        console.log('[Auth Bootstrap] Provisioned initial Administrator account from environment variables.');
        return;
      }
    }

    // Otherwise generate a server-only one-time setup token (never exposed via API)
    const configuredSetupToken = (process.env.ADMIN_SETUP_TOKEN || '').trim();
    if (!configuredSetupToken) {
      let fileToken = '';
      if (fs.existsSync(BOOTSTRAP_TOKEN_PATH)) {
        fileToken = fs.readFileSync(BOOTSTRAP_TOKEN_PATH, 'utf-8').trim();
      }
      if (!fileToken) {
        fileToken = crypto.randomBytes(20).toString('hex');
        fs.writeFileSync(BOOTSTRAP_TOKEN_PATH, `${fileToken}\n`, { mode: 0o600 });
      }
      console.log(
        `[Auth Bootstrap] No Admin account exists yet. Run \`npm run setup-admin\` or use one-time server ADMIN_SETUP_TOKEN from .admin_setup_token`
      );
    }
  }

  public getAdminCount(): number {
    this.ensureDatabaseReady();
    const row = this.db
      .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND is_active = 1")
      .get() as { count: number };
    return row.count;
  }

  public verifyBootstrapSetupToken(providedToken: string): boolean {
    if (this.getAdminCount() > 0) return false;
    const candidate = (providedToken || '').trim();
    if (!candidate) return false;

    let expected = (process.env.ADMIN_SETUP_TOKEN || '').trim();
    if (!expected && fs.existsSync(BOOTSTRAP_TOKEN_PATH)) {
      expected = fs.readFileSync(BOOTSTRAP_TOKEN_PATH, 'utf-8').trim();
    }
    if (!expected) return false;

    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public bootstrapInitialAdmin(data: {
    setup_token: string;
    name: string;
    username: string;
    email: string;
    password: string;
  }): PublicUser {
    this.ensureDatabaseReady();
    if (this.getAdminCount() > 0) {
      throw new Error('Initial administrator has already been configured. Bootstrap endpoint is locked.');
    }
    if (!this.verifyBootstrapSetupToken(data.setup_token)) {
      throw new Error('Invalid one-time server setup token');
    }

    const created = this.createUser({
      name: data.name,
      username: data.username,
      email: data.email,
      password: data.password,
      role: 'admin',
      department: 'Administration',
    });

    if (fs.existsSync(BOOTSTRAP_TOKEN_PATH)) {
      try {
        fs.unlinkSync(BOOTSTRAP_TOKEN_PATH);
      } catch {
        // Ignore cleanup errors
      }
    }
    this.ensurePasswordRecoveryToken();
    return created;
  }

  public ensurePasswordRecoveryToken(): void {
    let fileToken = '';
    if (fs.existsSync(RECOVERY_TOKEN_PATH)) {
      try {
        fileToken = fs.readFileSync(RECOVERY_TOKEN_PATH, 'utf-8').trim();
      } catch {
        fileToken = '';
      }
    }
    if (!fileToken) {
      this.rotatePasswordRecoveryToken();
    }
  }

  public rotatePasswordRecoveryToken(): string {
    const nextToken = crypto.randomBytes(20).toString('hex');
    fs.writeFileSync(RECOVERY_TOKEN_PATH, `${nextToken}\n`, { mode: 0o600 });
    return nextToken;
  }

  private constantTimeEquals(aStr: string, bStr: string): boolean {
    const a = Buffer.from(aStr);
    const b = Buffer.from(bStr);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  private matchPasswordRecoveryToken(providedToken: string): 'env' | 'file' | null {
    const candidate = (providedToken || '').trim();
    if (!candidate) return null;

    this.ensurePasswordRecoveryToken();

    const envToken = (process.env.PASSWORD_RECOVERY_TOKEN || '').trim();
    if (envToken && envToken !== 'MY_PASSWORD_RECOVERY_TOKEN') {
      if (this.constantTimeEquals(candidate, envToken)) {
        return 'env';
      }
    }

    if (fs.existsSync(RECOVERY_TOKEN_PATH)) {
      const fileToken = fs.readFileSync(RECOVERY_TOKEN_PATH, 'utf-8').trim();
      if (fileToken && this.constantTimeEquals(candidate, fileToken)) {
        return 'file';
      }
    }

    return null;
  }

  public verifyPasswordRecoveryToken(providedToken: string): boolean {
    return this.matchPasswordRecoveryToken(providedToken) !== null;
  }

  public resetPasswordWithRecoveryToken(data: {
    identifier: string;
    recovery_token: string;
    new_password: string;
  }): PublicUser {
    this.ensureDatabaseReady();
    const normalized = (data.identifier || '').trim().toLowerCase();
    if (!normalized) {
      throw new Error('Email or username is required.');
    }

    const matchedSource = this.matchPasswordRecoveryToken(data.recovery_token);
    if (!matchedSource) {
      throw new Error(
        'Invalid Server Recovery Token. Enter your configured PASSWORD_RECOVERY_TOKEN or the one-time token from .password_recovery_token.'
      );
    }

    const pwdErr = validatePasswordStrength(data.new_password);
    if (pwdErr) {
      throw new Error(pwdErr);
    }

    const userRow = this.db
      .prepare(
        `SELECT user_id, name, username, email, role, department, is_active, last_login_at, created_at
         FROM users
         WHERE LOWER(username) = ? OR LOWER(email) = ?
         LIMIT 1`
      )
      .get(normalized, normalized) as any | undefined;

    if (!userRow || Number(userRow.is_active ?? 1) !== 1) {
      throw new Error('No active account matches the provided email or username.');
    }

    const salt = crypto.randomBytes(32).toString('hex');
    const passwordHash = this.derivePasswordHash(data.new_password, salt, PASSWORD_ALGO);

    this.db
      .prepare('UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?')
      .run(passwordHash, salt, PASSWORD_ALGO, userRow.user_id);

    this.revokeAllUserSessions(Number(userRow.user_id));
    this.clearLoginAttemptsForIdentifier(normalized);
    this.clearLoginAttemptsForIdentifier(String(userRow.username).toLowerCase());
    if (userRow.email) {
      this.clearLoginAttemptsForIdentifier(String(userRow.email).toLowerCase());
    }
    this.clearLoginAttemptsForIdentifier('__password_recovery__');

    // Rotate file-backed recovery token immediately when consumed so each file token is strictly single-use
    if (matchedSource === 'file') {
      this.rotatePasswordRecoveryToken();
    }

    return this.mapPublicUser(userRow);
  }

  public changeOwnPassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
    keepRawSessionToken?: string
  ): void {
    this.ensureDatabaseReady();
    if (!currentPassword) {
      throw new Error('Current password is required.');
    }

    const userRow = this.db
      .prepare(
        `SELECT user_id, username, email, password_hash, salt, password_algo, is_active
         FROM users
         WHERE user_id = ?`
      )
      .get(userId) as any | undefined;

    if (!userRow || Number(userRow.is_active ?? 1) !== 1) {
      throw new Error('Active user account not found.');
    }

    const algo = userRow.password_algo || PASSWORD_ALGO;
    const candidateHash = this.derivePasswordHash(currentPassword, userRow.salt, algo);
    const storedBuf = Buffer.from(userRow.password_hash, 'utf-8');
    const candBuf = Buffer.from(candidateHash, 'utf-8');

    const isCurrentValid =
      storedBuf.length === candBuf.length && crypto.timingSafeEqual(candBuf, storedBuf);
    if (!isCurrentValid) {
      throw new Error('Current password is incorrect.');
    }

    const pwdErr = validatePasswordStrength(newPassword);
    if (pwdErr) {
      throw new Error(pwdErr);
    }

    if (currentPassword === newPassword) {
      throw new Error('New password must be different from your current password.');
    }

    const newSalt = crypto.randomBytes(32).toString('hex');
    const newHash = this.derivePasswordHash(newPassword, newSalt, PASSWORD_ALGO);

    this.db
      .prepare('UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?')
      .run(newHash, newSalt, PASSWORD_ALGO, userId);

    // Revoke all other sessions for this user while preserving the active session
    if (keepRawSessionToken) {
      const keepHash = this.hashSessionToken(keepRawSessionToken);
      this.db
        .prepare('DELETE FROM auth_sessions WHERE user_id = ? AND session_token_hash != ?')
        .run(userId, keepHash);
    } else {
      this.revokeAllUserSessions(userId);
    }
  }

  private restoreEnrolledGalleryFromArtifact() {
    const galleryPath = path.resolve(process.cwd(), 'ml_pipeline/artifacts/biometric_gallery.json');
    if (!fs.existsSync(galleryPath)) return;

    try {
      const raw = JSON.parse(fs.readFileSync(galleryPath, 'utf-8'));
      if (!Array.isArray(raw?.entries) || raw.entries.length === 0) return;

      const insertStudent = this.db.prepare(
        'INSERT OR IGNORE INTO students (name, roll_number, department, section, photo_url) VALUES (?, ?, ?, ?, ?)'
      );
      const getStudent = this.db.prepare('SELECT student_id FROM students WHERE roll_number = ?');
      const insertEmb = this.db.prepare(
        'INSERT INTO face_embeddings (student_id, embedding_json, image_sample_index) VALUES (?, ?, ?)'
      );

      for (const entry of raw.entries) {
        if (!entry.roll_number || !Array.isArray(entry.l2_embedding)) continue;
        insertStudent.run(
          `Student ${entry.roll_number}`,
          entry.roll_number,
          entry.department || 'Artificial Intelligence & Data Science',
          entry.section || 'A',
          null
        );
        const row = getStudent.get(entry.roll_number) as { student_id: number } | undefined;
        if (row) {
          insertEmb.run(row.student_id, JSON.stringify(entry.l2_embedding), 0);
        }
      }

      if (raw.calibratedThreshold) {
        this.db
          .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
          .run('recognition_threshold', String(raw.calibratedThreshold));
      }
      console.log(
        `[AttendanceDatabase] Restored ${raw.entries.length} real enrolled LBRCE student embeddings from saved gallery artifact.`
      );
    } catch (err: any) {
      console.warn('[AttendanceDatabase] Could not restore gallery artifact:', err.message);
    }
  }

  // --- Rate Limiting & Brute-Force Lockout ---
  private pruneOldLoginAttempts() {
    const cutoff = Date.now() - LOCKOUT_WINDOW_MS;
    this.db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').run(cutoff);
  }

  public checkLoginLockout(identifier: string, ipAddress: string): { locked: boolean; retryAfterSeconds: number } {
    this.ensureDatabaseReady();
    this.pruneOldLoginAttempts();
    const normId = identifier.trim().toLowerCase();
    const cutoff = Date.now() - LOCKOUT_WINDOW_MS;

    const idRow = this.db
      .prepare(
        'SELECT COUNT(*) as count, MIN(attempted_at) as oldest FROM login_attempts WHERE identifier = ? AND attempted_at >= ?'
      )
      .get(normId, cutoff) as { count: number; oldest: number | null };

    if (idRow.count >= MAX_FAILED_PER_IDENTIFIER && idRow.oldest) {
      const retryMs = Math.max(1000, idRow.oldest + LOCKOUT_WINDOW_MS - Date.now());
      return { locked: true, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }

    const ipRow = this.db
      .prepare(
        'SELECT COUNT(*) as count, MIN(attempted_at) as oldest FROM login_attempts WHERE ip_address = ? AND attempted_at >= ?'
      )
      .get(ipAddress || 'unknown', cutoff) as { count: number; oldest: number | null };

    if (ipRow.count >= MAX_FAILED_PER_IP && ipRow.oldest) {
      const retryMs = Math.max(1000, ipRow.oldest + LOCKOUT_WINDOW_MS - Date.now());
      return { locked: true, retryAfterSeconds: Math.ceil(retryMs / 1000) };
    }

    return { locked: false, retryAfterSeconds: 0 };
  }

  public recordFailedLoginAttempt(identifier: string, ipAddress: string) {
    this.ensureDatabaseReady();
    const normId = identifier.trim().toLowerCase();
    this.db
      .prepare('INSERT INTO login_attempts (identifier, ip_address, attempted_at) VALUES (?, ?, ?)')
      .run(normId, ipAddress || 'unknown', Date.now());
  }

  public clearLoginAttemptsForIdentifier(identifier: string) {
    this.ensureDatabaseReady();
    const normId = identifier.trim().toLowerCase();
    this.db.prepare('DELETE FROM login_attempts WHERE identifier = ?').run(normId);
  }

  // --- Authentication & Session Operations ---
  public authenticateUser(
    identifier: string,
    password: string,
    ipAddress = 'unknown'
  ):
    | { status: 'OK'; user: PublicUser }
    | { status: 'LOCKED_OUT'; retryAfterSeconds: number }
    | { status: 'INVALID' } {
    this.ensureDatabaseReady();

    const lockout = this.checkLoginLockout(identifier, ipAddress);
    if (lockout.locked) {
      return { status: 'LOCKED_OUT', retryAfterSeconds: lockout.retryAfterSeconds };
    }

    const normalized = identifier.trim().toLowerCase();
    const userRow = this.db
      .prepare(
        `SELECT user_id, name, username, email, password_hash, salt, password_algo, role, department, is_active, last_login_at, created_at
         FROM users
         WHERE LOWER(username) = ? OR LOWER(email) = ?
         LIMIT 1`
      )
      .get(normalized, normalized) as any | undefined;

    if (!userRow) {
      // Equalize timing to prevent username/email enumeration
      this.derivePasswordHash(password, DUMMY_SALT_HEX, PASSWORD_ALGO);
      this.recordFailedLoginAttempt(normalized, ipAddress);
      return { status: 'INVALID' };
    }

    const algo = userRow.password_algo || PASSWORD_ALGO;
    const candidateHash = this.derivePasswordHash(password, userRow.salt, algo);
    const storedBuf = Buffer.from(userRow.password_hash, 'utf-8');
    const candBuf = Buffer.from(candidateHash, 'utf-8');

    const isPasswordValid =
      storedBuf.length === candBuf.length && crypto.timingSafeEqual(candBuf, storedBuf);

    if (!isPasswordValid) {
      this.recordFailedLoginAttempt(normalized, ipAddress);
      return { status: 'INVALID' };
    }

    // Reject inactive accounts immediately and clear any lingering sessions
    if (Number(userRow.is_active ?? 1) !== 1) {
      this.revokeAllUserSessions(Number(userRow.user_id));
      this.recordFailedLoginAttempt(normalized, ipAddress);
      return { status: 'INVALID' };
    }

    // Transparently upgrade legacy scrypt hash to PBKDF2-SHA256-210000 on successful login
    if (algo === 'scrypt_legacy') {
      const newSalt = crypto.randomBytes(32).toString('hex');
      const newHash = this.derivePasswordHash(password, newSalt, PASSWORD_ALGO);
      this.db
        .prepare('UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?')
        .run(newHash, newSalt, PASSWORD_ALGO, userRow.user_id);
    }

    const nowIso = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE user_id = ?').run(nowIso, userRow.user_id);
    userRow.last_login_at = nowIso;

    this.clearLoginAttemptsForIdentifier(normalized);
    if (userRow.email) this.clearLoginAttemptsForIdentifier(String(userRow.email).toLowerCase());
    this.clearLoginAttemptsForIdentifier(String(userRow.username).toLowerCase());

    return { status: 'OK', user: this.mapPublicUser(userRow) };
  }

  public createAuthSession(
    userId: number,
    ipAddress?: string,
    userAgent?: string
  ): { rawToken: string; csrfToken: string; expiresAt: string } {
    this.ensureDatabaseReady();
    // Clean expired sessions opportunistically
    this.db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(new Date().toISOString());

    const ttlHours = Math.max(1, Math.min(72, parseInt(process.env.SESSION_TTL_HOURS || '8', 10) || 8));
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = this.hashSessionToken(rawToken);
    const csrfToken = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();

    this.db
      .prepare(
        `INSERT INTO auth_sessions (session_token_hash, user_id, csrf_token, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(tokenHash, userId, csrfToken, ipAddress || null, (userAgent || '').slice(0, 255), expiresAt);

    return { rawToken, csrfToken, expiresAt };
  }

  public validateAuthSession(rawToken: string): AuthenticatedSession | null {
    this.ensureDatabaseReady();
    if (!rawToken || rawToken.length < 32) return null;

    const tokenHash = this.hashSessionToken(rawToken);
    const row = this.db
      .prepare(
        `SELECT s.csrf_token, s.expires_at,
                u.user_id, u.name, u.username, u.email, u.role, u.department, u.is_active, u.last_login_at, u.created_at
         FROM auth_sessions s
         JOIN users u ON s.user_id = u.user_id
         WHERE s.session_token_hash = ?`
      )
      .get(tokenHash) as any | undefined;

    if (!row) return null;

    if (new Date(row.expires_at).getTime() <= Date.now() || Number(row.is_active) !== 1) {
      this.db.prepare('DELETE FROM auth_sessions WHERE session_token_hash = ?').run(tokenHash);
      return null;
    }

    return {
      user: this.mapPublicUser(row),
      csrf_token: row.csrf_token,
      expires_at: row.expires_at,
    };
  }

  public revokeAuthSession(rawToken: string): boolean {
    this.ensureDatabaseReady();
    if (!rawToken) return false;
    const tokenHash = this.hashSessionToken(rawToken);
    const res = this.db.prepare('DELETE FROM auth_sessions WHERE session_token_hash = ?').run(tokenHash);
    return res.changes > 0;
  }

  public revokeAllUserSessions(userId: number): void {
    this.ensureDatabaseReady();
    this.db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
  }

  // --- Admin User & Faculty Account Management ---
  public listUsers(): PublicUser[] {
    this.ensureDatabaseReady();
    const rows = this.db
      .prepare(
        `SELECT user_id, name, username, email, role, department, is_active, last_login_at, created_at
         FROM users
         ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, created_at ASC`
      )
      .all() as any[];
    return rows.map(r => this.mapPublicUser(r));
  }

  public getUserById(userId: number): PublicUser | null {
    this.ensureDatabaseReady();
    const row = this.db
      .prepare(
        `SELECT user_id, name, username, email, role, department, is_active, last_login_at, created_at
         FROM users WHERE user_id = ?`
      )
      .get(userId) as any | undefined;
    return row ? this.mapPublicUser(row) : null;
  }

  public createUser(data: {
    name: string;
    username: string;
    email: string;
    password: string;
    role: UserRole;
    department?: string;
    is_active?: boolean;
  }): PublicUser {
    this.ensureDatabaseReady();

    const name = (data.name || '').trim();
    const username = (data.username || '').trim().toLowerCase();
    const email = (data.email || '').trim().toLowerCase();
    const role: UserRole = data.role === 'admin' ? 'admin' : 'faculty';
    const department = (data.department || 'Artificial Intelligence & Data Science').trim();
    const isActive = data.is_active === false ? 0 : 1;

    if (!name) throw new Error('Full name is required');
    if (!username || !/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new Error('Username must be 3–40 characters using letters, numbers, dots, underscores, or hyphens');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('A valid institutional email address is required');
    }
    if (data.role !== 'admin' && data.role !== 'faculty') {
      throw new Error('Role must be either admin or faculty');
    }

    const pwdErr = validatePasswordStrength(data.password);
    if (pwdErr) throw new Error(pwdErr);

    const existingUsername = this.db
      .prepare('SELECT user_id FROM users WHERE LOWER(username) = ?')
      .get(username);
    if (existingUsername) {
      throw new Error(`Username '${username}' is already taken`);
    }

    const existingEmail = this.db
      .prepare('SELECT user_id FROM users WHERE LOWER(email) = ?')
      .get(email);
    if (existingEmail) {
      throw new Error(`Email '${email}' is already registered`);
    }

    const salt = crypto.randomBytes(32).toString('hex');
    const passwordHash = this.derivePasswordHash(data.password, salt, PASSWORD_ALGO);

    const result = this.db
      .prepare(
        `INSERT INTO users (name, username, email, password_hash, salt, password_algo, role, department, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(name, username, email, passwordHash, salt, PASSWORD_ALGO, role, department, isActive);

    const created = this.getUserById(Number(result.lastInsertRowid));
    if (!created) throw new Error('Failed to retrieve newly created user');
    return created;
  }

  public updateUser(
    userId: number,
    updates: {
      name?: string;
      email?: string;
      role?: UserRole;
      department?: string;
      is_active?: boolean;
    },
    actingAdminId?: number
  ): PublicUser {
    this.ensureDatabaseReady();
    const current = this.getUserById(userId);
    if (!current) throw new Error('User account not found');

    if (actingAdminId !== undefined && userId === actingAdminId) {
      if (updates.is_active === false) {
        throw new Error('Administrators cannot deactivate their own active account');
      }
      if (updates.role && updates.role !== 'admin') {
        throw new Error('Administrators cannot demote their own active account');
      }
    }

    if (
      current.role === 'admin' &&
      current.is_active &&
      (updates.is_active === false || (updates.role && updates.role !== 'admin'))
    ) {
      if (this.getAdminCount() <= 1) {
        throw new Error('Cannot deactivate or demote the last active Administrator account');
      }
    }

    const clauses: string[] = [];
    const params: any[] = [];

    if (updates.name !== undefined) {
      const trimmed = updates.name.trim();
      if (!trimmed) throw new Error('Full name cannot be empty');
      clauses.push('name = ?');
      params.push(trimmed);
    }

    if (updates.email !== undefined) {
      const normEmail = updates.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) {
        throw new Error('A valid email address is required');
      }
      const conflict = this.db
        .prepare('SELECT user_id FROM users WHERE LOWER(email) = ? AND user_id != ?')
        .get(normEmail, userId);
      if (conflict) throw new Error(`Email '${normEmail}' is already assigned to another user`);
      clauses.push('email = ?');
      params.push(normEmail);
    }

    if (updates.role !== undefined) {
      if (updates.role !== 'admin' && updates.role !== 'faculty') {
        throw new Error('Role must be admin or faculty');
      }
      clauses.push('role = ?');
      params.push(updates.role);
    }

    if (updates.department !== undefined) {
      clauses.push('department = ?');
      params.push(updates.department.trim());
    }

    if (updates.is_active !== undefined) {
      clauses.push('is_active = ?');
      params.push(updates.is_active ? 1 : 0);
    }

    if (clauses.length > 0) {
      params.push(userId);
      this.db.prepare(`UPDATE users SET ${clauses.join(', ')} WHERE user_id = ?`).run(...params);
    }

    if (updates.is_active === false) {
      this.revokeAllUserSessions(userId);
    }

    const updated = this.getUserById(userId);
    if (!updated) throw new Error('Failed to load updated user');
    return updated;
  }

  public resetUserPassword(userId: number, newPassword: string): void {
    this.ensureDatabaseReady();
    const current = this.getUserById(userId);
    if (!current) throw new Error('User account not found');

    const pwdErr = validatePasswordStrength(newPassword);
    if (pwdErr) throw new Error(pwdErr);

    const salt = crypto.randomBytes(32).toString('hex');
    const passwordHash = this.derivePasswordHash(newPassword, salt, PASSWORD_ALGO);

    this.db
      .prepare('UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?')
      .run(passwordHash, salt, PASSWORD_ALGO, userId);

    // Invalidate existing sessions and clear lockout counters when password is reset by Admin
    this.revokeAllUserSessions(userId);
    this.clearLoginAttemptsForIdentifier(current.username);
    if (current.email) {
      this.clearLoginAttemptsForIdentifier(current.email);
    }
  }

  // --- Settings operations ---
  public getSettings(): CampusSettings {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare('SELECT key, value FROM settings');
    const rows = stmt.all() as { key: string; value: string }[];
    const map = new Map<string, string>();
    rows.forEach(r => map.set(r.key, r.value));

    const rawLat = map.get('campus_latitude');
    const rawLon = map.get('campus_longitude');
    const parsedLat = rawLat !== undefined && rawLat.trim() !== '' ? parseFloat(rawLat) : NaN;
    const parsedLon = rawLon !== undefined && rawLon.trim() !== '' ? parseFloat(rawLon) : NaN;

    const hasValidCoords = !isNaN(parsedLat) && !isNaN(parsedLon);
    const confirmedFlag = map.get('coordinates_confirmed') === 'true' && hasValidCoords;

    return {
      campus_name:
        map.get('campus_name') ||
        'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India',
      campus_latitude: hasValidCoords ? parsedLat : null,
      campus_longitude: hasValidCoords ? parsedLon : null,
      coordinates_confirmed: confirmedFlag,
      allowed_radius: parseFloat(map.get('allowed_radius') || '100'),
      minimum_location_accuracy: parseFloat(map.get('minimum_location_accuracy') || '60'),
      location_restriction_enabled: map.get('location_restriction_enabled') !== 'false',
      recognition_threshold: parseFloat(map.get('recognition_threshold') || '0.96'),
    };
  }

  public updateSettings(settings: Partial<CampusSettings>): CampusSettings {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    if (settings.campus_name !== undefined) stmt.run('campus_name', String(settings.campus_name));
    if (settings.campus_latitude !== undefined) {
      stmt.run(
        'campus_latitude',
        settings.campus_latitude === null || isNaN(Number(settings.campus_latitude))
          ? ''
          : String(settings.campus_latitude)
      );
    }
    if (settings.campus_longitude !== undefined) {
      stmt.run(
        'campus_longitude',
        settings.campus_longitude === null || isNaN(Number(settings.campus_longitude))
          ? ''
          : String(settings.campus_longitude)
      );
    }
    if (settings.coordinates_confirmed !== undefined) {
      stmt.run('coordinates_confirmed', String(Boolean(settings.coordinates_confirmed)));
    }
    if (settings.allowed_radius !== undefined) stmt.run('allowed_radius', String(settings.allowed_radius));
    if (settings.minimum_location_accuracy !== undefined)
      stmt.run('minimum_location_accuracy', String(settings.minimum_location_accuracy));
    if (settings.location_restriction_enabled !== undefined)
      stmt.run('location_restriction_enabled', String(settings.location_restriction_enabled));
    if (settings.recognition_threshold !== undefined)
      stmt.run('recognition_threshold', String(settings.recognition_threshold));

    return this.getSettings();
  }

  // --- Student operations ---
  public getStudents(): (Student & { sample_count: number })[] {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare(`
      SELECT s.student_id, s.name, s.roll_number, s.department, s.section, s.photo_url, s.created_at, COUNT(e.embedding_id) as sample_count
      FROM students s
      LEFT JOIN face_embeddings e ON s.student_id = e.student_id
      GROUP BY s.student_id
      ORDER BY s.roll_number ASC
    `);
    return stmt.all() as unknown as (Student & { sample_count: number })[];
  }

  public getStudentsForExport(includeEmbeddings = false): (Student & {
    sample_count: number;
    embedding_json?: string | null;
  })[] {
    this.ensureDatabaseReady();
    if (!includeEmbeddings) {
      return this.getStudents();
    }
    const stmt = this.db.prepare(`
      SELECT s.student_id, s.name, s.roll_number, s.department, s.section, s.photo_url, s.created_at,
             COUNT(e.embedding_id) as sample_count,
             MAX(e.embedding_json) as embedding_json
      FROM students s
      LEFT JOIN face_embeddings e ON s.student_id = e.student_id
      GROUP BY s.student_id
      ORDER BY s.roll_number ASC
    `);
    return stmt.all() as unknown as (Student & {
      sample_count: number;
      embedding_json?: string | null;
    })[];
  }

  public getStudentById(id: number): (Student & { sample_count: number }) | null {
    this.ensureDatabaseReady();
    const studentStmt = this.db.prepare(
      'SELECT student_id, name, roll_number, department, section, photo_url, created_at FROM students WHERE student_id = ?'
    );
    const student = studentStmt.get(id) as Student | undefined;
    if (!student) return null;

    const embStmt = this.db.prepare('SELECT COUNT(*) as count FROM face_embeddings WHERE student_id = ?');
    const embRow = embStmt.get(id) as { count: number };

    return {
      ...student,
      sample_count: embRow?.count ?? 0,
    };
  }

  public getStudentByRoll(rollNumber: string): Student | null {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare('SELECT * FROM students WHERE roll_number = ?');
    const student = stmt.get(rollNumber) as Student | undefined;
    return student || null;
  }

  public registerStudent(data: {
    name: string;
    roll_number: string;
    department: string;
    section?: string;
    photo_url?: string;
    embeddings: (number[] | Float32Array)[];
  }): { student_id: number; message: string } {
    this.ensureDatabaseReady();
    if (!data.name || !data.name.trim()) throw new Error('Student name is required');
    if (!data.roll_number || !data.roll_number.trim()) throw new Error('Unique roll number is required');
    if (!data.department || !data.department.trim()) throw new Error('Department is required');
    if (!data.embeddings || data.embeddings.length === 0)
      throw new Error('At least one face embedding vector is required');

    let safePhotoUrl: string | null = null;
    if (data.photo_url !== undefined && data.photo_url !== null && String(data.photo_url).trim() !== '') {
      const trimmedPhoto = String(data.photo_url).trim();
      if (!isSafeImageDataUrl(trimmedPhoto)) {
        throw new Error('Invalid student photo format; expected JPEG, PNG, or WebP base64 data URL.');
      }
      safePhotoUrl = trimmedPhoto;
    }

    const existing = this.getStudentByRoll(data.roll_number.trim().toUpperCase());
    if (existing) {
      throw new Error(
        `Roll number ${data.roll_number.trim().toUpperCase()} is already registered for ${existing.name}`
      );
    }

    const insertStudent = this.db.prepare(
      'INSERT INTO students (name, roll_number, department, section, photo_url) VALUES (?, ?, ?, ?, ?)'
    );
    const insertEmbedding = this.db.prepare(
      'INSERT INTO face_embeddings (student_id, embedding_json, image_sample_index) VALUES (?, ?, ?)'
    );

    const roll = data.roll_number.trim().toUpperCase();
    const result = insertStudent.run(
      data.name.trim(),
      roll,
      data.department.trim(),
      (data.section || 'A').trim(),
      safePhotoUrl
    );
    const studentId = Number(result.lastInsertRowid);

    data.embeddings.forEach((emb, idx) => {
      const rawArr = Array.from(emb);
      if (rawArr.length !== 128) {
        throw new Error(`Invalid embedding dimension (${rawArr.length}); expected 128-D FaceNet vector`);
      }
      const norm = Math.sqrt(rawArr.reduce((sum, val) => sum + val * val, 0));
      const l2Normalized = norm > 0 ? rawArr.map(v => v / norm) : rawArr;
      insertEmbedding.run(studentId, JSON.stringify(l2Normalized), idx);
    });

    return {
      student_id: studentId,
      message: `Successfully registered student ${data.name} (${roll}) with ${data.embeddings.length} L2-normalized face embeddings`,
    };
  }

  public registerStudentsBulk(
    items: {
      name: string;
      roll_number: string;
      department: string;
      section?: string;
      photo_url?: string;
      embeddings: (number[] | Float32Array)[];
    }[]
  ): {
    registered: { student_id: number; roll_number: string; name: string }[];
    skipped: { roll_number: string; name: string; reason: string }[];
  } {
    this.ensureDatabaseReady();
    const registered: { student_id: number; roll_number: string; name: string }[] = [];
    const skipped: { roll_number: string; name: string; reason: string }[] = [];

    const insertStudent = this.db.prepare(
      'INSERT INTO students (name, roll_number, department, section, photo_url) VALUES (?, ?, ?, ?, ?)'
    );
    const insertEmbedding = this.db.prepare(
      'INSERT INTO face_embeddings (student_id, embedding_json, image_sample_index) VALUES (?, ?, ?)'
    );

    for (const item of items) {
      const name = (item.name || '').trim();
      const roll = (item.roll_number || '').trim().toUpperCase();
      const department = (item.department || '').trim();
      const section = (item.section || 'A').trim() || 'A';

      if (!name || !roll || !department) {
        skipped.push({
          roll_number: roll || 'N/A',
          name: name || 'Unnamed',
          reason: 'Name, roll number, and department are required.',
        });
        continue;
      }

      if (!Array.isArray(item.embeddings) || item.embeddings.length === 0) {
        skipped.push({
          roll_number: roll,
          name,
          reason: 'No valid 128-D face embedding extracted.',
        });
        continue;
      }

      let safePhotoUrl: string | null = null;
      if (item.photo_url !== undefined && item.photo_url !== null && String(item.photo_url).trim() !== '') {
        const trimmedPhoto = String(item.photo_url).trim();
        if (!isSafeImageDataUrl(trimmedPhoto)) {
          skipped.push({
            roll_number: roll,
            name,
            reason: 'Invalid photo format; expected JPEG, PNG, or WebP data URL.',
          });
          continue;
        }
        safePhotoUrl = trimmedPhoto;
      }

      const existing = this.getStudentByRoll(roll);
      if (existing) {
        skipped.push({
          roll_number: roll,
          name,
          reason: `Roll number ${roll} is already registered (${existing.name}).`,
        });
        continue;
      }

      // Normalize & validate all 128-D vectors before inserting
      const normalizedVectors: number[][] = [];
      let vectorError: string | null = null;
      for (const emb of item.embeddings) {
        const rawArr = Array.from(emb);
        if (rawArr.length !== 128 || rawArr.some(v => typeof v !== 'number' || !Number.isFinite(v))) {
          vectorError = `Invalid embedding vector (expected 128 finite numbers, got ${rawArr.length}).`;
          break;
        }
        const norm = Math.sqrt(rawArr.reduce((sum, val) => sum + val * val, 0));
        if (norm <= 0) {
          vectorError = 'Zero-norm face embedding vector.';
          break;
        }
        normalizedVectors.push(rawArr.map(v => v / norm));
      }

      if (vectorError) {
        skipped.push({ roll_number: roll, name, reason: vectorError });
        continue;
      }

      this.db.exec('BEGIN');
      try {
        const result = insertStudent.run(name, roll, department, section, safePhotoUrl);
        const studentId = Number(result.lastInsertRowid);
        normalizedVectors.forEach((vec, idx) => {
          insertEmbedding.run(studentId, JSON.stringify(vec), idx);
        });
        this.db.exec('COMMIT');
        registered.push({ student_id: studentId, roll_number: roll, name });
      } catch (err: any) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure
        }
        skipped.push({
          roll_number: roll,
          name,
          reason: err?.message || 'Database insertion failed.',
        });
      }
    }

    return { registered, skipped };
  }

  public updateStudent(
    id: number,
    data: { name?: string; department?: string; section?: string; photo_url?: string }
  ): boolean {
    this.ensureDatabaseReady();
    const updates: string[] = [];
    const values: any[] = [];

    if (data.name !== undefined) {
      updates.push('name = ?');
      values.push(data.name.trim());
    }
    if (data.department !== undefined) {
      updates.push('department = ?');
      values.push(data.department.trim());
    }
    if (data.section !== undefined) {
      updates.push('section = ?');
      values.push(data.section.trim());
    }
    if (data.photo_url !== undefined) {
      if (data.photo_url === null || String(data.photo_url).trim() === '') {
        updates.push('photo_url = ?');
        values.push(null);
      } else {
        const trimmedPhoto = String(data.photo_url).trim();
        if (!isSafeImageDataUrl(trimmedPhoto)) {
          throw new Error('Invalid student photo format; expected JPEG, PNG, or WebP base64 data URL.');
        }
        updates.push('photo_url = ?');
        values.push(trimmedPhoto);
      }
    }

    if (updates.length === 0) return true;

    values.push(id);
    const sql = `UPDATE students SET ${updates.join(', ')} WHERE student_id = ?`;
    const stmt = this.db.prepare(sql);
    const result = stmt.run(...values);
    return result.changes > 0;
  }

  public bulkUpdateStudentPhotos(
    items: { filename: string; roll_number?: string; data_url: string }[]
  ): {
    matched: number;
    unmatched: string[];
    updated: { student_id: number; roll_number: string; name: string }[];
  } {
    this.ensureDatabaseReady();
    const allStudents = this.db
      .prepare('SELECT student_id, roll_number, name FROM students')
      .all() as { student_id: number; roll_number: string; name: string }[];

    const byRoll = new Map<string, { student_id: number; roll_number: string; name: string }>();
    for (const s of allStudents) {
      byRoll.set(s.roll_number.trim().toUpperCase(), s);
    }

    const updateStmt = this.db.prepare('UPDATE students SET photo_url = ? WHERE student_id = ?');
    const updated: { student_id: number; roll_number: string; name: string }[] = [];
    const unmatched: string[] = [];

    for (const item of items) {
      const filename = String(item.filename || '').trim();
      const dataUrl = String(item.data_url || '').trim();
      if (!isSafeImageDataUrl(dataUrl)) {
        unmatched.push(`${filename || 'unknown'} (invalid image format)`);
        continue;
      }

      const explicitRoll = item.roll_number ? String(item.roll_number).trim().toUpperCase() : '';
      const baseStem = path.basename(filename, path.extname(filename)).trim().toUpperCase();
      const rollMatch = baseStem.match(/^(?:P-)?([0-9]{2}76[15]A[0-9]{4})$/i);
      const candidates = [
        explicitRoll,
        rollMatch ? rollMatch[1].toUpperCase() : '',
        baseStem.replace(/^P-/, ''),
        baseStem,
      ].filter(Boolean);

      let target: { student_id: number; roll_number: string; name: string } | undefined;
      for (const c of candidates) {
        if (byRoll.has(c)) {
          target = byRoll.get(c);
          break;
        }
      }

      if (!target) {
        unmatched.push(filename || explicitRoll || 'unknown');
        continue;
      }

      updateStmt.run(dataUrl, target.student_id);
      updated.push(target);
    }

    return { matched: updated.length, unmatched, updated };
  }

  public deleteStudent(id: number): boolean {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare('DELETE FROM students WHERE student_id = ?');
    const result = stmt.run(id);
    return result.changes > 0;
  }

  public getAllEmbeddingsWithStudents(): {
    student_id: number;
    name: string;
    roll_number: string;
    department: string;
    section: string;
    embedding: number[];
  }[] {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare(`
      SELECT s.student_id, s.name, s.roll_number, s.department, s.section, e.embedding_json
      FROM face_embeddings e
      JOIN students s ON e.student_id = s.student_id
    `);
    const rows = stmt.all() as {
      student_id: number;
      name: string;
      roll_number: string;
      department: string;
      section: string;
      embedding_json: string;
    }[];

    return rows.map(r => ({
      student_id: r.student_id,
      name: r.name,
      roll_number: r.roll_number,
      department: r.department,
      section: r.section,
      embedding: JSON.parse(r.embedding_json),
    }));
  }

  // --- Session operations ---
  public getActiveOrLatestSession(dateStr?: string): {
    session_id: number;
    session_name: string;
    session_date: string;
  } {
    this.ensureDatabaseReady();
    const targetDate = dateStr || new Date().toISOString().split('T')[0];
    const stmt = this.db.prepare(
      'SELECT session_id, session_name, session_date FROM attendance_sessions WHERE session_date = ? ORDER BY session_id DESC LIMIT 1'
    );
    const row = stmt.get(targetDate) as
      | { session_id: number; session_name: string; session_date: string }
      | undefined;
    if (row) return row;

    const create = this.db.prepare(
      'INSERT INTO attendance_sessions (session_name, session_date, created_by) VALUES (?, ?, ?)'
    );
    const res = create.run('Classroom Session - ' + targetDate, targetDate, 'System');
    return {
      session_id: Number(res.lastInsertRowid),
      session_name: 'Classroom Session - ' + targetDate,
      session_date: targetDate,
    };
  }

  public getSessions(): {
    session_id: number;
    session_name: string;
    session_date: string;
    created_by: string;
    record_count: number;
  }[] {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare(`
      SELECT s.*, COUNT(a.attendance_id) as record_count
      FROM attendance_sessions s
      LEFT JOIN attendance a ON s.session_id = a.session_id
      GROUP BY s.session_id
      ORDER BY s.session_date DESC, s.session_id DESC
    `);
    return stmt.all() as any[];
  }

  public createSession(session_name: string, session_date: string, created_by = 'Admin'): number {
    this.ensureDatabaseReady();
    const stmt = this.db.prepare(
      'INSERT INTO attendance_sessions (session_name, session_date, created_by) VALUES (?, ?, ?)'
    );
    const result = stmt.run(session_name, session_date, created_by);
    return Number(result.lastInsertRowid);
  }

  // --- Attendance operations ---
  public markAttendance(record: {
    student_id: number;
    session_id: number;
    attendance_date: string;
    attendance_time: string;
    status?: string;
    recognition_confidence: number;
    location_verified: boolean;
    distance_from_campus: number;
    method?: string;
  }): { attendance_id: number; already_marked: boolean } {
    this.ensureDatabaseReady();
    const checkStmt = this.db.prepare(
      'SELECT attendance_id FROM attendance WHERE student_id = ? AND session_id = ? AND attendance_date = ?'
    );
    const existing = checkStmt.get(record.student_id, record.session_id, record.attendance_date) as
      | { attendance_id: number }
      | undefined;
    if (existing) {
      return { attendance_id: existing.attendance_id, already_marked: true };
    }

    const insert = this.db.prepare(`
      INSERT INTO attendance (
        student_id, session_id, attendance_date, attendance_time,
        status, recognition_confidence, location_verified,
        distance_from_campus, method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = insert.run(
      record.student_id,
      record.session_id,
      record.attendance_date,
      record.attendance_time,
      record.status || 'PRESENT',
      record.recognition_confidence,
      record.location_verified ? 1 : 0,
      record.distance_from_campus,
      record.method || 'LIVE_CAMERA'
    );

    return { attendance_id: Number(result.lastInsertRowid), already_marked: false };
  }

  public getAttendanceRecords(filters?: {
    search?: string;
    date?: string;
    from_date?: string;
    to_date?: string;
    department?: string;
    status?: string;
    session_id?: number;
  }): AttendanceRecord[] {
    this.ensureDatabaseReady();
    let sql = `
      SELECT 
        a.attendance_id,
        a.student_id,
        s.name,
        s.roll_number,
        s.department,
        s.section,
        a.session_id,
        sess.session_name,
        a.attendance_date,
        a.attendance_time,
        a.status,
        a.recognition_confidence,
        a.location_verified,
        a.distance_from_campus,
        a.method,
        a.created_at
      FROM attendance a
      JOIN students s ON a.student_id = s.student_id
      JOIN attendance_sessions sess ON a.session_id = sess.session_id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (filters?.search) {
      sql += ' AND (s.name LIKE ? OR s.roll_number LIKE ?)';
      params.push(`%${filters.search}%`, `%${filters.search}%`);
    }
    if (filters?.date) {
      sql += ' AND a.attendance_date = ?';
      params.push(filters.date);
    }
    if (filters?.from_date) {
      sql += ' AND a.attendance_date >= ?';
      params.push(filters.from_date);
    }
    if (filters?.to_date) {
      sql += ' AND a.attendance_date <= ?';
      params.push(filters.to_date);
    }
    if (filters?.department) {
      sql += ' AND s.department = ?';
      params.push(filters.department);
    }
    if (filters?.status) {
      sql += ' AND a.status = ?';
      params.push(filters.status);
    }
    if (filters?.session_id) {
      sql += ' AND a.session_id = ?';
      params.push(filters.session_id);
    }

    sql += ' ORDER BY a.attendance_date DESC, a.attendance_time DESC';

    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as unknown as AttendanceRecord[];
  }

  public getDashboardData(): {
    totalStudents: number;
    presentToday: number;
    absentToday: number;
    attendancePercentage: number;
    recentRecords: AttendanceRecord[];
    trends: { date: string; present: number; total: number }[];
    departmentBreakdown: { department: string; total: number; present: number }[];
    campusSettings: CampusSettings;
  } {
    this.ensureDatabaseReady();
    const today = new Date().toISOString().split('T')[0];

    const totalStudentsRow = this.db.prepare('SELECT COUNT(*) as count FROM students').get() as {
      count: number;
    };
    const totalStudents = totalStudentsRow.count;

    const presentTodayRow = this.db
      .prepare(
        `
      SELECT COUNT(DISTINCT student_id) as count 
      FROM attendance 
      WHERE attendance_date = ? AND status = 'PRESENT'
    `
      )
      .get(today) as { count: number };
    const presentToday = presentTodayRow.count;

    const absentToday = Math.max(0, totalStudents - presentToday);
    const attendancePercentage = totalStudents > 0 ? Math.round((presentToday / totalStudents) * 100) : 0;

    const recentRecords = this.getAttendanceRecords({ date: today }).slice(0, 10);
    if (recentRecords.length === 0) {
      const latestStmt = this.db.prepare(`
        SELECT 
          a.attendance_id, a.student_id, s.name, s.roll_number, s.department, s.section,
          a.session_id, sess.session_name, a.attendance_date, a.attendance_time,
          a.status, a.recognition_confidence, a.location_verified, a.distance_from_campus,
          a.method, a.created_at
        FROM attendance a
        JOIN students s ON a.student_id = s.student_id
        JOIN attendance_sessions sess ON a.session_id = sess.session_id
        ORDER BY a.attendance_date DESC, a.attendance_time DESC
        LIMIT 10
      `);
      recentRecords.push(...(latestStmt.all() as unknown as AttendanceRecord[]));
    }

    const trends: { date: string; present: number; total: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];

      const pRow = this.db
        .prepare(
          `
        SELECT COUNT(DISTINCT student_id) as count 
        FROM attendance 
        WHERE attendance_date = ? AND status = 'PRESENT'
      `
        )
        .get(dateStr) as { count: number };

      trends.push({
        date: dateStr,
        present: pRow.count,
        total: totalStudents,
      });
    }

    const deptRows = this.db
      .prepare(
        `
      SELECT department, COUNT(*) as total FROM students GROUP BY department
    `
      )
      .all() as { department: string; total: number }[];

    const departmentBreakdown = deptRows.map(d => {
      const pRow = this.db
        .prepare(
          `
        SELECT COUNT(DISTINCT a.student_id) as count
        FROM attendance a
        JOIN students s ON a.student_id = s.student_id
        WHERE a.attendance_date = ? AND a.status = 'PRESENT' AND s.department = ?
      `
        )
        .get(today, d.department) as { count: number };

      return {
        department: d.department,
        total: d.total,
        present: pRow ? pRow.count : 0,
      };
    });

    return {
      totalStudents,
      presentToday,
      absentToday,
      attendancePercentage,
      recentRecords,
      trends,
      departmentBreakdown,
      campusSettings: this.getSettings(),
    };
  }
}

export const dbInstance = new AttendanceDatabase();
