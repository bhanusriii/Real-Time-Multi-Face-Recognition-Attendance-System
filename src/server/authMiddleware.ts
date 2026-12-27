import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { dbInstance } from './database.ts';
import type { PublicUser, UserRole } from './database.ts';

export const SESSION_COOKIE_NAME = 'lbrce_sid';

declare global {
  namespace Express {
    interface Request {
      authUser?: PublicUser;
      authToken?: string;
      csrfToken?: string;
    }
  }
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim().length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return process.env.NODE_ENV === 'production';
}

export function setSessionCookie(req: Request, res: Response, rawToken: string, expiresAtIso: string) {
  const maxAgeSec = Math.max(
    60,
    Math.floor((new Date(expiresAtIso).getTime() - Date.now()) / 1000)
  );
  const secure = isSecureRequest(req);
  const sameSite = secure ? 'None' : 'Lax';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    `SameSite=${sameSite}`,
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response) {
  const secure = isSecureRequest(req);
  const sameSite = secure ? 'None' : 'Lax';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    `SameSite=${sameSite}`,
  ];
  if (secure) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractRequestToken(req: Request): {
  token: string | null;
  viaCookie: boolean;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, viaCookie: false };
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }

  return { token: null, viaCookie: false };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractRequestToken(req);

  if (!token) {
    return res.status(401).json({
      error: 'Authentication required. Please sign in with an authorized Faculty or Admin account.',
    });
  }

  const session = dbInstance.validateAuthSession(token);
  if (!session) {
    clearSessionCookie(req, res);
    return res.status(401).json({
      error: 'Session expired or invalid. Please sign in again.',
    });
  }

  // Enforce CSRF token validation for state-changing requests authenticated solely via cookie
  const mutatingMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
  if (viaCookie && mutatingMethods.has(req.method.toUpperCase())) {
    const providedCsrf = String(req.headers['x-csrf-token'] || '');
    const expectedBuf = Buffer.from(session.csrf_token, 'utf-8');
    const providedBuf = Buffer.from(providedCsrf, 'utf-8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return res.status(403).json({
        error: 'CSRF verification failed for cookie-authenticated request.',
      });
    }
  }

  req.authUser = session.user;
  req.authToken = token;
  req.csrfToken = session.csrf_token;
  return next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({
        error: 'Authentication required.',
      });
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      return res.status(403).json({
        error: 'Forbidden: Administrator privileges are required to perform this action.',
      });
    }
    return next();
  };
}
