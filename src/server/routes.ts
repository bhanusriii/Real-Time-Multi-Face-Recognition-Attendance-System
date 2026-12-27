import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { dbInstance, isSafeImageDataUrl } from './database.ts';
import type { UserRole } from './database.ts';
import { verifyCampusLocation } from './location.ts';
import { serverFaceEngine } from './serverFaceEngine.ts';
import {
  requireAuth,
  requireRole,
  setSessionCookie,
  clearSessionCookie,
  getClientIp,
} from './authMiddleware.ts';

export const apiRouter = Router();

const GENERIC_AUTH_FAILURE_MESSAGE =
  'Invalid credentials. Please verify your email/username and password.';

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

// ============================================================================
// 1. PUBLIC AUTHENTICATION & SAFE BOOTSTRAP ROUTES
// ============================================================================

apiRouter.get('/auth/setup-status', (_req: Request, res: Response) => {
  try {
    const hasAdmin = dbInstance.getAdminCount() > 0;
    return res.json({ hasAdmin });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to check setup status' });
  }
});

apiRouter.post('/auth/bootstrap-admin', (req: Request, res: Response) => {
  try {
    const ip = getClientIp(req);
    const lockout = dbInstance.checkLoginLockout('__bootstrap_admin__', ip);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: 'Too many failed setup attempts. Please try again later.',
        retry_after_seconds: lockout.retryAfterSeconds,
      });
    }

    if (dbInstance.getAdminCount() > 0) {
      return res.status(409).json({
        error: 'Initial Administrator account already exists. Public setup is permanently disabled.',
      });
    }

    const { setup_token, name, username, email, password } = req.body || {};
    if (!setup_token || !name || !username || !email || !password) {
      return res.status(400).json({
        error: 'Server setup token, full name, username, email, and strong password are required.',
      });
    }

    if (!dbInstance.verifyBootstrapSetupToken(String(setup_token))) {
      dbInstance.recordFailedLoginAttempt('__bootstrap_admin__', ip);
      return res.status(400).json({
        error:
          'Invalid Server Setup Token. Enter the exact 40-character one-time token from .admin_setup_token or ADMIN_SETUP_TOKEN.',
      });
    }

    const createdAdmin = dbInstance.bootstrapInitialAdmin({
      setup_token: String(setup_token),
      name: String(name),
      username: String(username),
      email: String(email),
      password: String(password),
    });

    const session = dbInstance.createAuthSession(
      createdAdmin.user_id,
      ip,
      String(req.headers['user-agent'] || '')
    );
    setSessionCookie(req, res, session.rawToken, session.expiresAt);

    return res.status(201).json({
      success: true,
      user: createdAdmin,
      token: session.rawToken,
      csrf_token: session.csrfToken,
      expires_at: session.expiresAt,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err.message || 'Initial admin setup failed' });
  }
});

apiRouter.post('/auth/login', (req: Request, res: Response) => {
  try {
    const rawIdentifier =
      req.body?.identifier ?? req.body?.email ?? req.body?.username ?? '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const identifier = String(rawIdentifier).trim();

    if (!identifier || !password) {
      return res.status(400).json({
        error: 'Email/username and password are required.',
      });
    }

    const ip = getClientIp(req);
    const authResult = dbInstance.authenticateUser(identifier, password, ip);

    if (authResult.status === 'LOCKED_OUT') {
      res.setHeader('Retry-After', String(authResult.retryAfterSeconds));
      return res.status(429).json({
        error: `Too many failed login attempts. Please wait ${Math.ceil(
          authResult.retryAfterSeconds / 60
        )} minute(s) before trying again.`,
        retry_after_seconds: authResult.retryAfterSeconds,
      });
    }

    if (authResult.status !== 'OK') {
      // Generic login failure message: never reveals whether email/username exists or is inactive
      return res.status(401).json({
        error: GENERIC_AUTH_FAILURE_MESSAGE,
      });
    }

    const session = dbInstance.createAuthSession(
      authResult.user.user_id,
      ip,
      String(req.headers['user-agent'] || '')
    );
    setSessionCookie(req, res, session.rawToken, session.expiresAt);

    return res.json({
      success: true,
      user: authResult.user,
      token: session.rawToken,
      csrf_token: session.csrfToken,
      expires_at: session.expiresAt,
    });
  } catch (err: any) {
    return res.status(500).json({ error: 'Authentication service encountered an unexpected error.' });
  }
});

// ============================================================================
// 2. PASSWORD RECOVERY & SELF-SERVICE PASSWORD CHANGE ROUTES
// ============================================================================

apiRouter.post('/auth/forgot-password', (req: Request, res: Response) => {
  try {
    const ip = getClientIp(req);
    const lockout = dbInstance.checkLoginLockout('__password_recovery__', ip);
    if (lockout.locked) {
      res.setHeader('Retry-After', String(lockout.retryAfterSeconds));
      return res.status(429).json({
        error: `Too many failed recovery attempts. Please wait ${Math.ceil(
          lockout.retryAfterSeconds / 60
        )} minute(s) before trying again.`,
        retry_after_seconds: lockout.retryAfterSeconds,
      });
    }

    const identifier = String(
      req.body?.identifier ?? req.body?.email ?? req.body?.username ?? ''
    ).trim();
    const recoveryToken = String(req.body?.recovery_token ?? '').trim();
    const newPassword = typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    if (!identifier || !recoveryToken || !newPassword) {
      return res.status(400).json({
        error: 'Email/username, server recovery token, and new strong password are required.',
      });
    }

    if (!dbInstance.verifyPasswordRecoveryToken(recoveryToken)) {
      dbInstance.recordFailedLoginAttempt('__password_recovery__', ip);
      return res.status(400).json({
        error:
          'Invalid Server Recovery Token. Enter your configured PASSWORD_RECOVERY_TOKEN or the one-time token from .password_recovery_token.',
      });
    }

    const updatedUser = dbInstance.resetPasswordWithRecoveryToken({
      identifier,
      recovery_token: recoveryToken,
      new_password: newPassword,
    });

    return res.json({
      success: true,
      username: updatedUser.username,
      message: `Password reset successfully for ${updatedUser.username}. Please sign in with your new password.`,
    });
  } catch (err: any) {
    return res.status(400).json({
      error: err.message || 'Password recovery failed.',
    });
  }
});

// ============================================================================
// 3. SESSION CHECK, CHANGE PASSWORD & LOGOUT ROUTES (Authenticated)
// ============================================================================

apiRouter.get('/auth/me', requireAuth, (req: Request, res: Response) => {
  return res.json({
    authenticated: true,
    user: req.authUser,
    csrf_token: req.csrfToken,
  });
});

apiRouter.post('/auth/change-password', requireAuth, (req: Request, res: Response) => {
  try {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Authentication required. Please sign in.' });
    }
    const currentPassword =
      typeof req.body?.current_password === 'string' ? req.body.current_password : '';
    const newPassword =
      typeof req.body?.new_password === 'string' ? req.body.new_password : '';

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        error: 'Current password and new strong password are required.',
      });
    }

    dbInstance.changeOwnPassword(
      req.authUser.user_id,
      currentPassword,
      newPassword,
      req.authToken
    );

    return res.json({
      success: true,
      message: 'Password updated successfully. Any other active sessions have been signed out.',
    });
  } catch (err: any) {
    return res.status(400).json({
      error: err.message || 'Failed to update password.',
    });
  }
});

apiRouter.post('/auth/logout', requireAuth, (req: Request, res: Response) => {
  try {
    if (req.authToken) {
      dbInstance.revokeAuthSession(req.authToken);
    }
    clearSessionCookie(req, res);
    return res.json({
      success: true,
      message: 'Session terminated successfully.',
    });
  } catch (err: any) {
    clearSessionCookie(req, res);
    return res.status(500).json({ error: 'Failed to terminate session cleanly.' });
  }
});

// ============================================================================
// 3. ADMIN-ONLY USER & FACULTY MANAGEMENT ROUTES (HTTP 403 for Faculty)
// ============================================================================

apiRouter.get('/users', requireAuth, requireRole('admin'), (_req: Request, res: Response) => {
  try {
    const users = dbInstance.listUsers();
    return res.json(users);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch user accounts' });
  }
});

apiRouter.post('/users', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
  try {
    const { name, username, email, password, role, department, is_active } = req.body || {};
    const targetRole: UserRole = role === 'admin' ? 'admin' : 'faculty';
    const created = dbInstance.createUser({
      name: String(name || ''),
      username: String(username || ''),
      email: String(email || ''),
      password: String(password || ''),
      role: targetRole,
      department: department ? String(department) : undefined,
      is_active: is_active !== undefined ? Boolean(is_active) : true,
    });
    return res.status(201).json({
      success: true,
      user: created,
      message: `${targetRole === 'admin' ? 'Administrator' : 'Faculty'} account created for ${created.name}.`,
    });
  } catch (err: any) {
    const isConflict = err.message && /already taken|already registered/i.test(err.message);
    return res.status(isConflict ? 409 : 400).json({ error: err.message || 'Failed to create user' });
  }
});

apiRouter.put('/users/:id', requireAuth, requireRole('admin'), (req: Request, res: Response) => {
  try {
    const targetId = parseInt(req.params.id, 10);
    if (isNaN(targetId)) return res.status(400).json({ error: 'Invalid user ID' });

    const { name, email, role, department, is_active } = req.body || {};
    const updated = dbInstance.updateUser(
      targetId,
      {
        name: name !== undefined ? String(name) : undefined,
        email: email !== undefined ? String(email) : undefined,
        role: role !== undefined ? (role as UserRole) : undefined,
        department: department !== undefined ? String(department) : undefined,
        is_active: is_active !== undefined ? Boolean(is_active) : undefined,
      },
      req.authUser?.user_id
    );
    return res.json({ success: true, user: updated });
  } catch (err: any) {
    const status = /not found/i.test(err.message || '') ? 404 : 400;
    return res.status(status).json({ error: err.message || 'Failed to update user account' });
  }
});

apiRouter.patch(
  '/users/:id/status',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const targetId = parseInt(req.params.id, 10);
      if (isNaN(targetId)) return res.status(400).json({ error: 'Invalid user ID' });
      if (typeof req.body?.is_active !== 'boolean') {
        return res.status(400).json({ error: 'Boolean is_active field is required' });
      }

      const updated = dbInstance.updateUser(
        targetId,
        { is_active: req.body.is_active },
        req.authUser?.user_id
      );
      return res.json({
        success: true,
        user: updated,
        message: `Account ${updated.username} is now ${updated.is_active ? 'active' : 'deactivated'}.`,
      });
    } catch (err: any) {
      const status = /not found/i.test(err.message || '') ? 404 : 400;
      return res.status(status).json({ error: err.message || 'Failed to change account status' });
    }
  }
);

apiRouter.post(
  '/users/:id/reset-password',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const targetId = parseInt(req.params.id, 10);
      if (isNaN(targetId)) return res.status(400).json({ error: 'Invalid user ID' });
      const newPassword = String(req.body?.password || '');

      dbInstance.resetUserPassword(targetId, newPassword);
      return res.json({
        success: true,
        message: 'Password updated and active sessions invalidated.',
      });
    } catch (err: any) {
      const status = /not found/i.test(err.message || '') ? 404 : 400;
      return res.status(status).json({ error: err.message || 'Failed to reset password' });
    }
  }
);

// ============================================================================
// 4. PROTECTED DASHBOARD & ML ARTIFACT ROUTES
// ============================================================================

apiRouter.get('/dashboard', requireAuth, (req: Request, res: Response) => {
  try {
    const data = dbInstance.getDashboardData();
    if (req.authUser?.role === 'admin') {
      const allUsers = dbInstance.listUsers();
      return res.json({
        ...data,
        userSummary: {
          totalUsers: allUsers.length,
          activeFaculty: allUsers.filter(u => u.role === 'faculty' && u.is_active).length,
          activeAdmins: allUsers.filter(u => u.role === 'admin' && u.is_active).length,
        },
      });
    }
    return res.json(data);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch dashboard data' });
  }
});

apiRouter.get('/ml/report', requireAuth, (_req: Request, res: Response) => {
  try {
    const report = serverFaceEngine.getArtifactsReport();
    return res.json(report);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to load ML evaluation report' });
  }
});

apiRouter.get('/ml/plots/:plotName', requireAuth, (req: Request, res: Response) => {
  try {
    const allowedPlots: Record<string, string> = {
      'impostor_similarity_distribution.svg':
        'ml_pipeline/reports/impostor_similarity_distribution.svg',
      'far_vs_threshold_curve.svg': 'ml_pipeline/reports/far_vs_threshold_curve.svg',
    };
    const relPath = allowedPlots[req.params.plotName];
    if (!relPath) {
      return res.status(404).json({ error: 'Requested plot not found' });
    }
    const absPath = path.resolve(process.cwd(), relPath);
    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'Plot file has not been generated yet' });
    }
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'private, no-cache');
    return res.send(fs.readFileSync(absPath, 'utf-8'));
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to serve evaluation plot' });
  }
});

apiRouter.post(
  '/ml/reload-gallery',
  requireAuth,
  requireRole('admin'),
  (_req: Request, res: Response) => {
    try {
      serverFaceEngine.loadSavedArtifacts();
      serverFaceEngine.invalidateGalleryCache();
      const gallery = serverFaceEngine.getGallery();
      return res.json({
        success: true,
        galleryCount: gallery.length,
        activeThreshold: serverFaceEngine.getCalibratedThreshold(),
        message: `Reloaded singleton FaceNet gallery (${gallery.length} L2-normalized embeddings).`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to reload gallery cache' });
    }
  }
);

// ============================================================================
// 5. STUDENT DIRECTORY (Read: Admin + Faculty | Write/Delete: Admin Only)
// ============================================================================

apiRouter.get('/students', requireAuth, (_req: Request, res: Response) => {
  try {
    const students = dbInstance.getStudents();
    return res.json(students);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch students' });
  }
});

apiRouter.get('/students/export', requireAuth, (req: Request, res: Response) => {
  try {
    const includeEmbeddings = String(req.query?.include_embeddings || '').toLowerCase() === 'true';
    const students = dbInstance.getStudentsForExport(includeEmbeddings);

    const headers = [
      'Student ID',
      'Roll Number',
      'Student Name',
      'Department',
      'Section',
      'Biometric Samples',
      'Registered On',
      'Image Filename',
      'Image Status',
      'Image Data URL',
    ];
    if (includeEmbeddings) {
      headers.push('Embedding 128D');
    }

    const csvLines = [headers.map(escapeCsvCell).join(',')];

    for (const s of students) {
      const hasPhoto = isSafeImageDataUrl(s.photo_url);
      const imageExt = hasPhoto && s.photo_url?.startsWith('data:image/png') ? 'png' : 'jpg';
      const imageFilename = hasPhoto ? `${s.roll_number}.${imageExt}` : '';
      const rowValues: unknown[] = [
        s.student_id,
        s.roll_number,
        s.name,
        s.department,
        s.section || 'A',
        s.sample_count || 0,
        s.created_at || '',
        imageFilename,
        hasPhoto ? 'ATTACHED' : 'NOT_STORED',
        hasPhoto ? s.photo_url : '',
      ];
      if (includeEmbeddings) {
        rowValues.push(s.embedding_json || '');
      }
      csvLines.push(rowValues.map(escapeCsvCell).join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="lbrce_students_with_images_${Date.now()}.csv"`
    );
    return res.send(csvLines.join('\n'));
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to export students CSV' });
  }
});

apiRouter.post(
  '/students/photos/bulk',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const photos = req.body?.photos;
      if (!Array.isArray(photos) || photos.length === 0) {
        return res.status(400).json({ error: 'Provide at least one student photo to match.' });
      }
      if (photos.length > 60) {
        return res.status(400).json({ error: 'Maximum 60 student photos allowed per batch upload.' });
      }

      const normalized = photos.map((p: any) => ({
        filename: String(p?.filename || ''),
        roll_number: p?.roll_number ? String(p.roll_number) : undefined,
        data_url: String(p?.data_url || ''),
      }));

      const result = dbInstance.bulkUpdateStudentPhotos(normalized);
      return res.json({
        success: true,
        ...result,
        message: `Matched and saved ${result.matched} student photo(s).${
          result.unmatched.length > 0 ? ` ${result.unmatched.length} file(s) did not match a roll number.` : ''
        }`,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Failed to attach student photos' });
    }
  }
);

apiRouter.get('/students/:id', requireAuth, (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: 'Invalid student ID' });

    const student = dbInstance.getStudentById(id);
    if (!student) return res.status(404).json({ error: 'Student not found' });

    return res.json(student);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch student' });
  }
});

apiRouter.post(
  '/students',
  requireAuth,
  requireRole('admin'),
  async (req: Request, res: Response) => {
    try {
      const { name, roll_number, department, section, embeddings, images_base64, photo_url } =
        req.body;

      if (!name || !name.trim()) {
        return res.status(400).json({ error: 'Student full name is required' });
      }
      if (!roll_number || !roll_number.trim()) {
        return res.status(400).json({ error: 'Unique roll number is required' });
      }
      if (!department || !department.trim()) {
        return res.status(400).json({ error: 'Department is required' });
      }

      let finalEmbeddings: number[][] = [];
      let derivedPhotoUrl: string | undefined = undefined;

      if (typeof photo_url === 'string' && photo_url.trim()) {
        if (!isSafeImageDataUrl(photo_url.trim())) {
          return res.status(400).json({
            error: 'Invalid student photo format; expected JPEG, PNG, or WebP base64 data URL.',
          });
        }
        derivedPhotoUrl = photo_url.trim();
      }

      if (Array.isArray(images_base64) && images_base64.length > 0) {
        if (images_base64.length > 10) {
          return res
            .status(400)
            .json({ error: 'Maximum of 10 enrollment photographs allowed per request' });
        }
        for (const b64 of images_base64) {
          const extracted = await serverFaceEngine.extractEmbeddingsFromBase64Image(String(b64));
          if (extracted.faces.length === 0) {
            return res.status(400).json({
              error: 'One or more uploaded enrollment images contained zero detectable faces',
            });
          }
          if (extracted.faces.length > 1) {
            return res.status(400).json({
              error: `Enrollment photograph contained ${extracted.faces.length} faces; please provide single-person enrollment images`,
            });
          }
          finalEmbeddings.push(extracted.faces[0].l2Embedding);
        }
        if (!derivedPhotoUrl && isSafeImageDataUrl(String(images_base64[0]))) {
          derivedPhotoUrl = String(images_base64[0]).trim();
        }
      } else if (Array.isArray(embeddings) && embeddings.length > 0) {
        finalEmbeddings = embeddings;
      } else {
        return res.status(400).json({
          error: 'Provide at least one 128-D face embedding sample or raw base64 enrollment image',
        });
      }

      const result = dbInstance.registerStudent({
        name,
        roll_number,
        department,
        section,
        photo_url: derivedPhotoUrl,
        embeddings: finalEmbeddings,
      });

      serverFaceEngine.invalidateGalleryCache();
      return res.status(201).json(result);
    } catch (err: any) {
      const status = err.message && err.message.includes('already registered') ? 409 : 400;
      return res.status(status).json({ error: err.message || 'Registration failed' });
    }
  }
);

apiRouter.post(
  '/students/bulk',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const rawStudents = req.body?.students;
      if (!Array.isArray(rawStudents) || rawStudents.length === 0) {
        return res.status(400).json({ error: 'Provide at least one student record to register.' });
      }
      if (rawStudents.length > 50) {
        return res
          .status(400)
          .json({ error: 'Maximum 50 students allowed per batch registration request.' });
      }

      const sanitized = rawStudents.map((s: any) => ({
        name: String(s?.name || '').trim(),
        roll_number: String(s?.roll_number || '').trim().toUpperCase(),
        department: String(s?.department || '').trim(),
        section: String(s?.section || 'A').trim() || 'A',
        photo_url: typeof s?.photo_url === 'string' && s.photo_url.trim() ? s.photo_url.trim() : undefined,
        embeddings: Array.isArray(s?.embeddings)
          ? s.embeddings.slice(0, 5).map((vec: any) => (Array.isArray(vec) ? vec.map(Number) : []))
          : [],
      }));

      const result = dbInstance.registerStudentsBulk(sanitized);
      if (result.registered.length > 0) {
        serverFaceEngine.invalidateGalleryCache();
      }

      if (result.registered.length === 0) {
        const firstReason = result.skipped[0]?.reason || 'No valid students could be registered.';
        const allDuplicate =
          result.skipped.length > 0 &&
          result.skipped.every(item => item.reason.toLowerCase().includes('already registered'));
        return res.status(allDuplicate ? 409 : 400).json({
          success: false,
          registeredCount: 0,
          skippedCount: result.skipped.length,
          registered: result.registered,
          skipped: result.skipped,
          error: firstReason,
        });
      }

      return res.status(201).json({
        success: true,
        registeredCount: result.registered.length,
        skippedCount: result.skipped.length,
        registered: result.registered,
        skipped: result.skipped,
        message: `Registered ${result.registered.length} student(s) successfully.${
          result.skipped.length > 0 ? ` ${result.skipped.length} item(s) skipped.` : ''
        }`,
      });
    } catch (err: any) {
      return res.status(400).json({ error: err.message || 'Batch registration failed' });
    }
  }
);

apiRouter.put(
  '/students/:id',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: 'Invalid student ID' });

      const success = dbInstance.updateStudent(id, req.body);
      if (!success)
        return res.status(404).json({ error: 'Student not found or no changes made' });

      serverFaceEngine.invalidateGalleryCache();
      return res.json({ success: true, message: 'Student updated successfully' });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to update student' });
    }
  }
);

apiRouter.delete(
  '/students/:id',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) return res.status(400).json({ error: 'Invalid student ID' });

      const success = dbInstance.deleteStudent(id);
      if (!success) return res.status(404).json({ error: 'Student not found' });

      serverFaceEngine.invalidateGalleryCache();
      return res.json({
        success: true,
        message: 'Student and biometric embeddings purged successfully',
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to delete student' });
    }
  }
);

// ============================================================================
// 6. LOCATION & GEOFENCING ROUTES (Read/Verify: Admin + Faculty | Update: Admin Only)
// ============================================================================

apiRouter.get('/settings/location', requireAuth, (_req: Request, res: Response) => {
  try {
    const settings = dbInstance.getSettings();
    return res.json(settings);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch settings' });
  }
});

apiRouter.put(
  '/settings/location',
  requireAuth,
  requireRole('admin'),
  (req: Request, res: Response) => {
    try {
      const body = req.body || {};

      if (
        body.campus_latitude !== undefined &&
        body.campus_latitude !== null &&
        body.campus_latitude !== ''
      ) {
        const lat = Number(body.campus_latitude);
        if (isNaN(lat) || lat < -90 || lat > 90) {
          return res
            .status(400)
            .json({ error: 'Campus latitude must be between -90 and 90 degrees' });
        }
      }
      if (
        body.campus_longitude !== undefined &&
        body.campus_longitude !== null &&
        body.campus_longitude !== ''
      ) {
        const lon = Number(body.campus_longitude);
        if (isNaN(lon) || lon < -180 || lon > 180) {
          return res
            .status(400)
            .json({ error: 'Campus longitude must be between -180 and 180 degrees' });
        }
      }
      if (body.allowed_radius !== undefined) {
        const rad = Number(body.allowed_radius);
        if (isNaN(rad) || rad < 10 || rad > 5000) {
          return res
            .status(400)
            .json({ error: 'Allowed campus radius must be between 10m and 5000m' });
        }
      }
      if (body.recognition_threshold !== undefined) {
        const thr = Number(body.recognition_threshold);
        if (isNaN(thr) || thr < 0.5 || thr > 0.999) {
          return res
            .status(400)
            .json({ error: 'Recognition cosine threshold must be between 0.50 and 0.999' });
        }
      }
      if (body.minimum_location_accuracy !== undefined) {
        const minAcc = Number(body.minimum_location_accuracy);
        if (isNaN(minAcc) || minAcc < 10 || minAcc > 5000) {
          return res
            .status(400)
            .json({ error: 'Minimum GPS accuracy must be between 10m and 5000m' });
        }
      }

      const updated = dbInstance.updateSettings({
        campus_name: body.campus_name,
        campus_latitude:
          body.campus_latitude === '' || body.campus_latitude === null
            ? null
            : body.campus_latitude !== undefined
            ? Number(body.campus_latitude)
            : undefined,
        campus_longitude:
          body.campus_longitude === '' || body.campus_longitude === null
            ? null
            : body.campus_longitude !== undefined
            ? Number(body.campus_longitude)
            : undefined,
        coordinates_confirmed: body.coordinates_confirmed,
        allowed_radius:
          body.allowed_radius !== undefined ? Number(body.allowed_radius) : undefined,
        minimum_location_accuracy:
          body.minimum_location_accuracy !== undefined
            ? Number(body.minimum_location_accuracy)
            : undefined,
        location_restriction_enabled: body.location_restriction_enabled,
        recognition_threshold:
          body.recognition_threshold !== undefined
            ? Number(body.recognition_threshold)
            : undefined,
      });

      return res.json({ success: true, settings: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || 'Failed to update location settings' });
    }
  }
);

apiRouter.post('/location/verify', requireAuth, (req: Request, res: Response) => {
  try {
    const { latitude, longitude, accuracy } = req.body || {};
    const settings = dbInstance.getSettings();

    const verification = verifyCampusLocation(
      latitude !== undefined && latitude !== null ? Number(latitude) : undefined,
      longitude !== undefined && longitude !== null ? Number(longitude) : undefined,
      accuracy !== undefined && accuracy !== null ? Number(accuracy) : undefined,
      settings
    );

    return res.json(verification);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Location verification error' });
  }
});

// ============================================================================
// 7. ATTENDANCE SESSIONS, MULTI-FACE RECOGNITION & EXPORT (Admin + Faculty)
// ============================================================================

apiRouter.get('/attendance/sessions', requireAuth, (_req: Request, res: Response) => {
  try {
    const sessions = dbInstance.getSessions();
    return res.json(sessions);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch sessions' });
  }
});

apiRouter.post('/attendance/sessions', requireAuth, (req: Request, res: Response) => {
  try {
    const { session_name, session_date } = req.body;
    if (!session_name || !session_date) {
      return res.status(400).json({ error: 'session_name and session_date are required' });
    }
    const creator = req.authUser?.name || req.authUser?.username || 'Faculty';
    const sessionId = dbInstance.createSession(session_name, session_date, creator);
    return res
      .status(201)
      .json({ session_id: sessionId, session_name, session_date, created_by: creator });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to create session' });
  }
});

async function handleAttendanceProcessing(
  req: Request,
  res: Response,
  defaultMethod: string
) {
  const {
    faces,
    image_base64,
    location,
    session_id,
    method = defaultMethod,
    threshold_override,
  } = req.body || {};

  const settings = dbInstance.getSettings();

  // 1. MANDATORY SERVER-SIDE HAVERSINE GEOFENCE CHECK
  // Logging in as Faculty or Admin NEVER bypasses campus location verification.
  const locationCheck = verifyCampusLocation(
    location?.latitude !== undefined && location?.latitude !== null
      ? Number(location.latitude)
      : undefined,
    location?.longitude !== undefined && location?.longitude !== null
      ? Number(location.longitude)
      : undefined,
    location?.accuracy !== undefined && location?.accuracy !== null
      ? Number(location.accuracy)
      : undefined,
    settings
  );

  // 2. Obtain face embeddings
  let candidateFaces: {
    embedding: number[];
    box?: { x: number; y: number; width: number; height: number };
    score?: number;
  }[] = [];
  let extractionLatencyMs: number | undefined;

  if (typeof image_base64 === 'string' && image_base64.trim().length > 0) {
    const extracted = await serverFaceEngine.extractEmbeddingsFromBase64Image(image_base64);
    extractionLatencyMs = extracted.latencyMs;
    candidateFaces = extracted.faces.map(f => ({
      embedding: f.l2Embedding,
      box: f.box,
      score: f.score,
    }));
  } else if (Array.isArray(faces) && faces.length > 0) {
    candidateFaces = faces;
  } else {
    return res.status(400).json({
      error: 'No face embeddings or image_base64 provided for recognition',
    });
  }

  if (candidateFaces.length === 0) {
    return res.json({
      success: locationCheck.isVerified,
      attendance_blocked: !locationCheck.isVerified,
      message: locationCheck.isVerified ? undefined : locationCheck.reason,
      location: locationCheck,
      results: [],
      summary: {
        total_detected: 0,
        recognized: 0,
        newly_marked: 0,
        already_marked: 0,
        unknown: 0,
        location_blocked: 0,
      },
    });
  }

  // 3. Match against cached SQLite L2-normalized gallery using calibrated threshold
  // Only Administrators may pass an experimental threshold_override; Faculty always use system threshold
  const activeThreshold =
    req.authUser?.role === 'admin' &&
    threshold_override !== undefined &&
    !isNaN(Number(threshold_override))
      ? Math.max(0.5, Math.min(0.999, Number(threshold_override)))
      : settings.recognition_threshold || serverFaceEngine.getCalibratedThreshold();

  const predictions = serverFaceEngine.matchEmbeddingsAgainstGallery(
    candidateFaces,
    activeThreshold
  );

  // 4. If location verification failed, DO NOT record any attendance in SQLite!
  if (!locationCheck.isVerified) {
    const blockedResults = predictions.map(pred => {
      if (!pred.is_recognized || !pred.student_id) {
        return {
          student_id: undefined,
          name: 'Unknown',
          roll_number: undefined,
          department: undefined,
          section: undefined,
          similarity: pred.similarity,
          confidence: pred.confidence,
          euclidean_distance: pred.euclidean_distance,
          is_recognized: false,
          status: 'UNKNOWN' as const,
          attendance_id: null,
          already_marked: false,
          box: pred.box,
        };
      }
      return {
        student_id: pred.student_id,
        name: pred.name,
        roll_number: pred.roll_number || undefined,
        department: pred.department || undefined,
        section: pred.section || undefined,
        similarity: pred.similarity,
        confidence: pred.confidence,
        euclidean_distance: pred.euclidean_distance,
        is_recognized: true,
        status: 'LOCATION_BLOCKED' as const,
        attendance_id: null,
        already_marked: false,
        box: pred.box,
      };
    });

    return res.status(200).json({
      success: false,
      attendance_blocked: true,
      threshold_used: activeThreshold,
      extraction_latency_ms: extractionLatencyMs,
      error: 'Campus Location Verification Failed',
      message: locationCheck.reason,
      location: locationCheck,
      results: blockedResults,
      summary: {
        total_detected: candidateFaces.length,
        recognized: blockedResults.filter(r => r.is_recognized).length,
        newly_marked: 0,
        already_marked: 0,
        unknown: blockedResults.filter(r => r.status === 'UNKNOWN').length,
        location_blocked: blockedResults.filter(r => r.status === 'LOCATION_BLOCKED').length,
      },
    });
  }

  // 5. Location IS verified -> Resolve session and write attendance to SQLite
  const activeSession = session_id
    ? { session_id: Number(session_id) }
    : dbInstance.getActiveOrLatestSession();

  const today = new Date().toISOString().split('T')[0];
  const timeNow = new Date().toTimeString().split(' ')[0];

  const seenStudentsInBatch = new Set<number>();

  const results = predictions.map(pred => {
    if (!pred.is_recognized || !pred.student_id) {
      return {
        student_id: undefined,
        name: 'Unknown',
        roll_number: undefined,
        department: undefined,
        section: undefined,
        similarity: pred.similarity,
        confidence: pred.confidence,
        euclidean_distance: pred.euclidean_distance,
        is_recognized: false,
        status: 'UNKNOWN' as const,
        attendance_id: null,
        already_marked: false,
        box: pred.box,
      };
    }

    if (seenStudentsInBatch.has(pred.student_id)) {
      return {
        student_id: pred.student_id,
        name: pred.name,
        roll_number: pred.roll_number || undefined,
        department: pred.department || undefined,
        section: pred.section || undefined,
        similarity: pred.similarity,
        confidence: pred.confidence,
        euclidean_distance: pred.euclidean_distance,
        is_recognized: true,
        status: 'ALREADY_MARKED' as const,
        attendance_id: null,
        already_marked: true,
        box: pred.box,
      };
    }

    seenStudentsInBatch.add(pred.student_id);

    const markResult = dbInstance.markAttendance({
      student_id: pred.student_id,
      session_id: activeSession.session_id,
      attendance_date: today,
      attendance_time: timeNow,
      status: 'PRESENT',
      recognition_confidence: pred.similarity,
      location_verified: true,
      distance_from_campus: locationCheck.distanceMeters,
      method,
    });

    return {
      student_id: pred.student_id,
      name: pred.name,
      roll_number: pred.roll_number || undefined,
      department: pred.department || undefined,
      section: pred.section || undefined,
      similarity: pred.similarity,
      confidence: pred.confidence,
      euclidean_distance: pred.euclidean_distance,
      is_recognized: true,
      status: (markResult.already_marked ? 'ALREADY_MARKED' : 'MARKED_PRESENT') as
        | 'ALREADY_MARKED'
        | 'MARKED_PRESENT',
      attendance_id: markResult.attendance_id,
      already_marked: markResult.already_marked,
      box: pred.box,
    };
  });

  return res.json({
    success: true,
    attendance_blocked: false,
    threshold_used: activeThreshold,
    extraction_latency_ms: extractionLatencyMs,
    location: locationCheck,
    results,
    summary: {
      total_detected: candidateFaces.length,
      recognized: results.filter(r => r.is_recognized).length,
      newly_marked: results.filter(r => r.status === 'MARKED_PRESENT').length,
      already_marked: results.filter(r => r.status === 'ALREADY_MARKED').length,
      unknown: results.filter(r => r.status === 'UNKNOWN').length,
      location_blocked: 0,
    },
  });
}

apiRouter.post('/attendance/recognize', requireAuth, async (req: Request, res: Response) => {
  try {
    return await handleAttendanceProcessing(req, res, 'LIVE_CAMERA');
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Recognition processing error' });
  }
});

apiRouter.post('/attendance/upload', requireAuth, async (req: Request, res: Response) => {
  try {
    const mediaType = req.body?.media_type === 'VIDEO' ? 'UPLOADED_VIDEO' : 'UPLOADED_PHOTO';
    req.body.method = mediaType;
    return await handleAttendanceProcessing(req, res, mediaType);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Upload processing error' });
  }
});

apiRouter.get('/attendance', requireAuth, (req: Request, res: Response) => {
  try {
    const { search, date, from_date, to_date, department, status, session_id } = req.query;

    const records = dbInstance.getAttendanceRecords({
      search: search ? String(search) : undefined,
      date: date ? String(date) : undefined,
      from_date: from_date ? String(from_date) : undefined,
      to_date: to_date ? String(to_date) : undefined,
      department: department ? String(department) : undefined,
      status: status ? String(status) : undefined,
      session_id: session_id ? parseInt(String(session_id), 10) : undefined,
    });

    return res.json(records);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Failed to fetch attendance records' });
  }
});

apiRouter.get('/attendance/export', requireAuth, (req: Request, res: Response) => {
  try {
    const { format = 'csv', ...filters } = req.query;

    const records = dbInstance.getAttendanceRecords({
      search: filters.search ? String(filters.search) : undefined,
      date: filters.date ? String(filters.date) : undefined,
      from_date: filters.from_date ? String(filters.from_date) : undefined,
      to_date: filters.to_date ? String(filters.to_date) : undefined,
      department: filters.department ? String(filters.department) : undefined,
      status: filters.status ? String(filters.status) : undefined,
    });

    if (format === 'csv') {
      const headers = [
        'Attendance ID',
        'Roll Number',
        'Student Name',
        'Department',
        'Section',
        'Date',
        'Time',
        'Session',
        'Status',
        'Cosine Similarity %',
        'Location Verified',
        'Distance (m)',
        'Capture Method',
      ];

      const csvRows = [headers.join(',')];

      records.forEach(r => {
        csvRows.push(
          [
            r.attendance_id,
            `"${r.roll_number}"`,
            `"${r.name}"`,
            `"${r.department}"`,
            `"${r.section}"`,
            r.attendance_date,
            r.attendance_time,
            `"${r.session_name}"`,
            r.status,
            r.recognition_confidence ? (r.recognition_confidence * 100).toFixed(2) : 'N/A',
            r.location_verified ? 'YES' : 'NO',
            r.distance_from_campus ?? 'N/A',
            r.method,
          ].join(',')
        );
      });

      const csvContent = csvRows.join('\n');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="attendance_report_${Date.now()}.csv"`
      );
      return res.send(csvContent);
    }

    return res.json(records);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Export failed' });
  }
});
