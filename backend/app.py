"""
Flask REST API for REAL-TIME MULTI-FACE RECOGNITION ATTENDANCE SYSTEM
Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh
"""
import os
import json
import hmac
import datetime
from functools import wraps
from flask import Flask, request, jsonify, g, make_response
try:
    from flask_cors import CORS
except ImportError:
    CORS = None

from database import get_connection, init_db, BOOTSTRAP_TOKEN_FILE, RECOVERY_TOKEN_FILE
from location_service import verify_campus_location
from face_engine import match_multiple_faces, gallery_singleton, l2_normalize_list
from auth import (
    hash_password,
    verify_password,
    validate_password_strength,
    check_login_lockout,
    record_failed_attempt,
    clear_failed_attempts,
    create_session_record,
    validate_session_record,
    hash_session_token,
    PASSWORD_ALGO,
    DUMMY_SALT_HEX,
)

SESSION_COOKIE_NAME = 'lbrce_sid'
GENERIC_LOGIN_ERROR = 'Invalid credentials. Please verify your email/username and password.'


def create_app(db_path: str | None = None):
    app = Flask(__name__)
    if CORS is not None:
        CORS(app, supports_credentials=True)

    init_db(db_path)
    gallery_singleton.get_gallery(lambda: get_connection(db_path))

    def db_conn():
        return get_connection(db_path)

    def get_client_ip() -> str:
        xff = request.headers.get('X-Forwarded-For', '')
        if xff:
            return xff.split(',')[0].strip()
        return request.remote_addr or 'unknown'

    def extract_token():
        auth_header = request.headers.get('Authorization', '')
        if auth_header.lower().startswith('bearer '):
            token = auth_header[7:].strip()
            if token:
                return token, False
        cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
        if cookie_token:
            return cookie_token, True
        return None, False

    def set_session_cookie(resp, raw_token: str):
        secure = request.is_secure or request.headers.get('X-Forwarded-Proto', '') == 'https'
        resp.set_cookie(
            SESSION_COOKIE_NAME,
            raw_token,
            max_age=8 * 3600,
            httponly=True,
            secure=secure,
            samesite='None' if secure else 'Lax',
            path='/'
        )
        return resp

    def require_auth(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            raw_token, via_cookie = extract_token()
            if not raw_token:
                return jsonify({'error': 'Authentication required. Please sign in.'}), 401

            conn = db_conn()
            session = validate_session_record(conn, raw_token)
            conn.close()

            if not session:
                resp = make_response(jsonify({'error': 'Session expired or invalid. Please sign in again.'}), 401)
                resp.delete_cookie(SESSION_COOKIE_NAME, path='/')
                return resp

            if via_cookie and request.method in ('POST', 'PUT', 'PATCH', 'DELETE'):
                provided_csrf = request.headers.get('X-CSRF-Token', '')
                if not provided_csrf or not hmac.compare_digest(provided_csrf, session['csrf_token']):
                    return jsonify({'error': 'CSRF verification failed for cookie-authenticated request.'}), 403

            g.auth_user = session['user']
            g.auth_token = raw_token
            g.csrf_token = session['csrf_token']
            return fn(*args, **kwargs)
        return wrapper

    def require_role(*roles):
        def decorator(fn):
            @wraps(fn)
            def wrapper(*args, **kwargs):
                user = getattr(g, 'auth_user', None)
                if not user:
                    return jsonify({'error': 'Authentication required.'}), 401
                if user.get('role') not in roles:
                    return jsonify({'error': 'Forbidden: Administrator privileges are required.'}), 403
                return fn(*args, **kwargs)
            return wrapper
        return decorator

    def get_settings() -> dict:
        conn = db_conn()
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
        conn.close()
        settings = {r['key']: r['value'] for r in rows}

        raw_lat = settings.get('campus_latitude', '').strip()
        raw_lon = settings.get('campus_longitude', '').strip()

        return {
            'campus_name': settings.get(
                'campus_name',
                'Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh'
            ),
            'campus_latitude': float(raw_lat) if raw_lat else None,
            'campus_longitude': float(raw_lon) if raw_lon else None,
            'coordinates_confirmed': settings.get('coordinates_confirmed', 'false') == 'true',
            'allowed_radius': float(settings.get('allowed_radius', 100.0)),
            'minimum_location_accuracy': float(settings.get('minimum_location_accuracy', 60.0)),
            'location_restriction_enabled': settings.get('location_restriction_enabled', 'true') == 'true',
            'recognition_threshold': float(
                settings.get('recognition_threshold', gallery_singleton.default_threshold)
            ),
        }

    # --- Public Auth Routes ---
    @app.route('/api/auth/setup-status', methods=['GET'])
    def setup_status():
        conn = db_conn()
        cnt = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1").fetchone()[0]
        conn.close()
        return jsonify({'hasAdmin': cnt > 0})

    @app.route('/api/auth/bootstrap-admin', methods=['POST'])
    def bootstrap_admin():
        conn = db_conn()
        cnt = conn.execute("SELECT COUNT(*) FROM users WHERE role = 'admin' AND is_active = 1").fetchone()[0]
        if cnt > 0:
            conn.close()
            return jsonify({'error': 'Initial Administrator already exists. Public setup is disabled.'}), 409

        data = request.get_json() or {}
        provided_token = (data.get('setup_token') or '').strip()
        expected_token = os.environ.get('ADMIN_SETUP_TOKEN', '').strip()
        if not expected_token and os.path.exists(BOOTSTRAP_TOKEN_FILE):
            with open(BOOTSTRAP_TOKEN_FILE, 'r', encoding='utf-8') as f:
                expected_token = f.read().strip()

        if not provided_token or not expected_token or not hmac.compare_digest(provided_token, expected_token):
            record_failed_attempt(conn, '__bootstrap_admin__', get_client_ip())
            conn.close()
            return jsonify({
                'error': 'Invalid Server Setup Token. Enter the exact 40-character one-time token from .admin_setup_token or ADMIN_SETUP_TOKEN.'
            }), 400

        name = (data.get('name') or '').strip()
        username = (data.get('username') or '').strip().lower()
        email = (data.get('email') or '').strip().lower()
        password = data.get('password') or ''

        pwd_err = validate_password_strength(password)
        if not name or not username or not email or pwd_err:
            conn.close()
            return jsonify({'error': pwd_err or 'Name, username, email, and strong password are required.'}), 400

        pwd_hash, salt = hash_password(password)
        cur = conn.cursor()
        cur.execute(
            """INSERT INTO users (name, username, email, password_hash, salt, password_algo, role, department, is_active)
               VALUES (?, ?, ?, ?, ?, ?, 'admin', 'Administration', 1)""",
            (name, username, email, pwd_hash, salt, PASSWORD_ALGO)
        )
        uid = cur.lastrowid
        conn.commit()
        session = create_session_record(conn, uid, get_client_ip(), request.headers.get('User-Agent', ''))
        user_row = conn.execute("SELECT * FROM users WHERE user_id = ?", (uid,)).fetchone()
        conn.close()

        if os.path.exists(BOOTSTRAP_TOKEN_FILE):
            try:
                os.remove(BOOTSTRAP_TOKEN_FILE)
            except OSError:
                pass

        resp = make_response(jsonify({
            'success': True,
            'user': {
                'id': user_row['user_id'],
                'user_id': user_row['user_id'],
                'name': user_row['name'],
                'username': user_row['username'],
                'email': user_row['email'],
                'role': user_row['role'],
                'department': user_row['department'],
                'is_active': True,
            },
            'token': session['raw_token'],
            'csrf_token': session['csrf_token'],
            'expires_at': session['expires_at'],
        }), 201)
        return set_session_cookie(resp, session['raw_token'])

    @app.route('/api/auth/login', methods=['POST'])
    def login():
        data = request.get_json() or {}
        identifier = str(data.get('identifier') or data.get('email') or data.get('username') or '').strip()
        password = data.get('password') or ''
        if not identifier or not password:
            return jsonify({'error': 'Email/username and password are required.'}), 400

        ip = get_client_ip()
        conn = db_conn()
        locked, retry_sec = check_login_lockout(conn, identifier, ip)
        if locked:
            conn.close()
            resp = make_response(jsonify({
                'error': 'Too many failed login attempts. Account or IP is temporarily locked.',
                'retry_after_seconds': retry_sec
            }), 429)
            resp.headers['Retry-After'] = str(retry_sec)
            return resp

        norm = identifier.lower()
        user = conn.execute(
            "SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
            (norm, norm)
        ).fetchone()

        if not user:
            hash_password(password, DUMMY_SALT_HEX)
            record_failed_attempt(conn, norm, ip)
            conn.close()
            return jsonify({'error': GENERIC_LOGIN_ERROR}), 401

        algo = user['password_algo'] if 'password_algo' in user.keys() else PASSWORD_ALGO
        if not verify_password(password, user['password_hash'], user['salt'], algo):
            record_failed_attempt(conn, norm, ip)
            conn.close()
            return jsonify({'error': GENERIC_LOGIN_ERROR}), 401

        if int(user['is_active']) != 1:
            conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user['user_id'],))
            conn.commit()
            record_failed_attempt(conn, norm, ip)
            conn.close()
            return jsonify({'error': GENERIC_LOGIN_ERROR}), 401

        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        conn.execute("UPDATE users SET last_login_at = ? WHERE user_id = ?", (now_iso, user['user_id']))
        conn.commit()
        clear_failed_attempts(conn, norm)
        session = create_session_record(conn, user['user_id'], ip, request.headers.get('User-Agent', ''))
        conn.close()

        resp = make_response(jsonify({
            'success': True,
            'user': {
                'id': user['user_id'],
                'user_id': user['user_id'],
                'name': user['name'] or user['username'],
                'username': user['username'],
                'email': user['email'] or '',
                'role': user['role'],
                'department': user['department'] or 'Artificial Intelligence & Data Science',
                'is_active': True,
                'last_login_at': now_iso,
            },
            'token': session['raw_token'],
            'csrf_token': session['csrf_token'],
            'expires_at': session['expires_at']
        }))
        return set_session_cookie(resp, session['raw_token'])

    @app.route('/api/auth/forgot-password', methods=['POST'])
    def forgot_password():
        ip = get_client_ip()
        conn = db_conn()
        locked, retry_sec = check_login_lockout(conn, '__password_recovery__', ip)
        if locked:
            conn.close()
            resp = make_response(jsonify({
                'error': 'Too many failed recovery attempts. Please wait before trying again.',
                'retry_after_seconds': retry_sec
            }), 429)
            resp.headers['Retry-After'] = str(retry_sec)
            return resp

        data = request.get_json() or {}
        identifier = str(data.get('identifier') or data.get('email') or data.get('username') or '').strip()
        provided_token = str(data.get('recovery_token') or '').strip()
        new_password = data.get('new_password') or ''

        if not identifier or not provided_token or not new_password:
            conn.close()
            return jsonify({
                'error': 'Email/username, server recovery token, and new strong password are required.'
            }), 400

        env_token = os.environ.get('PASSWORD_RECOVERY_TOKEN', '').strip()
        root_token_file = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '.password_recovery_token'))
        matched_source = None

        if env_token and env_token != 'MY_PASSWORD_RECOVERY_TOKEN' and hmac.compare_digest(provided_token, env_token):
            matched_source = 'env'
        else:
            for candidate_file in (RECOVERY_TOKEN_FILE, root_token_file):
                if os.path.exists(candidate_file):
                    with open(candidate_file, 'r', encoding='utf-8') as f:
                        file_tok = f.read().strip()
                    if file_tok and hmac.compare_digest(provided_token, file_tok):
                        matched_source = 'file'
                        break

        if not matched_source:
            record_failed_attempt(conn, '__password_recovery__', ip)
            conn.close()
            return jsonify({
                'error': 'Invalid Server Recovery Token. Enter your configured PASSWORD_RECOVERY_TOKEN or the one-time token from .password_recovery_token.'
            }), 400

        pwd_err = validate_password_strength(new_password)
        if pwd_err:
            conn.close()
            return jsonify({'error': pwd_err}), 400

        norm = identifier.lower()
        user = conn.execute(
            "SELECT * FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
            (norm, norm)
        ).fetchone()
        if not user or int(user['is_active']) != 1:
            conn.close()
            return jsonify({'error': 'No active account matches the provided email or username.'}), 400

        pwd_hash, salt = hash_password(new_password)
        conn.execute(
            "UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?",
            (pwd_hash, salt, PASSWORD_ALGO, user['user_id'])
        )
        conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (user['user_id'],))
        conn.commit()
        clear_failed_attempts(conn, norm)
        clear_failed_attempts(conn, user['username'].lower())
        if user['email']:
            clear_failed_attempts(conn, user['email'].lower())
        clear_failed_attempts(conn, '__password_recovery__')
        conn.close()

        if matched_source == 'file':
            next_tok = os.urandom(20).hex()
            for candidate_file in (RECOVERY_TOKEN_FILE, root_token_file):
                if os.path.exists(candidate_file):
                    fd = os.open(candidate_file, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                    with os.fdopen(fd, 'w') as f:
                        f.write(next_tok + '\n')

        return jsonify({
            'success': True,
            'username': user['username'],
            'message': f"Password reset successfully for {user['username']}. Please sign in with your new password."
        })

    @app.route('/api/auth/me', methods=['GET'])
    @require_auth
    def auth_me():
        return jsonify({
            'authenticated': True,
            'user': g.auth_user,
            'csrf_token': g.csrf_token
        })

    @app.route('/api/auth/change-password', methods=['POST'])
    @require_auth
    def change_password():
        data = request.get_json() or {}
        current_password = data.get('current_password') or ''
        new_password = data.get('new_password') or ''
        if not current_password or not new_password:
            return jsonify({'error': 'Current password and new strong password are required.'}), 400

        conn = db_conn()
        user = conn.execute("SELECT * FROM users WHERE user_id = ?", (g.auth_user['user_id'],)).fetchone()
        if not user or int(user['is_active']) != 1:
            conn.close()
            return jsonify({'error': 'Active user account not found.'}), 400

        algo = user['password_algo'] if 'password_algo' in user.keys() else PASSWORD_ALGO
        if not verify_password(current_password, user['password_hash'], user['salt'], algo):
            conn.close()
            return jsonify({'error': 'Current password is incorrect.'}), 400

        pwd_err = validate_password_strength(new_password)
        if pwd_err:
            conn.close()
            return jsonify({'error': pwd_err}), 400

        if current_password == new_password:
            conn.close()
            return jsonify({'error': 'New password must be different from your current password.'}), 400

        pwd_hash, salt = hash_password(new_password)
        conn.execute(
            "UPDATE users SET password_hash = ?, salt = ?, password_algo = ? WHERE user_id = ?",
            (pwd_hash, salt, PASSWORD_ALGO, user['user_id'])
        )
        conn.execute(
            "DELETE FROM auth_sessions WHERE user_id = ? AND session_token_hash != ?",
            (user['user_id'], hash_session_token(g.auth_token))
        )
        conn.commit()
        conn.close()
        return jsonify({
            'success': True,
            'message': 'Password updated successfully. Any other active sessions have been signed out.'
        })

    @app.route('/api/auth/logout', methods=['POST'])
    @require_auth
    def logout():
        conn = db_conn()
        conn.execute("DELETE FROM auth_sessions WHERE session_token_hash = ?", (hash_session_token(g.auth_token),))
        conn.commit()
        conn.close()
        resp = make_response(jsonify({'success': True, 'message': 'Logged out successfully'}))
        resp.delete_cookie(SESSION_COOKIE_NAME, path='/')
        return resp

    # --- Admin-Only User Management Routes ---
    @app.route('/api/users', methods=['GET'])
    @require_auth
    @require_role('admin')
    def list_users():
        conn = db_conn()
        rows = conn.execute(
            "SELECT user_id, name, username, email, role, department, is_active, last_login_at, created_at FROM users ORDER BY user_id ASC"
        ).fetchall()
        conn.close()
        return jsonify([{
            'id': r['user_id'],
            'user_id': r['user_id'],
            'name': r['name'] or r['username'],
            'username': r['username'],
            'email': r['email'] or '',
            'role': r['role'],
            'department': r['department'] or 'Artificial Intelligence & Data Science',
            'is_active': bool(r['is_active']),
            'last_login_at': r['last_login_at'],
            'created_at': r['created_at'],
        } for r in rows])

    @app.route('/api/users', methods=['POST'])
    @require_auth
    @require_role('admin')
    def create_user():
        data = request.get_json() or {}
        name = (data.get('name') or '').strip()
        username = (data.get('username') or '').strip().lower()
        email = (data.get('email') or '').strip().lower()
        password = data.get('password') or ''
        role = 'admin' if data.get('role') == 'admin' else 'faculty'
        department = (data.get('department') or 'Artificial Intelligence & Data Science').strip()
        is_active = 0 if data.get('is_active') is False else 1

        if not name or not username or not email:
            return jsonify({'error': 'Name, username, and email are required'}), 400
        pwd_err = validate_password_strength(password)
        if pwd_err:
            return jsonify({'error': pwd_err}), 400

        conn = db_conn()
        dup = conn.execute(
            "SELECT user_id FROM users WHERE LOWER(username) = ? OR LOWER(email) = ?",
            (username, email)
        ).fetchone()
        if dup:
            conn.close()
            return jsonify({'error': 'Username or email already exists'}), 409

        pwd_hash, salt = hash_password(password)
        cur = conn.cursor()
        cur.execute(
            """INSERT INTO users (name, username, email, password_hash, salt, password_algo, role, department, is_active)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (name, username, email, pwd_hash, salt, PASSWORD_ALGO, role, department, is_active)
        )
        uid = cur.lastrowid
        conn.commit()
        conn.close()
        return jsonify({
            'success': True,
            'user': {
                'id': uid,
                'user_id': uid,
                'name': name,
                'username': username,
                'email': email,
                'role': role,
                'department': department,
                'is_active': bool(is_active),
            }
        }), 201

    @app.route('/api/users/<int:target_id>/status', methods=['PATCH'])
    @require_auth
    @require_role('admin')
    def update_user_status(target_id: int):
        data = request.get_json() or {}
        if 'is_active' not in data:
            return jsonify({'error': 'is_active boolean is required'}), 400
        if target_id == g.auth_user['user_id'] and not data['is_active']:
            return jsonify({'error': 'Administrators cannot deactivate their own account'}), 400

        conn = db_conn()
        cur = conn.cursor()
        cur.execute("UPDATE users SET is_active = ? WHERE user_id = ?", (1 if data['is_active'] else 0, target_id))
        if cur.rowcount == 0:
            conn.close()
            return jsonify({'error': 'User not found'}), 404
        if not data['is_active']:
            conn.execute("DELETE FROM auth_sessions WHERE user_id = ?", (target_id,))
        conn.commit()
        conn.close()
        return jsonify({'success': True})

    # --- Protected Application Routes ---
    @app.route('/api/dashboard', methods=['GET'])
    @require_auth
    def get_dashboard():
        conn = db_conn()
        today = datetime.date.today().isoformat()

        total_students = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
        present_today = conn.execute(
            "SELECT COUNT(DISTINCT student_id) FROM attendance WHERE attendance_date = ? AND status = 'PRESENT'",
            (today,)
        ).fetchone()[0]

        absent_today = max(0, total_students - present_today)
        attendance_pct = round((present_today / total_students) * 100) if total_students > 0 else 0

        recent_rows = conn.execute("""
            SELECT a.*, s.name, s.roll_number, s.department, s.section, sess.session_name
            FROM attendance a
            JOIN students s ON a.student_id = s.student_id
            JOIN attendance_sessions sess ON a.session_id = sess.session_id
            ORDER BY a.attendance_date DESC, a.attendance_time DESC
            LIMIT 10
        """).fetchall()

        trends = []
        for i in range(6, -1, -1):
            d = (datetime.date.today() - datetime.timedelta(days=i)).isoformat()
            count = conn.execute(
                "SELECT COUNT(DISTINCT student_id) FROM attendance WHERE attendance_date = ? AND status = 'PRESENT'",
                (d,)
            ).fetchone()[0]
            trends.append({'date': d, 'present': count, 'total': total_students})

        dept_rows = conn.execute("SELECT department, COUNT(*) as count FROM students GROUP BY department").fetchall()
        department_breakdown = [{'department': r['department'], 'total': r['count'], 'present': 0} for r in dept_rows]
        conn.close()

        return jsonify({
            'totalStudents': total_students,
            'presentToday': present_today,
            'absentToday': absent_today,
            'attendancePercentage': attendance_pct,
            'recentRecords': [dict(r) for r in recent_rows],
            'trends': trends,
            'departmentBreakdown': department_breakdown,
            'campusSettings': get_settings()
        })

    @app.route('/api/students', methods=['GET'])
    @require_auth
    def list_students():
        conn = db_conn()
        rows = conn.execute("""
            SELECT s.student_id, s.name, s.roll_number, s.department, s.section, s.created_at,
                   COUNT(e.embedding_id) as sample_count
            FROM students s
            LEFT JOIN face_embeddings e ON s.student_id = e.student_id
            GROUP BY s.student_id
            ORDER BY s.roll_number ASC
        """).fetchall()
        conn.close()
        return jsonify([dict(r) for r in rows])

    @app.route('/api/students', methods=['POST'])
    @require_auth
    @require_role('admin')
    def create_student():
        data = request.get_json() or {}
        name = (data.get('name') or '').strip()
        roll_number = (data.get('roll_number') or '').strip().upper()
        department = (data.get('department') or '').strip()
        section = (data.get('section') or 'A').strip()
        embeddings = data.get('embeddings', [])
        images_base64 = data.get('images_base64', [])

        if not name or not roll_number or not department:
            return jsonify({'error': 'Name, roll number, and department are required'}), 400

        if not embeddings and images_base64:
            for img_b64 in images_base64:
                extracted = gallery_singleton.extract_faces_from_base64(img_b64)
                if len(extracted) != 1:
                    return jsonify({
                        'error': f'Enrollment image must contain exactly 1 clear face (detected {len(extracted)})'
                    }), 400
                embeddings.append(extracted[0]['embedding'])

        if not embeddings:
            return jsonify({'error': 'At least one face embedding vector or image is required'}), 400

        conn = db_conn()
        existing = conn.execute("SELECT student_id FROM students WHERE roll_number = ?", (roll_number,)).fetchone()
        if existing:
            conn.close()
            return jsonify({'error': f'Roll number {roll_number} already registered'}), 409

        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO students (name, roll_number, department, section) VALUES (?, ?, ?, ?)",
            (name, roll_number, department, section)
        )
        student_id = cursor.lastrowid

        for idx, emb in enumerate(embeddings):
            norm_emb = l2_normalize_list(emb)
            cursor.execute(
                "INSERT INTO face_embeddings (student_id, embedding_json, image_sample_index) VALUES (?, ?, ?)",
                (student_id, json.dumps(norm_emb), idx)
            )

        conn.commit()
        conn.close()
        gallery_singleton.invalidate_cache()

        return jsonify({
            'student_id': student_id,
            'message': f'Student {name} ({roll_number}) registered with {len(embeddings)} L2-normalized embeddings'
        }), 201

    @app.route('/api/students/<int:student_id>', methods=['DELETE'])
    @require_auth
    @require_role('admin')
    def delete_student(student_id: int):
        conn = db_conn()
        cur = conn.cursor()
        cur.execute("DELETE FROM students WHERE student_id = ?", (student_id,))
        changed = cur.rowcount > 0
        conn.commit()
        conn.close()
        gallery_singleton.invalidate_cache()
        if not changed:
            return jsonify({'error': 'Student not found'}), 404
        return jsonify({'success': True, 'message': 'Student and biometric embeddings purged'})

    @app.route('/api/location/verify', methods=['POST'])
    @require_auth
    def verify_location():
        data = request.get_json() or {}
        settings = get_settings()
        result = verify_campus_location(
            data.get('latitude'),
            data.get('longitude'),
            data.get('accuracy'),
            settings
        )
        return jsonify(result)

    @app.route('/api/settings/location', methods=['GET'])
    @require_auth
    def get_location_settings():
        return jsonify(get_settings())

    @app.route('/api/settings/location', methods=['PUT'])
    @require_auth
    @require_role('admin')
    def update_location_settings():
        conn = db_conn()
        data = request.get_json() or {}
        for k, v in data.items():
            val_str = '' if v is None else ('true' if v is True else ('false' if v is False else str(v)))
            conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (k, val_str))
        conn.commit()
        conn.close()
        return jsonify({'success': True, 'settings': get_settings()})

    @app.route('/api/attendance/recognize', methods=['POST'])
    @require_auth
    def recognize_and_mark():
        data = request.get_json() or {}
        faces = data.get('faces', [])
        image_base64 = data.get('image_base64')
        location = data.get('location', {})
        settings = get_settings()

        # Mandatory backend campus geofence verification — logging in NEVER bypasses location verification
        loc_check = verify_campus_location(
            location.get('latitude'),
            location.get('longitude'),
            location.get('accuracy'),
            settings
        )

        if not loc_check['is_verified']:
            return jsonify({
                'success': False,
                'attendance_blocked': True,
                'error': 'Campus Location Verification Failed',
                'location': loc_check,
                'message': loc_check['reason']
            }), 403

        if not faces and image_base64:
            faces = gallery_singleton.extract_faces_from_base64(image_base64)

        if not faces:
            return jsonify({'error': 'No detectable faces provided'}), 400

        registered_faces = gallery_singleton.get_gallery(db_conn)
        matches = match_multiple_faces(faces, registered_faces, settings['recognition_threshold'])

        conn = db_conn()
        today = datetime.date.today().isoformat()
        now_time = datetime.datetime.now().strftime("%H:%M:%S")

        sess = conn.execute(
            "SELECT session_id FROM attendance_sessions WHERE session_date = ? ORDER BY session_id DESC LIMIT 1",
            (today,)
        ).fetchone()
        if sess:
            session_id = sess['session_id']
        else:
            c = conn.cursor()
            c.execute(
                "INSERT INTO attendance_sessions (session_name, session_date, created_by) VALUES (?, ?, ?)",
                (f"Classroom Session - {today}", today, g.auth_user['name'])
            )
            session_id = c.lastrowid
            conn.commit()

        results = []
        seen_in_frame = set()
        for m in matches:
            if not m['is_recognized'] or not m['student_id']:
                results.append({**m, 'status': 'UNKNOWN', 'already_marked': False, 'attendance_id': None})
                continue

            sid = m['student_id']
            if sid in seen_in_frame:
                results.append({**m, 'status': 'ALREADY_MARKED', 'already_marked': True, 'attendance_id': None})
                continue
            seen_in_frame.add(sid)

            existing = conn.execute(
                "SELECT attendance_id FROM attendance WHERE student_id = ? AND session_id = ? AND attendance_date = ?",
                (sid, session_id, today)
            ).fetchone()

            if existing:
                results.append({
                    **m,
                    'status': 'ALREADY_MARKED',
                    'already_marked': True,
                    'attendance_id': existing['attendance_id']
                })
            else:
                cur = conn.cursor()
                cur.execute("""
                    INSERT INTO attendance (
                        student_id, session_id, attendance_date, attendance_time,
                        status, recognition_confidence, location_verified,
                        distance_from_campus, method
                    ) VALUES (?, ?, ?, ?, 'PRESENT', ?, 1, ?, 'LIVE_CAMERA')
                """, (sid, session_id, today, now_time, m['confidence'], loc_check['distance_meters']))
                conn.commit()
                results.append({
                    **m,
                    'status': 'MARKED_PRESENT',
                    'already_marked': False,
                    'attendance_id': cur.lastrowid
                })

        conn.close()
        return jsonify({
            'success': True,
            'location': loc_check,
            'results': results
        })

    @app.route('/api/attendance', methods=['GET'])
    @require_auth
    def get_attendance():
        conn = db_conn()
        rows = conn.execute("""
            SELECT a.*, s.name, s.roll_number, s.department, s.section, sess.session_name
            FROM attendance a
            JOIN students s ON a.student_id = s.student_id
            JOIN attendance_sessions sess ON a.session_id = sess.session_id
            ORDER BY a.attendance_date DESC, a.attendance_time DESC
        """).fetchall()
        conn.close()
        return jsonify([dict(r) for r in rows])

    return app


app = create_app()

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5000))
    app.run(host='0.0.0.0', port=port, debug=False)
