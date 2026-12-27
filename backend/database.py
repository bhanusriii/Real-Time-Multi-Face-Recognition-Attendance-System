import sqlite3
import os
import hashlib
from auth import hash_password, validate_password_strength, PASSWORD_ALGO

DB_FILE = os.environ.get('ATTENDANCE_DB_PATH') or os.path.join(os.path.dirname(__file__), 'attendance.db')
BOOTSTRAP_TOKEN_FILE = os.path.join(os.path.dirname(__file__), '.admin_setup_token')
RECOVERY_TOKEN_FILE = os.path.join(os.path.dirname(__file__), '.password_recovery_token')


def get_connection(db_path: str | None = None):
    conn = sqlite3.connect(db_path or DB_FILE)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: str | None = None):
    conn = get_connection(db_path)
    cursor = conn.cursor()

    cursor.executescript("""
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

        CREATE INDEX IF NOT EXISTS idx_py_attendance_date ON attendance(attendance_date);
        CREATE INDEX IF NOT EXISTS idx_py_students_roll ON students(roll_number);
        CREATE INDEX IF NOT EXISTS idx_py_sessions_user ON auth_sessions(user_id);
    """)

    # Non-destructive column migration for existing `users` table
    existing_cols = {row['name'] for row in cursor.execute("PRAGMA table_info(users)").fetchall()}
    if 'name' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''")
    if 'email' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN email TEXT")
    if 'password_algo' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN password_algo TEXT NOT NULL DEFAULT 'pbkdf2_legacy_100k'")
    if 'department' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN department TEXT DEFAULT 'Artificial Intelligence & Data Science'")
    if 'is_active' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1")
    if 'last_login_at' not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN last_login_at DATETIME")

    cursor.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_py_users_email ON users(email) WHERE email IS NOT NULL AND email != ''")

    # Purge ONLY legacy auto-seeded default password ('admin123') if present
    legacy = cursor.execute("SELECT user_id, password_hash, salt FROM users WHERE username = 'admin'").fetchone()
    if legacy:
        try:
            legacy_hash = hashlib.pbkdf2_hmac('sha256', b'admin123', bytes.fromhex(legacy['salt']), 100000).hex()
            if legacy['password_hash'] == legacy_hash:
                cursor.execute("DELETE FROM users WHERE user_id = ?", (legacy['user_id'],))
        except Exception:
            pass

    # Optional environment-configured initial Admin bootstrap (zero universal default passwords)
    admin_cnt = cursor.execute("SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1").fetchone()[0]
    if admin_cnt == 0:
        env_pwd = os.environ.get('INITIAL_ADMIN_PASSWORD', '').strip()
        env_email = os.environ.get('INITIAL_ADMIN_EMAIL', '').strip().lower()
        env_user = os.environ.get('INITIAL_ADMIN_USERNAME', '').strip().lower()
        env_name = os.environ.get('INITIAL_ADMIN_NAME', 'System Administrator').strip()
        if env_pwd and validate_password_strength(env_pwd) is None and (env_email or env_user):
            pwd_hash, salt = hash_password(env_pwd)
            uname = env_user or env_email.split('@')[0]
            uemail = env_email or f"{uname}@lbrce.ac.in"
            cursor.execute(
                """INSERT INTO users (name, username, email, password_hash, salt, password_algo, role, department, is_active)
                   VALUES (?, ?, ?, ?, ?, ?, 'admin', 'Administration', 1)""",
                (env_name, uname, uemail, pwd_hash, salt, PASSWORD_ALGO)
            )
        elif not os.environ.get('ADMIN_SETUP_TOKEN', '').strip() and db_path is None:
            if not os.path.exists(BOOTSTRAP_TOKEN_FILE):
                token_str = os.urandom(20).hex()
                fd = os.open(BOOTSTRAP_TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                with os.fdopen(fd, 'w') as f:
                    f.write(token_str + '\n')
    elif db_path is None:
        if not os.path.exists(RECOVERY_TOKEN_FILE):
            rec_str = os.urandom(20).hex()
            fd = os.open(RECOVERY_TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, 'w') as f:
                f.write(rec_str + '\n')

    # Do NOT invent campus coordinates: require administrator confirmation in Location Settings
    defaults = {
        'campus_name': 'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh',
        'campus_latitude': '',
        'campus_longitude': '',
        'coordinates_confirmed': 'false',
        'allowed_radius': '100',
        'minimum_location_accuracy': '60',
        'location_restriction_enabled': 'true',
        'recognition_threshold': '0.960',
    }

    for k, v in defaults.items():
        cursor.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (k, v))

    conn.commit()
    conn.close()


if __name__ == '__main__':
    init_db()
    print("Python SQLite database initialized and migrated safely.")
