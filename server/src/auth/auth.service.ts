import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import type { NextFunction, Request, Response } from 'express';
import { envConfig } from '../config/env';
import type { SessionRevocationStore } from './session-revocation.store';

export interface MonitorUserPayload {
  username: string;
  role: 'superadmin';
}

declare global {
  namespace Express {
    interface Request {
      /** Lo completa `requireMonitorAuth`. */
      user?: MonitorUserPayload;
    }
  }
}

function timingSafeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export interface CredentialCheckResult {
  valid: boolean;
  reason?: 'NOT_CONFIGURED' | 'INVALID_USER' | 'INVALID_PASSWORD';
}

const BCRYPT_HASH_RE = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
let warnedMalformedHash = false;

/**
 * Coolify/docker compose interpolan `$` dentro de los valores: un hash bcrypt (`$2b$10$...`) llega
 * mutilado y ninguna contraseña coincide. Un hash con formato inválido se ignora (con aviso) en vez
 * de bloquear el acceso.
 */
function usablePasswordHash(): string {
  const hash = envConfig.adminPasswordHash;
  if (!hash) return '';
  if (BCRYPT_HASH_RE.test(hash)) return hash;
  if (!warnedMalformedHash) {
    warnedMalformedHash = true;
    console.warn(
      `[VPS Monitor] MONITOR_ADMIN_PASSWORD_HASH no es un hash bcrypt válido (len=${hash.length}, se esperaban 60). ` +
        'Se ignora. Si tiene "$", escribilos como "$$" en Coolify, o dejá la variable vacía y usá MONITOR_ADMIN_PASSWORD.',
    );
  }
  return '';
}

export async function verifySuperAdminCredentials(
  username: string,
  password: string,
): Promise<CredentialCheckResult> {
  const passwordHash = usablePasswordHash();
  if (!passwordHash && !envConfig.adminPassword) {
    return { valid: false, reason: 'NOT_CONFIGURED' };
  }

  if (!username || !password) {
    return { valid: false, reason: 'INVALID_PASSWORD' };
  }

  if (
    !timingSafeEquals(
      username.trim().toLowerCase(),
      envConfig.adminUser.toLowerCase(),
    )
  ) {
    return { valid: false, reason: 'INVALID_USER' };
  }

  // Ambas fuentes son credenciales que el operador configuró: alcanza con que coincida una
  if (passwordHash && (await bcrypt.compare(password, passwordHash))) {
    return { valid: true };
  }

  const ok =
    !!envConfig.adminPassword &&
    (timingSafeEquals(password, envConfig.adminPassword) ||
      timingSafeEquals(password.trim(), envConfig.adminPassword));
  return ok ? { valid: true } : { valid: false, reason: 'INVALID_PASSWORD' };
}

export function signMonitorToken(username: string): string {
  const payload: MonitorUserPayload = {
    username,
    role: 'superadmin',
  };
  return jwt.sign(payload, envConfig.jwtSecret, {
    expiresIn: envConfig.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

let sessionRevocation: SessionRevocationStore | null = null;

export function configureSessionRevocation(store: SessionRevocationStore) {
  sessionRevocation = store;
}

export function verifyMonitorToken(token: string): MonitorUserPayload {
  const payload = jwt.verify(token, envConfig.jwtSecret) as MonitorUserPayload & {
    iat?: number;
  };
  if (sessionRevocation?.isTokenRevoked(payload.iat)) {
    throw new Error('Sesión revocada');
  }
  return payload;
}

export function requireMonitorAuth(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'No autorizado' });
    return;
  }

  const token = authHeader.slice(7).trim();
  try {
    const decoded = verifyMonitorToken(token);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ message: 'Token inválido o expirado' });
  }
}

/**
 * Tope global (todas las IPs juntas). Detrás de Cloudflare/Traefik el limitador por IP puede ver
 * IPs de proxy o rotativas; este evita la fuerza bruta distribuida contra el único usuario admin.
 */
export const loginGlobalRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 40,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: () => 'global-login',
  message: {
    message:
      'Demasiados intentos de inicio de sesión en el sistema. Esperá 15 minutos e intentá nuevamente.',
  },
});

export const loginRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message:
      'Demasiados intentos de inicio de sesión. Esperá un minuto e intentá nuevamente.',
  },
});
