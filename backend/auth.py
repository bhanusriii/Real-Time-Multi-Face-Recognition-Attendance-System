"""
Cryptographic Password Hashing, Session Token Management, and Rate-Limiting Utilities
Uses OWASP-compliant PBKDF2-HMAC-SHA256 (210,000 iterations, 32-byte salt, 64-byte key)
compatible with the Node/TypeScript runtime.
"""
import hashlib
import hmac
import os
import re
import time
import datetime

PBKDF2_ITERATIONS = 210000
PBKDF2_KEYLEN = 64
PASSWORD_ALGO = 'pbkdf2_sha256_210000'
LOCKOUT_WINDOW_MS = 15 * 60 * 1000
MAX_FAILED_PER_IDENTIFIER = 5
MAX_FAILED_PER_IP = 12
DUMMY_SALT_HEX = os.urandom(32).hex()


def validate_password_strength(password: str) -> str | None:
    if not password or len(password) < 8:
        return "Password must be at least 8 characters long"
    if len(password) > 128:
        return "Password must not exceed 128 characters"
    if not re.search(r"[A-Za-z]", password) or not re.search(r"[0-9]", password):
        return "Password must include both letters and numbers"
    return None


def hash_password(password: str, salt: str | None = None, algo: str = PASSWORD_ALGO) -> tuple[str, str]:
    if salt is None:
        salt = os.urandom(32).hex()
    if algo == 'pbkdf2_legacy_100k':
        pwd_hash = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), bytes.fromhex(salt), 100000).hex()
    else:
        pwd_hash = hashlib.pbkdf2_hmac(
            'sha256',
            password.encode('utf-8'),
            bytes.fromhex(salt),
            PBKDF2_ITERATIONS,
            dklen=PBKDF2_KEYLEN
        ).hex()
    return pwd_hash, salt


def verify_password(provided_password: str, stored_hash: str, salt: str, algo: str = PASSWORD_ALGO) -> bool:
    candidate_hash, _ = hash_password(provided_password, salt, algo)
    return hmac.compare_digest(candidate_hash, stored_hash)


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode('utf-8')).hexdigest()


def check_login_lockout(conn, identifier: str, ip_address: str) -> tuple[bool, int]:
    now_ms = int(time.time() * 1000)
    cutoff_ms = now_ms - LOCKOUT_WINDOW_MS
    conn.execute("DELETE FROM login_attempts WHERE attempted_at < ?", (cutoff_ms,))
    conn.commit()

    norm_id = (identifier or '').strip().lower()
    row_id = conn.execute(
        "SELECT COUNT(*) as cnt, MIN(attempted_at) as oldest FROM login_attempts WHERE identifier = ? AND attempted_at >= ?",
        (norm_id, cutoff_ms)
    ).fetchone()
    if row_id and row_id['cnt'] >= MAX_FAILED_PER_IDENTIFIER and row_id['oldest']:
        retry_sec = max(1, int((row_id['oldest'] + LOCKOUT_WINDOW_MS - now_ms + 999) // 1000))
        return True, retry_sec

    row_ip = conn.execute(
        "SELECT COUNT(*) as cnt, MIN(attempted_at) as oldest FROM login_attempts WHERE ip_address = ? AND attempted_at >= ?",
        (ip_address or 'unknown', cutoff_ms)
    ).fetchone()
    if row_ip and row_ip['cnt'] >= MAX_FAILED_PER_IP and row_ip['oldest']:
        retry_sec = max(1, int((row_ip['oldest'] + LOCKOUT_WINDOW_MS - now_ms + 999) // 1000))
        return True, retry_sec

    return False, 0


def record_failed_attempt(conn, identifier: str, ip_address: str) -> None:
    conn.execute(
        "INSERT INTO login_attempts (identifier, ip_address, attempted_at) VALUES (?, ?, ?)",
        ((identifier or '').strip().lower(), ip_address or 'unknown', int(time.time() * 1000))
    )
    conn.commit()


def clear_failed_attempts(conn, identifier: str) -> None:
    conn.execute("DELETE FROM login_attempts WHERE identifier = ?", ((identifier or '').strip().lower(),))
    conn.commit()


def create_session_record(conn, user_id: int, ip_address: str = '', user_agent: str = '') -> dict:
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    conn.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (now_iso,))
    ttl_hours = max(1, min(72, int(os.environ.get('SESSION_TTL_HOURS', '8') or '8')))
    raw_token = os.urandom(32).hex()
    token_hash = hash_session_token(raw_token)
    csrf_token = os.urandom(32).hex()
    expires_at = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=ttl_hours)).isoformat()

    conn.execute(
        """INSERT INTO auth_sessions (session_token_hash, user_id, csrf_token, ip_address, user_agent, expires_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (token_hash, user_id, csrf_token, ip_address, (user_agent or '')[:255], expires_at)
    )
    conn.commit()
    return {'raw_token': raw_token, 'csrf_token': csrf_token, 'expires_at': expires_at}


def validate_session_record(conn, raw_token: str) -> dict | None:
    if not raw_token or len(raw_token) < 32:
        return None
    token_hash = hash_session_token(raw_token)
    row = conn.execute(
        """SELECT s.csrf_token, s.expires_at,
                  u.user_id, u.name, u.username, u.email, u.role, u.department, u.is_active, u.last_login_at, u.created_at
           FROM auth_sessions s
           JOIN users u ON s.user_id = u.user_id
           WHERE s.session_token_hash = ?""",
        (token_hash,)
    ).fetchone()
    if not row:
        return None

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    exp_dt = datetime.datetime.fromisoformat(row['expires_at'].replace('Z', '+00:00'))
    if exp_dt.tzinfo is None:
        exp_dt = exp_dt.replace(tzinfo=datetime.timezone.utc)

    if exp_dt <= now_utc or int(row['is_active']) != 1:
        conn.execute("DELETE FROM auth_sessions WHERE session_token_hash = ?", (token_hash,))
        conn.commit()
        return None

    return {
        'csrf_token': row['csrf_token'],
        'expires_at': row['expires_at'],
        'user': {
            'id': row['user_id'],
            'user_id': row['user_id'],
            'name': row['name'] or row['username'],
            'username': row['username'],
            'email': row['email'] or '',
            'role': row['role'],
            'department': row['department'] or 'Artificial Intelligence & Data Science',
            'is_active': bool(row['is_active']),
            'last_login_at': row['last_login_at'],
            'created_at': row['created_at'],
        }
    }
