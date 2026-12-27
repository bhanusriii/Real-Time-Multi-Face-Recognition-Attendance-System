import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { dbInstance, AttendanceDatabase } from './src/server/database.ts';
import { apiRouter } from './src/server/routes.ts';
import { verifyCampusLocation } from './src/server/location.ts';
import { serverFaceEngine } from './src/server/serverFaceEngine.ts';
import { decodeImageBuffer, stitchMultiFaceScene } from './ml_pipeline/vision_utils.ts';

async function startEphemeralTestServer(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));
  app.use('/api', apiRouter);

  const server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  };
}

async function runSystemTests() {
  console.log('====================================================');
  console.log('RUNNING END-TO-END AUTH + RBAC + ML + GEOFENCE SUITE');
  console.log('Project: Smart Attendance System (Multi-Face CV)');
  console.log('Institution: LBRCE, Mylavaram, Andhra Pradesh, India');
  console.log('====================================================\n');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName} - ${detail || 'Assertion failed'}`);
      failed++;
    }
  }

  // Snapshot original settings & counts so we leave SQLite completely unchanged
  const originalSettings = dbInstance.getSettings();
  const initialStudentCount = dbInstance.getStudents().length;
  const initialEmbeddingCount = dbInstance.getAllEmbeddingsWithStudents().length;
  const initialAttendanceCount = dbInstance.getAttendanceRecords().length;

  await serverFaceEngine.warmupModelOnce();
  serverFaceEngine.loadSavedArtifacts();

  // Start ephemeral HTTP server mounting the exact production Express router
  let srv = await startEphemeralTestServer();
  let tempAdminId: number | null = null;
  let tempFacultyId: number | null = null;
  const tempStudentIds: number[] = [];

  try {
    // ----------------------------------------------------------------------
    // TEST 1: Unauthenticated users cannot access private APIs (HTTP 401)
    // ----------------------------------------------------------------------
    const unauthDash = await fetch(`${srv.baseUrl}/api/dashboard`);
    const unauthStudents = await fetch(`${srv.baseUrl}/api/students`);
    const unauthUsers = await fetch(`${srv.baseUrl}/api/users`);
    const unauthRecognize = await fetch(`${srv.baseUrl}/api/attendance/recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ faces: [] }),
    });
    const unauthSettingsPut = await fetch(`${srv.baseUrl}/api/settings/location`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowed_radius: 500 }),
    });

    assert(
      unauthDash.status === 401 &&
        unauthStudents.status === 401 &&
        unauthUsers.status === 401 &&
        unauthRecognize.status === 401 &&
        unauthSettingsPut.status === 401,
      '1. Unauthenticated requests to private dashboard, students, users, attendance, and settings APIs return 401'
    );

    // Verify no universal default password ('admin123') works
    const defaultPwdAttempt = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'admin', password: 'admin123' }),
    });
    assert(
      defaultPwdAttempt.status === 401,
      '2. Universal default password (admin/admin123) is absent and rejected'
    );

    // ----------------------------------------------------------------------
    // Create temporary Admin and Faculty test accounts directly via DB layer
    // ----------------------------------------------------------------------
    const suffix = Date.now();
    const adminPwd = `AdminTest#${suffix}`;
    const facultyPwd = `FacultyTest#${suffix}`;

    const createdAdmin = dbInstance.createUser({
      name: 'Test Admin LBRCE',
      username: `test_admin_${suffix}`,
      email: `test.admin.${suffix}@lbrce.ac.in`,
      password: adminPwd,
      role: 'admin',
      department: 'Administration',
    });
    tempAdminId = createdAdmin.user_id;

    // ----------------------------------------------------------------------
    // TEST 3: Valid Admin credentials log in and open Admin dashboard & /api/users
    // ----------------------------------------------------------------------
    const adminLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: createdAdmin.email, password: adminPwd }),
    });
    const adminLoginJson = (await adminLoginRes.json()) as any;
    const adminCookie = adminLoginRes.headers.get('set-cookie') || '';

    const adminDashRes = await fetch(`${srv.baseUrl}/api/dashboard`, {
      headers: { Authorization: `Bearer ${adminLoginJson.token}` },
    });
    const adminDashJson = (await adminDashRes.json()) as any;

    // Admin creates Faculty account via protected POST /api/users endpoint
    const createFacultyRes = await fetch(`${srv.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginJson.token}`,
      },
      body: JSON.stringify({
        name: 'Test Faculty AI&DS',
        username: `test_faculty_${suffix}`,
        email: `test.faculty.${suffix}@lbrce.ac.in`,
        password: facultyPwd,
        role: 'faculty',
        department: 'Artificial Intelligence & Data Science',
      }),
    });
    const createFacultyJson = (await createFacultyRes.json()) as any;
    tempFacultyId = createFacultyJson.user?.user_id ?? null;

    assert(
      adminLoginRes.status === 200 &&
        adminLoginJson.user?.role === 'admin' &&
        adminCookie.includes('HttpOnly') &&
        adminDashRes.status === 200 &&
        Boolean(adminDashJson.userSummary) &&
        createFacultyRes.status === 201 &&
        tempFacultyId !== null,
      '3. Valid Admin credentials authenticate, access Admin dashboard, and create Faculty account'
    );

    // ----------------------------------------------------------------------
    // TEST 4: Cookie-based CSRF protection blocks mutating requests without X-CSRF-Token
    // ----------------------------------------------------------------------
    const cookieHeaderVal = adminCookie.split(';')[0];
    const missingCsrfRes = await fetch(`${srv.baseUrl}/api/ml/reload-gallery`, {
      method: 'POST',
      headers: { Cookie: cookieHeaderVal },
    });
    const validCsrfRes = await fetch(`${srv.baseUrl}/api/ml/reload-gallery`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeaderVal,
        'X-CSRF-Token': adminLoginJson.csrf_token,
      },
    });
    assert(
      missingCsrfRes.status === 403 && validCsrfRes.status === 200,
      '4. Cookie-authenticated state-changing requests enforce CSRF token verification'
    );

    // ----------------------------------------------------------------------
    // TEST 5: Valid Faculty credentials open Faculty dashboard & permitted resources
    // ----------------------------------------------------------------------
    const facLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: `test_faculty_${suffix}`,
        password: facultyPwd,
      }),
    });
    const facLoginJson = (await facLoginRes.json()) as any;
    const facToken = facLoginJson.token;

    const facDashRes = await fetch(`${srv.baseUrl}/api/dashboard`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });
    const facDashJson = (await facDashRes.json()) as any;
    const facStudentsGet = await fetch(`${srv.baseUrl}/api/students`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });
    const facRecordsGet = await fetch(`${srv.baseUrl}/api/attendance`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });

    assert(
      facLoginRes.status === 200 &&
        facLoginJson.user?.role === 'faculty' &&
        facDashRes.status === 200 &&
        !('userSummary' in facDashJson) &&
        facStudentsGet.status === 200 &&
        facRecordsGet.status === 200,
      '5. Valid Faculty credentials open Faculty dashboard, student directory (read-only), and attendance logs'
    );

    // ----------------------------------------------------------------------
    // TEST 6: Faculty calling Admin-only endpoints directly receives HTTP 403 Forbidden
    // ----------------------------------------------------------------------
    const facUsersGet = await fetch(`${srv.baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });
    const facUsersPost = await fetch(`${srv.baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${facToken}`,
      },
      body: JSON.stringify({
        name: 'Unauthorized Admin Escalation',
        username: `rogue_${suffix}`,
        email: `rogue.${suffix}@lbrce.ac.in`,
        password: 'RoguePassword123',
        role: 'admin',
      }),
    });
    const facStudentPost = await fetch(`${srv.baseUrl}/api/students`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${facToken}`,
      },
      body: JSON.stringify({
        name: 'Unauthorized Student',
        roll_number: 'UNAUTH01',
        department: 'AI&DS',
        embeddings: [new Array(128).fill(0.1)],
      }),
    });
    const facSettingsPut = await fetch(`${srv.baseUrl}/api/settings/location`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${facToken}`,
      },
      body: JSON.stringify({ allowed_radius: 4000 }),
    });
    const facReloadPost = await fetch(`${srv.baseUrl}/api/ml/reload-gallery`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${facToken}` },
    });

    assert(
      facUsersGet.status === 403 &&
        facUsersPost.status === 403 &&
        facStudentPost.status === 403 &&
        facSettingsPut.status === 403 &&
        facReloadPost.status === 403,
      '6. Faculty attempting to call Admin-only APIs (users, student enrollment, settings, model reload) receives 403 Forbidden'
    );

    // ----------------------------------------------------------------------
    // TEST 7: Invalid credentials rejected generically + Brute-force rate-limit lockout (429)
    // ----------------------------------------------------------------------
    const probeIdentifier = `nonexistent_${suffix}@lbrce.ac.in`;
    const wrongExistingRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.41' },
      body: JSON.stringify({ identifier: createdAdmin.username, password: 'WrongPassword999' }),
    });
    const wrongExistingJson = (await wrongExistingRes.json()) as any;

    const wrongUnknownRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.42' },
      body: JSON.stringify({ identifier: probeIdentifier, password: 'WrongPassword999' }),
    });
    const wrongUnknownJson = (await wrongUnknownRes.json()) as any;

    // Trigger 4 more failures for probeIdentifier (total 5) -> 6th attempt must be 429 Locked Out
    for (let i = 0; i < 4; i++) {
      await fetch(`${srv.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.42' },
        body: JSON.stringify({ identifier: probeIdentifier, password: 'WrongPassword999' }),
      });
    }
    const lockedOutRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.42' },
      body: JSON.stringify({ identifier: probeIdentifier, password: 'WrongPassword999' }),
    });

    dbInstance.clearLoginAttemptsForIdentifier(createdAdmin.username);
    dbInstance.clearLoginAttemptsForIdentifier(probeIdentifier);

    assert(
      wrongExistingRes.status === 401 &&
        wrongUnknownRes.status === 401 &&
        wrongExistingJson.error === wrongUnknownJson.error &&
        lockedOutRes.status === 429,
      '7. Invalid credentials rejected with non-enumerating message & repeated failures trigger 429 lockout'
    );

    // ----------------------------------------------------------------------
    // TEST 8: Server restart preserves SQLite sessions & Logout revokes access
    // ----------------------------------------------------------------------
    await srv.close();
    const restartedDbCheck = new AttendanceDatabase();
    const sessionStillValidAfterRestart = restartedDbCheck.validateAuthSession(facToken);
    srv = await startEphemeralTestServer();

    const facMeAfterRestart = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });

    // Now logout Faculty session
    const logoutRes = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${facToken}` },
    });
    const facMeAfterLogout = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });
    const facDashAfterLogout = await fetch(`${srv.baseUrl}/api/dashboard`, {
      headers: { Authorization: `Bearer ${facToken}` },
    });

    assert(
      sessionStillValidAfterRestart !== null &&
        facMeAfterRestart.status === 200 &&
        logoutRes.status === 200 &&
        facMeAfterLogout.status === 401 &&
        facDashAfterLogout.status === 401,
      '8. Sessions persist across server restarts and Logout immediately revokes protected API access'
    );

    // ----------------------------------------------------------------------
    // TEST 9: Inactive accounts cannot log in & active sessions are revoked on deactivation
    // ----------------------------------------------------------------------
    const facReloginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `test_faculty_${suffix}`, password: facultyPwd }),
    });
    const facReloginJson = (await facReloginRes.json()) as any;

    const disableRes = await fetch(`${srv.baseUrl}/api/users/${tempFacultyId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginJson.token}`,
      },
      body: JSON.stringify({ is_active: false }),
    });

    const disabledSessionCheck = await fetch(`${srv.baseUrl}/api/dashboard`, {
      headers: { Authorization: `Bearer ${facReloginJson.token}` },
    });

    const inactiveLoginAttempt = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: `test_faculty_${suffix}`, password: facultyPwd }),
    });
    dbInstance.clearLoginAttemptsForIdentifier(`test_faculty_${suffix}`);

    assert(
      disableRes.status === 200 &&
        disabledSessionCheck.status === 401 &&
        inactiveLoginAttempt.status === 401,
      '9. Deactivating a user revokes active sessions and blocks inactive accounts from logging in'
    );

    // ----------------------------------------------------------------------
    // TEST 10: Logged-in Faculty/Admin still CANNOT bypass campus geofence on attendance
    // ----------------------------------------------------------------------
    dbInstance.updateSettings({
      campus_latitude: null,
      campus_longitude: null,
      coordinates_confirmed: false,
      allowed_radius: 100,
      location_restriction_enabled: true,
    });
    let gallery = serverFaceEngine.getGallery();
    if (gallery.length < 2) {
      const emb1 = new Array(128).fill(0).map((_, idx) => (idx === 0 ? 1 : 0.02));
      const emb2 = new Array(128).fill(0).map((_, idx) => (idx === 1 ? 1 : 0.02));
      const s1 = dbInstance.registerStudent({
        name: 'Temp Eval Student A',
        roll_number: `TMP_A_${suffix}`,
        department: 'Artificial Intelligence & Data Science',
        section: 'A',
        embeddings: [emb1],
      });
      const s2 = dbInstance.registerStudent({
        name: 'Temp Eval Student B',
        roll_number: `TMP_B_${suffix}`,
        department: 'Artificial Intelligence & Data Science',
        section: 'A',
        embeddings: [emb2],
      });
      tempStudentIds.push(s1.student_id, s2.student_id);
      serverFaceEngine.invalidateGalleryCache();
      gallery = serverFaceEngine.getGallery();
    }

    const authRecognizeUnconfirmed = await fetch(`${srv.baseUrl}/api/attendance/recognize`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginJson.token}`,
      },
      body: JSON.stringify({
        faces: [{ embedding: gallery[0].l2Embedding }],
        location: { latitude: 16.758, longitude: 80.63, accuracy: 12 },
      }),
    });
    const authRecognizeJson = (await authRecognizeUnconfirmed.json()) as any;

    // Also test confirmed geofence inside vs outside 100m
    const confirmedSettings = dbInstance.updateSettings({
      campus_latitude: 16.7565,
      campus_longitude: 80.632,
      coordinates_confirmed: true,
      allowed_radius: 100,
      minimum_location_accuracy: 60,
      location_restriction_enabled: true,
    });
    const insideCheck = verifyCampusLocation(16.7567, 80.6322, 15, confirmedSettings);
    const outsideCheck = verifyCampusLocation(16.7587, 80.6325, 15, confirmedSettings);

    assert(
      authRecognizeJson.success === false &&
        authRecognizeJson.attendance_blocked === true &&
        authRecognizeJson.summary.newly_marked === 0 &&
        insideCheck.isVerified &&
        !outsideCheck.isVerified,
      '10. Authenticated users still cannot bypass Haversine 100m campus geofence verification'
    );

    // ----------------------------------------------------------------------
    // TEST 11: Multi-Face CV Pipeline, Unknown Masking & Data Preservation Check
    // ----------------------------------------------------------------------
    const orthUnknown = new Array(128).fill(0).map((_, idx) => (idx % 2 === 0 ? 1 : -1));
    const mixedPredictions = serverFaceEngine.matchEmbeddingsAgainstGallery(
      [
        { embedding: gallery[0].l2Embedding },
        { embedding: gallery[1].l2Embedding },
        { embedding: orthUnknown },
      ],
      0.96
    );
    let multiFaceOk =
      mixedPredictions[0].is_recognized &&
      mixedPredictions[1].is_recognized &&
      !mixedPredictions[2].is_recognized &&
      mixedPredictions[2].name === 'Unknown' &&
      mixedPredictions[2].roll_number === null;

    const rawDir = path.resolve(process.cwd(), 'dataset_raw');
    if (fs.existsSync(rawDir)) {
      const jpgFiles = fs
        .readdirSync(rawDir)
        .filter(f => f.toLowerCase().endsWith('.jpg'))
        .sort();
      if (jpgFiles.length >= 2) {
        const imgA = decodeImageBuffer(fs.readFileSync(path.join(rawDir, jpgFiles[0])), '.jpg');
        const imgB = decodeImageBuffer(fs.readFileSync(path.join(rawDir, jpgFiles[1])), '.jpg');
        const stitched = stitchMultiFaceScene(
          [
            { rgb: imgA.rgb, width: imgA.width, height: imgA.height },
            { rgb: imgB.rgb, width: imgB.width, height: imgB.height },
          ],
          2,
          240,
          220,
          20
        );
        multiFaceOk = multiFaceOk && stitched.width > 0;
      }
    }

    assert(
      multiFaceOk,
      '11. Multi-face recognition & unknown-person identity masking remain intact'
    );

    // ----------------------------------------------------------------------
    // TEST 12: Self-Service Change Password & Single-Use Forgot Password Recovery
    // ----------------------------------------------------------------------
    const wrongCurrentPwdRes = await fetch(`${srv.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginJson.token}`,
      },
      body: JSON.stringify({
        current_password: 'IncorrectOldPassword99',
        new_password: `UpdatedAdmin#${suffix}`,
      }),
    });

    const changedAdminPwd = `UpdatedAdmin#${suffix}`;
    const validChangePwdRes = await fetch(`${srv.baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminLoginJson.token}`,
      },
      body: JSON.stringify({
        current_password: adminPwd,
        new_password: changedAdminPwd,
      }),
    });

    // Current session stays valid after self-service password change
    const meAfterChangeRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${adminLoginJson.token}` },
    });

    // Test single-use Server Recovery Token forgot-password flow
    dbInstance.ensurePasswordRecoveryToken();
    const recTokenPath = path.resolve(process.cwd(), '.password_recovery_token');
    const initialRecToken = fs.readFileSync(recTokenPath, 'utf-8').trim();

    const invalidRecRes = await fetch(`${srv.baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: createdAdmin.username,
        recovery_token: '0000000000000000000000000000000000000000',
        new_password: `RecoveredAdmin#${suffix}`,
      }),
    });

    const recoveredAdminPwd = `RecoveredAdmin#${suffix}`;
    const validRecRes = await fetch(`${srv.baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: createdAdmin.email,
        recovery_token: initialRecToken,
        new_password: recoveredAdminPwd,
      }),
    });

    // Reusing the same one-time recovery token must fail because it rotated immediately
    const replayRecRes = await fetch(`${srv.baseUrl}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: createdAdmin.email,
        recovery_token: initialRecToken,
        new_password: `ReplayAdmin#${suffix}`,
      }),
    });
    dbInstance.clearLoginAttemptsForIdentifier('__password_recovery__');

    // Login with the newly recovered password must succeed
    const loginAfterRecoveryRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: createdAdmin.username,
        password: recoveredAdminPwd,
      }),
    });

    assert(
      wrongCurrentPwdRes.status === 400 &&
        validChangePwdRes.status === 200 &&
        meAfterChangeRes.status === 200 &&
        invalidRecRes.status === 400 &&
        validRecRes.status === 200 &&
        replayRecRes.status === 400 &&
        loginAfterRecoveryRes.status === 200,
      '12. Authenticated Change Password & single-use Server Recovery Token Forgot Password flows work securely'
    );
  } finally {
    await srv.close();

    for (const sid of tempStudentIds) {
      dbInstance.deleteStudent(sid);
    }
    if (tempStudentIds.length > 0) {
      serverFaceEngine.invalidateGalleryCache();
    }

    // Clean up temporary test users & restore exact original campus settings
    if (tempFacultyId !== null) {
      (dbInstance as any).db.prepare('DELETE FROM users WHERE user_id = ?').run(tempFacultyId);
    }
    if (tempAdminId !== null) {
      (dbInstance as any).db.prepare('DELETE FROM users WHERE user_id = ?').run(tempAdminId);
    }

    dbInstance.updateSettings(originalSettings);

    // Ensure bootstrap token file is ready if 0 admins exist after cleanup
    if (dbInstance.getAdminCount() === 0) {
      const tokenPath = path.resolve(process.cwd(), '.admin_setup_token');
      if (!fs.existsSync(tokenPath) && !process.env.ADMIN_SETUP_TOKEN) {
        const cryptoMod = await import('node:crypto');
        fs.writeFileSync(tokenPath, `${cryptoMod.randomBytes(20).toString('hex')}\n`, {
          mode: 0o600,
        });
      }
    }
  }

  // Final check: verify student records, embeddings, attendance logs, and settings are 100% preserved
  const finalStudentCount = dbInstance.getStudents().length;
  const finalEmbeddingCount = dbInstance.getAllEmbeddingsWithStudents().length;
  const finalAttendanceCount = dbInstance.getAttendanceRecords().length;
  const finalSettings = dbInstance.getSettings();

  assert(
    finalStudentCount === initialStudentCount &&
      finalEmbeddingCount === initialEmbeddingCount &&
      finalAttendanceCount === initialAttendanceCount &&
      finalSettings.allowed_radius === originalSettings.allowed_radius &&
      finalSettings.recognition_threshold === originalSettings.recognition_threshold,
    '13. Existing student records, FaceNet embeddings, attendance records, and geofence settings remain completely unchanged'
  );

  console.log('\n====================================================');
  console.log(`TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('====================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runSystemTests().catch(e => {
  console.error('Test execution failed:', e);
  process.exit(1);
});
