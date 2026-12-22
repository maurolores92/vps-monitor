import net from 'node:net';
import {
  DEFAULT_IGNORED_4XX_PATHS,
  normalizeIgnoredPathRules,
} from '../remote/security-filter.util';

export interface AlertRulesConfigDto {
  enabled: boolean;
  cooldownMinutes: number;
  securityPollIntervalSeconds: number;
  containerDownEnabled: boolean;
  resourceUsageEnabled: boolean;
  cpuThresholdPercent: number;
  ramThresholdPercent: number;
  sustainedSeconds: number;
  apiDownEnabled: boolean;
  bruteForceEnabled: boolean;
  bruteForceThreshold: number;
  unusualCountryEnabled: boolean;
  allowedCountries: string[];
  scan4xxEnabled: boolean;
  scan4xxThreshold: number;
  scan4xxIgnore400: boolean;
  ignored4xxPaths: string[];
  /** IPs propias: no avisan por WhatsApp ni se pueden bloquear desde el monitor. */
  trustedIps: string[];
  errors5xxEnabled: boolean;
  dbPublicConnEnabled: boolean;
  dbHighConnectionsEnabled: boolean;
  dbConnectionsThreshold: number;
  dbSlowQueryEnabled: boolean;
  dbSlowQuerySeconds: number;
  /** Logins fallidos / ingresos desde IP nueva al propio panel de monitoreo. */
  monitorLoginAlertsEnabled: boolean;
  /** Reinicios inesperados (crash/OOM) y contenedores que desaparecen sin redeploy. */
  containerRestartEnabled: boolean;
  diskUsageEnabled: boolean;
  diskThresholdPercent: number;
  /** Uptime HTTPS de los dominios publicados en Traefik + vencimiento de certificados SSL. */
  domainChecksEnabled: boolean;
  certExpiryDays: number;
  /** Roles nuevos / superusuarios en PostgreSQL y deadlocks. */
  dbIntegrityEnabled: boolean;
  /** Logins exitosos sospechosos en los backends (admin IP nueva, tras fallos, país). */
  remoteLoginWatchEnabled: boolean;
  /** Ráfagas de PERMISSION_WOULD_DENY (modo registro) / PERMISSION_DENIED (bloqueo real) por usuario en 10 minutos. */
  permissionDenyThreshold: number;
  /** Contenedores nuevos fuera de Coolify, privilegiados o con puertos públicos. */
  dockerChangesEnabled: boolean;
  /** Agrupa en un solo WhatsApp las alertas de una misma IP en el mismo ciclo. */
  groupAlertsByIp: boolean;
  dailySummaryEnabled: boolean;
  /** Hora local (Argentina) del resumen diario por WhatsApp. */
  dailySummaryHour: number;
  updatedAt: string | null;
}

type FieldSpec =
  | { kind: 'bool'; default: boolean }
  | { kind: 'int'; default: number; min: number; max: number };

const FIELD_SPECS: Record<string, FieldSpec> = {
  enabled: { kind: 'bool', default: true },
  cooldownMinutes: { kind: 'int', default: 15, min: 1, max: 1440 },
  securityPollIntervalSeconds: { kind: 'int', default: 60, min: 15, max: 3600 },
  containerDownEnabled: { kind: 'bool', default: true },
  resourceUsageEnabled: { kind: 'bool', default: true },
  cpuThresholdPercent: { kind: 'int', default: 85, min: 10, max: 100 },
  ramThresholdPercent: { kind: 'int', default: 85, min: 10, max: 100 },
  sustainedSeconds: { kind: 'int', default: 60, min: 10, max: 3600 },
  apiDownEnabled: { kind: 'bool', default: true },
  bruteForceEnabled: { kind: 'bool', default: true },
  bruteForceThreshold: { kind: 'int', default: 5, min: 2, max: 500 },
  unusualCountryEnabled: { kind: 'bool', default: true },
  scan4xxEnabled: { kind: 'bool', default: true },
  scan4xxThreshold: { kind: 'int', default: 15, min: 3, max: 1000 },
  scan4xxIgnore400: { kind: 'bool', default: true },
  errors5xxEnabled: { kind: 'bool', default: true },
  dbPublicConnEnabled: { kind: 'bool', default: true },
  dbHighConnectionsEnabled: { kind: 'bool', default: true },
  dbConnectionsThreshold: { kind: 'int', default: 30, min: 5, max: 1000 },
  dbSlowQueryEnabled: { kind: 'bool', default: true },
  dbSlowQuerySeconds: { kind: 'int', default: 15, min: 3, max: 600 },
  monitorLoginAlertsEnabled: { kind: 'bool', default: true },
  containerRestartEnabled: { kind: 'bool', default: true },
  diskUsageEnabled: { kind: 'bool', default: true },
  diskThresholdPercent: { kind: 'int', default: 85, min: 50, max: 99 },
  domainChecksEnabled: { kind: 'bool', default: true },
  certExpiryDays: { kind: 'int', default: 14, min: 1, max: 90 },
  dbIntegrityEnabled: { kind: 'bool', default: true },
  remoteLoginWatchEnabled: { kind: 'bool', default: true },
  permissionDenyThreshold: { kind: 'int', default: 10, min: 2, max: 1000 },
  dockerChangesEnabled: { kind: 'bool', default: true },
  groupAlertsByIp: { kind: 'bool', default: true },
  dailySummaryEnabled: { kind: 'bool', default: true },
  dailySummaryHour: { kind: 'int', default: 8, min: 0, max: 23 },
};

const DEFAULT_ALLOWED_COUNTRIES = ['AR'];
const MAX_TRUSTED_IPS = 50;

const clampInt = (value: unknown, fallback: number, min: number, max: number) => {
  const num = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(num)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(num)));
};

export const normalizeCountryList = (raw: unknown): string[] => {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[,\s;]+/)
      : [];
  const normalized = items
    .map((c) => String(c || '').trim().toUpperCase())
    .filter((c) => /^[A-Z]{2}$/.test(c));
  return Array.from(new Set(normalized));
};

export const normalizeIp = (raw: unknown): string =>
  String(raw || '').trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');

export const normalizeTrustedIps = (raw: unknown): string[] => {
  const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s;]+/) : [];
  const valid = items.map(normalizeIp).filter((ip) => net.isIP(ip) !== 0);
  return Array.from(new Set(valid)).slice(0, MAX_TRUSTED_IPS);
};

export const buildDefaultAlertConfig = (): AlertRulesConfigDto =>
  normalizeAlertConfig({}, null);

/**
 * Normaliza un objeto de configuración parcial. Los campos ausentes o
 * inválidos toman el valor de `base` (config actual) o el default.
 */
export const normalizeAlertConfig = (
  raw: Record<string, unknown>,
  base: AlertRulesConfigDto | null,
  updatedAt: string | null = base?.updatedAt ?? null,
): AlertRulesConfigDto => {
  const result: Record<string, unknown> = {};

  for (const [field, spec] of Object.entries(FIELD_SPECS)) {
    const fallback = base ? base[field as keyof AlertRulesConfigDto] : spec.default;
    const value = raw?.[field];
    result[field] =
      spec.kind === 'bool'
        ? value !== undefined
          ? Boolean(value)
          : fallback
        : clampInt(value, Number(fallback), spec.min, spec.max);
  }

  const countries =
    raw?.allowedCountries !== undefined
      ? normalizeCountryList(raw.allowedCountries)
      : (base?.allowedCountries ?? DEFAULT_ALLOWED_COUNTRIES);
  result.allowedCountries =
    countries.length > 0 ? [...countries] : [...DEFAULT_ALLOWED_COUNTRIES];

  result.ignored4xxPaths =
    raw?.ignored4xxPaths !== undefined
      ? normalizeIgnoredPathRules(raw.ignored4xxPaths)
      : [...(base?.ignored4xxPaths ?? DEFAULT_IGNORED_4XX_PATHS)];

  result.trustedIps = normalizeTrustedIps(raw?.trustedIps ?? base?.trustedIps);

  result.updatedAt = updatedAt;
  return result as unknown as AlertRulesConfigDto;
};
