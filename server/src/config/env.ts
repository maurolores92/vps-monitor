import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  parseContainerAliases,
  parseProjectGroupRules,
} from '../docker/docker-stats.util';
import { parseMonitoredProjects } from './monitored-projects';

const candidateEnvPaths = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../.env'),
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../.env'),
];

let loadedEnvPath: string | null = null;
for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath, quiet: true });
    loadedEnvPath = envPath;
    break;
  }
}

const staticCandidates = [
  path.resolve(process.cwd(), 'public'),
  path.resolve(process.cwd(), '../web/dist'),
];

const resolvedStaticDir =
  staticCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
  path.resolve(process.cwd(), '../web/dist');

function splitList(raw?: string): string[] {
  return String(raw || '')
    .split(/[,;\s]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

export interface DbMonitorTargetConfig {
  project: string;
  connectionString: string;
}

export function parseDbMonitorTargets(): DbMonitorTargetConfig[] {
  const targets = new Map<string, string>();
  const raw = String(process.env.DB_MONITORS || '').trim();

  if (raw) {
    for (const entry of raw.split(/[;\n]+/)) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const project = trimmed.slice(0, eqIdx).trim();
      const connectionString = trimmed.slice(eqIdx + 1).trim();
      if (project && connectionString) {
        targets.set(project, connectionString);
      }
    }
  }

  for (const { label, dbUrl } of parseMonitoredProjects()) {
    if (dbUrl) targets.set(label, dbUrl);
  }

  return Array.from(targets.entries()).map(([project, connectionString]) => ({
    project,
    connectionString,
  }));
}

/**
 * Sin MONITOR_JWT_SECRET se usa un secreto aleatorio por arranque: las sesiones se cierran al
 * reiniciar, pero nadie puede firmar un token con un valor por defecto leído del código.
 */
function resolveJwtSecret(): string {
  const fromEnv = String(process.env.MONITOR_JWT_SECRET || '').trim();
  if (fromEnv) {
    if (fromEnv.length < 32) {
      console.warn(
        '[VPS Monitor] SEGURIDAD: MONITOR_JWT_SECRET es corto (<32 caracteres). Recomendado: 64 caracteres aleatorios.',
      );
    }
    return fromEnv;
  }
  console.warn(
    '[VPS Monitor] MONITOR_JWT_SECRET no está configurado: se usa uno aleatorio y las sesiones se cierran al reiniciar. En producción configurá uno fijo.',
  );
  return crypto.randomBytes(48).toString('hex');
}

export const envConfig = {
  loadedEnvPath,
  port: Number(process.env.PORT || 5050),
  adminUser: String(process.env.MONITOR_ADMIN_USER || 'admin').trim(),
  adminPassword: String(process.env.MONITOR_ADMIN_PASSWORD || '').trim(),
  adminPasswordHash: String(process.env.MONITOR_ADMIN_PASSWORD_HASH || '').trim(),
  jwtSecret: resolveJwtSecret(),
  jwtExpiresIn: process.env.MONITOR_JWT_EXPIRES_IN || '12h',
  /** Secreto TOTP base32 (Google Authenticator). Si está definido, el login exige código. */
  totpSecret: String(process.env.MONITOR_TOTP_SECRET || '')
    .replace(/\s+/g, '')
    .toUpperCase(),
  /** IPs/CIDR IPv4 permitidas para entrar al monitor. Vacío = sin restricción. */
  allowedIps: splitList(process.env.MONITOR_ALLOWED_IPS),
  /** Ruta para medir disco. "/" del contenedor refleja la partición donde vive Docker. */
  diskPath: String(process.env.DISK_PATH || '/').trim() || '/',
  /** Puertos que pueden estar publicados en 0.0.0.0 sin alertar. */
  allowedPublicPorts: splitList(
    process.env.ALLOWED_PUBLIC_PORTS || '22,80,443,8000,6001,6002',
  ).map((p) => (p.includes('/') ? p : `${p}/tcp`)),
  /** Offset horario para el resumen diario (Argentina = -3, sin horario de verano). */
  tzOffsetHours: Number(process.env.MONITOR_TZ_OFFSET_HOURS ?? -3),
  pollIntervalMs: Math.max(1500, Number(process.env.POLL_INTERVAL_MS || 3000)),
  historyMaxPoints: Math.max(60, Number(process.env.HISTORY_MAX_POINTS || 1200)),
  historyRetentionHours: Math.max(
    1,
    Number(process.env.HISTORY_RETENTION_HOURS || 24),
  ),
  dockerSocketPath:
    process.env.DOCKER_SOCKET_PATH || '/var/run/docker.sock',
  corsOrigins: String(
    process.env.CORS_ORIGIN ||
      'http://localhost:3050',
  )
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  staticWebDir: resolvedStaticDir,
  /** Backends que exponen /security/* protegidos con x-monitor-key. */
  monitoredProjects: parseMonitoredProjects(),
  /** Borde (Traefik): lee el access log del proxy de Coolify vía docker logs. */
  edgeMonitorEnabled: String(process.env.EDGE_MONITOR_ENABLED ?? 'true').trim().toLowerCase() !== 'false',
  traefikContainer: String(process.env.TRAEFIK_CONTAINER || 'coolify-proxy').trim() || 'coolify-proxy',
  /** Hosts extra a excluir del borde (además de los de *_API_URL, que ya reportan solos). */
  edgeExcludedHosts: splitList(process.env.EDGE_EXCLUDED_HOSTS).map((h) => h.toLowerCase()),
  /** IPs a ignorar en el borde (ej. IP fija de la oficina). */
  edgeIgnoredIps: splitList(process.env.EDGE_IGNORED_IPS),
  /** Token de ipinfo.io (opcional) para geolocalizar IPs del borde. */
  ipinfoToken: String(process.env.IPINFO_TOKEN || '').trim(),
  projectGroupRules: parseProjectGroupRules(process.env.PROJECT_GROUPS || ''),
  containerAliases: parseContainerAliases(process.env.CONTAINER_ALIASES || ''),
  whatsappDataDir: String(
    process.env.WHATSAPP_DATA_DIR || path.resolve(process.cwd(), 'data/whatsapp'),
  ).trim(),
  metricsHistoryFile: String(
    process.env.METRICS_HISTORY_FILE ||
      path.join(
        String(
          process.env.WHATSAPP_DATA_DIR ||
            path.resolve(process.cwd(), 'data/whatsapp'),
        ).trim(),
        'metrics-history-24h.json',
      ),
  ).trim(),
  dbMonitors: parseDbMonitorTargets(),
};
