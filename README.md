# REAL-TIME MULTI-FACE RECOGNITION-BASED ATTENDANCE SYSTEM USING COMPUTER VISION

**Institution:** Lakireddy Bali Reddy College of Engineering (LBRCE), Mylavaram, Andhra Pradesh, India  
**Academic Degree:** Bachelor of Technology (B.Tech) Final-Year Capstone Project  

---

## 1. Project Overview

This full-stack application detects and identifies multiple students simultaneously from a live webcam stream, classroom group photograph, or lecture video recording, and records attendance in a relational SQLite database **only when authorized authentication, biometric verification, and server-side campus geofencing all succeed**:

1. **Role-Based Authentication & Access Control (`Admin` & `Faculty`):**
   - Passwords are stored exclusively as salted **`PBKDF2-HMAC-SHA256`** hashes (`210,000` iterations, `32`-byte cryptographic salt, `64`-byte derived key) with constant-time verification (`timingSafeEqual` / `hmac.compare_digest`).
   - **Zero universal default passwords** and **no public registration page**.
   - Server-persisted sessions (`auth_sessions` in SQLite) use `HttpOnly` cookies + `X-CSRF-Token` validation and `Authorization: Bearer` tokens, surviving server restarts and revoking immediately upon logout or account deactivation.
   - Brute-force protection locks repeated failed login attempts (`5` per account / `12` per IP over `15` minutes) with HTTP `429`.
   - **Admin** manages Faculty/Admin accounts, enrolls/edits/deletes students & face embeddings, configures geofence/threshold settings, reloads gallery caches, and exports reports.
   - **Faculty** accesses the Faculty dashboard, marks multi-face attendance via webcam or photo/video upload, views permitted student directories, and exports CSV/Excel reports. Direct calls by Faculty to Admin-only endpoints return **HTTP `403 Forbidden`**.
2. **Multi-Face Detection, 68-Landmark Alignment & Pretrained FaceNet 128-D Matching:** Faces are detected, affine-aligned (`160×160`), projected onto the 128-dimensional unit hypersphere ($\|\mathbf{e}\|_2 = 1$), and matched via cosine similarity against the enrolled student gallery using a validation-calibrated open-set threshold ($\tau^* = \mathbf{0.960}$, normalized $L_2$ distance $0.2828$). Faces below $\tau^*$ are strictly rejected as `Unknown`.
3. **Mandatory Backend Campus Geofencing (LBRCE, Mylavaram):** Campus coordinates are **never invented**. An administrator enters and explicitly confirms verified latitude and longitude values for **LBRCE, Mylavaram, Andhra Pradesh** in Location Settings (default permitted radius: **`100` metres**). Logging in never bypasses location verification.

---

## 2. Safe Initial Admin & Faculty Account Setup

### Creating the First Administrator Account (Choose Any One Method)

1. **Method A — Safe One-Time CLI Command (Node/TypeScript Runtime):**
   ```bash
   npm run setup-admin -- --name "Dr. K. Ramesh" --email "admin@lbrce.ac.in" --username "admin_lbrce" --password "YourStrongPassword2026"
   ```
   *(For the standalone Python Flask backend:)*
   ```bash
   python3 backend/setup_admin.py --name "Dr. K. Ramesh" --email "admin@lbrce.ac.in" --username "admin_lbrce" --password "YourStrongPassword2026"
   ```

2. **Method B — Environment Variables (`.env` or Cloud Secrets, Applied Once When `0` Admins Exist):**
   ```env
   INITIAL_ADMIN_NAME="Dr. K. Ramesh"
   INITIAL_ADMIN_EMAIL="admin@lbrce.ac.in"
   INITIAL_ADMIN_USERNAME="admin_lbrce"
   INITIAL_ADMIN_PASSWORD="YourStrongPassword2026"
   ```

3. **Method C — One-Time Server Bootstrap Token (`ADMIN_SETUP_TOKEN`):**
   - When `0` Admin accounts exist, the server generates a restricted (`0600`) one-time token in `.admin_setup_token` (or uses `ADMIN_SETUP_TOKEN` from `.env`).
   - Click **Unlock One-Time Admin Setup** on the Login Page and enter that server token. Once the first Admin is created, `.admin_setup_token` is deleted and `/api/auth/bootstrap-admin` permanently returns `403 Forbidden`.

### Creating & Managing Faculty Accounts
1. Sign in to the **Smart Attendance System** with an active **Admin** account.
2. Open **Manage Faculty & Users** in the left navigation sidebar.
3. Click **Add Faculty / Admin**, enter the faculty member's Full Name, Username, Institutional Email, Department, Role (`Faculty`), and an initial strong password ($\ge 8$ characters with letters and numbers), and click **Create Account**.
4. To suspend access at any time, click **Disable** next to the account — active sessions are revoked immediately and future logins are rejected.

---

## 3. Environment Variables (`.env.example`)

| Variable | Required | Description |
| :--- | :---: | :--- |
| `SESSION_TTL_HOURS` | Optional | Authenticated session lifetime in hours (default `8`) |
| `ADMIN_SETUP_TOKEN` | Optional | Secret token for one-time initial Admin setup when `0` Admins exist |
| `INITIAL_ADMIN_NAME` | Optional | Full name for one-time env-based initial Admin creation |
| `INITIAL_ADMIN_EMAIL` | Optional | Email for one-time env-based initial Admin creation |
| `INITIAL_ADMIN_USERNAME` | Optional | Username for one-time env-based initial Admin creation |
| `INITIAL_ADMIN_PASSWORD` | Optional | Strong password ($\ge 8$ chars, letters + numbers) for initial Admin |

---

## 4. Installation, Execution & Verification Commands

```bash
# 1. Install dependencies (Node/Vite/Express full-stack runtime)
npm install

# 2. Provision the first Administrator account (one-time)
npm run setup-admin -- --name "System Admin" --email "admin@lbrce.ac.in" --username "admin" --password "<StrongPassword>"

# 3. Start the full-stack server on Port 3000
npm run dev

# 4. Build production frontend bundle
npm run build

# 5. Run the complete end-to-end Auth + RBAC + ML + Geofence test suite (12 integration tests)
npx tsx test-full-system.ts

# 6. Run the Python backend unit test suite (12 unit tests)
python3 -m unittest backend/tests/test_attendance.py -v
```
