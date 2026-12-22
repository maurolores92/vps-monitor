import path from 'node:path';
import { readJsonFile, writeJsonFile } from '../alert-state-store';
import type { SecurityLog } from '../../remote/security-records';

export interface DetectedAlert {
  key: string;
  severity: 'critical' | 'warning';
  title: string;
  message: string;
  ip?: string;
}

/** Algunos backends no informan la fecha: en ese caso se usa la hora de lectura. */
type AuthLog = Omit<SecurityLog, 'createdAt'> & { createdAt?: string };

interface DetectorOptions {
  allowedCountries: string[];
  permissionDenyThreshold: number;
}

const FAILED_EVENTS = new Set(['LOGIN_FAILED', 'USER_NOT_FOUND', 'INACTIVE_USER', 'ACCOUNT_LOCKED']);
/** Algunos backends registran como SESSION_FORCED_TAKEOVER el login que desplaza otra sesión activa. */
const SUCCESS_EVENTS = new Set(['LOGIN_SUCCESS', 'SESSION_FORCED_TAKEOVER']);
/** Modo registro: PERMISSION_WOULD_DENY. Bloqueo real: PERMISSION_DENIED. */
const PERMISSION_EVENTS = new Set(['PERMISSION_WOULD_DENY', 'PERMISSION_DENIED']);
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const FAILURES_BEFORE_SUCCESS = 3;
const PERMISSION_WINDOW_MS = 10 * 60 * 1000;
const MAX_KNOWN_IPS_PER_USER = 30;

const parseDetails = (raw: unknown): Record<string, unknown> => {
  if (!raw) return {};
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const eventTimeMs = (log: AuthLog, fallback: number) => {
  const t = new Date(log?.createdAt || '').getTime();
  return Number.isFinite(t) ? t : fallback;
};

const pruneWindow = (times: number[], cutoff: number) => times.filter((t) => t >= cutoff);

export const isPrivilegedLogin = (log: AuthLog): boolean => {
  const role = String(parseDetails(log?.details)?.role || '').toLowerCase();
  if (role) return role.includes('admin');
  return /admin/i.test(String(log?.usernameAttempted || ''));
};

const describeLocation = (log: AuthLog) =>
  [log?.city, log?.countryName].filter(Boolean).join(', ') || log?.countryCode || 'Desconocida';

/**
 * Analiza los eventos de autenticación de un backend remoto.
 * Mantiene estado por target: IPs conocidas por admin (persistido), fallos
 * recientes por IP y ráfagas de permisos denegados por usuario.
 */
export class RemoteAuthDetector {
  private readonly knownIpsFile: string;
  private knownAdminIps: Record<string, string[]>;
  private failuresByIp = new Map<string, number[]>();
  private permissionDenies = new Map<string, number[]>();
  private lastProcessedId = new Map<string, number>();

  constructor(dataDir: string) {
    this.knownIpsFile = path.join(dataDir, 'known-admin-ips.json');
    this.knownAdminIps = readJsonFile<Record<string, string[]>>(this.knownIpsFile, {});
  }

  evaluate(
    targetId: string,
    label: string,
    logs: AuthLog[],
    options: DetectorOptions,
    nowMs = Date.now(),
  ): DetectedAlert[] {
    const lastId = this.lastProcessedId.get(targetId) ?? 0;
    const uniqueById = new Map<number, AuthLog>();
    for (const l of logs) {
      const id = Number(l?.id || 0);
      if (id > lastId) uniqueById.set(id, l);
    }
    const fresh = Array.from(uniqueById.values()).sort((a, b) => Number(a.id) - Number(b.id));
    if (fresh.length === 0) return [];
    this.lastProcessedId.set(targetId, Number(fresh[fresh.length - 1].id));

    const alerts: DetectedAlert[] = [];
    let knownIpsChanged = false;

    for (const log of fresh) {
      const ip = String(log?.ipAddress || '').trim();
      const at = eventTimeMs(log, nowMs);
      const eventType = String(log?.eventType || '');

      if (FAILED_EVENTS.has(eventType) && ip) {
        const key = `${targetId}|${ip}`;
        this.failuresByIp.set(key, [...pruneWindow(this.failuresByIp.get(key) || [], at - FAILURE_WINDOW_MS), at]);
        continue;
      }

      if (PERMISSION_EVENTS.has(eventType)) {
        const alert = this.trackPermissionDeny(targetId, label, log, at, options.permissionDenyThreshold);
        if (alert) alerts.push(alert);
        continue;
      }

      if (!SUCCESS_EVENTS.has(eventType) || !ip) continue;

      alerts.push(...this.evaluateSuccess(targetId, label, log, ip, at, options));
      if (isPrivilegedLogin(log) && this.rememberAdminIp(targetId, log, ip)) {
        knownIpsChanged = true;
      }
    }

    if (knownIpsChanged) writeJsonFile(this.knownIpsFile, this.knownAdminIps);
    return alerts;
  }

  private evaluateSuccess(
    targetId: string,
    label: string,
    log: AuthLog,
    ip: string,
    at: number,
    options: DetectorOptions,
  ): DetectedAlert[] {
    const alerts: DetectedAlert[] = [];
    const user = String(log?.usernameAttempted || 'desconocido');
    const failKey = `${targetId}|${ip}`;
    const recentFailures = pruneWindow(this.failuresByIp.get(failKey) || [], at - FAILURE_WINDOW_MS);
    const where = `${describeLocation(log)}${log?.ispOrg ? ` · ${log.ispOrg}` : ''}`;

    if (recentFailures.length >= FAILURES_BEFORE_SUCCESS) {
      this.failuresByIp.delete(failKey);
      alerts.push({
        key: `login-after-failures:${targetId}:${ip}`,
        severity: 'critical',
        ip,
        title: `Login exitoso tras ${recentFailures.length} intentos fallidos (${label})`,
        message: [
          `🚨 *CUIDADO — Posible fuerza bruta exitosa en ${label}*`,
          `• *Usuario:* ${user}`,
          `• *IP:* ${ip} (${where})`,
          `• *Fallos previos (15 min):* ${recentFailures.length}`,
          `• *Acción sugerida:* Confirmar con el usuario; si no fue él, cerrar su sesión, cambiar la clave y bloquear la IP.`,
        ].join('\n'),
      });
    }

    const country = String(log?.countryCode || '').toUpperCase();
    const isForeign =
      /^[A-Z]{2}$/.test(country) && country !== 'LOCAL' && !options.allowedCountries.includes(country);
    if (isForeign) {
      alerts.push({
        key: `login-foreign:${targetId}:${user}:${country}`,
        severity: 'critical',
        ip,
        title: `Login exitoso desde país no permitido (${country}) en ${label}`,
        message: [
          `🌍🚨 *Login exitoso desde ${log?.countryName || country} en ${label}*`,
          `• *Usuario:* ${user}`,
          `• *IP:* ${ip} (${where})`,
          `• *Acción sugerida:* Verificar que sea un viaje/VPN legítimo; si no, forzar cierre de sesión y bloquear la IP.`,
        ].join('\n'),
      });
    }

    const known = this.knownAdminIps[`${targetId}|${user.toLowerCase()}`] || [];
    if (isPrivilegedLogin(log) && known.length > 0 && !known.includes(ip)) {
      alerts.push({
        key: `admin-new-ip:${targetId}:${user}:${ip}`,
        severity: 'warning',
        ip,
        title: `Login de administrador desde IP nueva (${label})`,
        message: [
          `🔐 *Acceso de cuenta privilegiada desde una IP nunca vista en ${label}*`,
          `• *Usuario:* ${user} (${parseDetails(log?.details)?.role || 'admin'})`,
          `• *IP:* ${ip} (${where})`,
          `• *Navegador:* ${String(log?.userAgent || '—').slice(0, 120)}`,
        ].join('\n'),
      });
    }

    return alerts;
  }

  /** Aprende IPs de admins. La primera IP de un usuario se aprende sin alertar. */
  private rememberAdminIp(targetId: string, log: AuthLog, ip: string): boolean {
    const userKey = `${targetId}|${String(log?.usernameAttempted || 'desconocido').toLowerCase()}`;
    const known = this.knownAdminIps[userKey] || [];
    if (known.includes(ip)) return false;
    this.knownAdminIps[userKey] = [...known, ip].slice(-MAX_KNOWN_IPS_PER_USER);
    return true;
  }

  private trackPermissionDeny(
    targetId: string,
    label: string,
    log: AuthLog,
    at: number,
    threshold: number,
  ): DetectedAlert | null {
    const actor = String(log?.usernameAttempted || log?.userId || log?.ipAddress || 'desconocido');
    const key = `${targetId}|${actor}`;
    const window = [...pruneWindow(this.permissionDenies.get(key) || [], at - PERMISSION_WINDOW_MS), at];
    this.permissionDenies.set(key, window);
    if (window.length < threshold) return null;

    this.permissionDenies.delete(key);
    return {
      key: `permission-deny-burst:${targetId}:${actor}`,
      severity: 'warning',
      ip: String(log?.ipAddress || '') || undefined,
      title: `Ráfaga de accesos sin permiso en ${label}`,
      message: [
        `🛂 *Usuario intentando acceder a recursos sin permiso en ${label}*`,
        `• *Usuario:* ${actor}`,
        `• *Intentos (10 min):* ${window.length}`,
        `• *Último endpoint:* ${log?.method || 'HTTP'} ${log?.path || '—'}`,
        `• *IP:* ${log?.ipAddress || '—'}`,
        `⚠️ *Revisar:* puede ser un usuario explorando la API o una cuenta comprometida.`,
      ].join('\n'),
    };
  }
}
