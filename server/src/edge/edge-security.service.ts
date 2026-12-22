import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { readJsonFile } from '../alerts/alert-state-store';
import { isCloudflareIp } from '../auth/cloudflare-ip-ranges';
import type {
  RemoteConnectionCheckResult,
  RemoteConnectionState,
  RemoteSecurityLogger,
  SecurityDataSource,
} from '../remote/remote-security.service';
import type { IpGeoInfo, IpGeoResolver } from './ip-geo.util';
import {
  demuxDockerLogs,
  parseTraefikAccessLine,
  splitDockerLogLines,
  type EdgeEventInput,
  type TraefikLogLine,
} from './traefik-access-log.util';
import { errorMessage } from '../shared/errors';
import type { QueryParams, SecurityResponse } from '../remote/security-records';

export const EDGE_TARGET_ID = 'edge';
export const EDGE_TARGET_LABEL = 'Borde (Traefik)';

const MAX_EVENTS = 10_000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_GEO_LOOKUPS_PER_POLL = 25;
const SAVE_INTERVAL_MS = 30_000;
const DOCKER_TIMEOUT_MS = 8000;
const INITIAL_TAIL = 2000;
const INCREMENTAL_TAIL = 5000;
/** User-agent del chequeo de dominios del propio monitor: no es tráfico de terceros. */
const OWN_USER_AGENT_PREFIX = 'vps-monitor/';

export interface EdgeEvent extends EdgeEventInput, IpGeoInfo {
  id: number;
  isPrivateIp: boolean;
}

export type DockerLogsFetcher = (
  containerName: string,
  sinceSec: number,
  tail: number,
) => Promise<{ statusCode: number; body: Buffer }>;

export interface EdgeSecurityOptions {
  dataDir: string;
  containerName: string;
  dockerSocketPath: string;
  geo: IpGeoResolver;
  /** Hosts de APIs que ya reportan sus eventos → se excluyen. */
  getExcludedHosts: () => Set<string>;
  /** IPs a ignorar (ej. la IP pública de la VPS / oficina). */
  ignoredIps?: string[];
  fetchLogs?: DockerLogsFetcher;
  logger?: RemoteSecurityLogger;
}

interface PersistedEdgeState {
  nextId: number;
  lastTsKey: string | null;
  lastTsLines: string[];
  events: EdgeEvent[];
}

const isPrivateIp = (ip: string): boolean => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  const lower = ip.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
};

/** Docker recorta ceros finales en RFC3339Nano: se normaliza a 9 decimales para comparar como texto. */
export function dockerTsKey(ts: string): string {
  const match = ts.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?Z$/);
  if (!match) return ts;
  return `${match[1]}.${(match[2] || '').padEnd(9, '0')}Z`;
}

const toNum = (value: unknown) => Number(value || 0);
const isClientError = (e: EdgeEvent) => e.statusCode >= 400 && e.statusCode < 500;
const isServerError = (e: EdgeEvent) => e.statusCode >= 500 || e.statusCode === 0;
const isRejected = (e: EdgeEvent) =>
  e.statusCode === 401 || e.statusCode === 403 || e.eventType === 'API_REJECTED';

function defaultDockerLogsFetcher(socketPath: string): DockerLogsFetcher {
  return (containerName, sinceSec, tail) =>
    new Promise((resolve, reject) => {
      const query = new URLSearchParams({
        stdout: '1',
        stderr: '1',
        timestamps: '1',
        tail: String(tail),
        ...(sinceSec > 0 ? { since: String(sinceSec) } : {}),
      });
      // Solo lectura: GET /containers/{name}/logs (el socket está montado :ro).
      const req = http.request(
        {
          socketPath,
          path: `/containers/${encodeURIComponent(containerName)}/logs?${query.toString()}`,
          method: 'GET',
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
          res.on('end', () => resolve({ statusCode: res.statusCode || 0, body: Buffer.concat(chunks) }));
        },
      );
      req.setTimeout(DOCKER_TIMEOUT_MS, () => req.destroy(new Error('Timeout leyendo logs del proxy')));
      req.on('error', reject);
      req.end();
    });
}

/**
 * "Borde" de la VPS: lee el access log de Traefik (proxy de Coolify) y expone el mismo contrato
 * que los backends (`/security/access-logs`, `/ip-summary`, `/country-summary`), así el mapa,
 * el ranking de IPs, las alertas y el resumen diario lo usan sin cambios.
 *
 * Ve lo que nunca llega a un backend: escaneos (/.env, /wp-admin…), dominios inexistentes,
 * accesos por IP directa y errores en frontends.
 */
export class EdgeSecurityService implements SecurityDataSource {
  private readonly logger: RemoteSecurityLogger;
  private readonly fetchLogs: DockerLogsFetcher;
  private readonly stateFile: string;
  private readonly ignoredIps: Set<string>;

  private events: EdgeEvent[] = [];
  private nextId = 1;
  private lastTsKey: string | null = null;
  private lastTsLines = new Set<string>();

  private state: RemoteConnectionState = 'checking';
  private lastCheckedAt: string | null = null;
  private lastSuccessAt: string | null = null;
  private lastLatencyMs: number | null = null;
  private lastError: string | null = null;
  private accessLinesSeen = 0;
  private lastAccessLineAt: string | null = null;

  private dirty = false;
  private lastSavedAt = 0;
  private pollInFlight: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: EdgeSecurityOptions) {
    this.logger = options.logger ?? console;
    this.fetchLogs = options.fetchLogs ?? defaultDockerLogsFetcher(options.dockerSocketPath);
    this.stateFile = path.join(options.dataDir, 'edge-security-events.json');
    this.ignoredIps = new Set((options.ignoredIps || []).map((ip) => ip.trim()).filter(Boolean));

    const saved = readJsonFile<PersistedEdgeState | null>(this.stateFile, null);
    if (saved && Array.isArray(saved.events)) {
      this.events = saved.events.filter((e) => e && Number.isFinite(Number(e.id)));
      this.nextId = Math.max(Number(saved.nextId) || 1, ...this.events.map((e) => e.id + 1), 1);
      this.lastTsKey = saved.lastTsKey || null;
      this.lastTsLines = new Set(Array.isArray(saved.lastTsLines) ? saved.lastTsLines : []);
    }
  }

  start(intervalMs = 15_000): void {
    if (this.timer) return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.save(true);
  }

  /** Lee las líneas nuevas del log del proxy (nunca lanza). */
  poll(nowMs = Date.now()): Promise<void> {
    if (this.pollInFlight) return this.pollInFlight;
    this.pollInFlight = this.doPoll(nowMs).finally(() => {
      this.pollInFlight = null;
    });
    return this.pollInFlight;
  }

  private async doPoll(nowMs: number): Promise<void> {
    const startedAt = Date.now();
    this.lastCheckedAt = new Date(nowMs).toISOString();
    const sinceSec = this.lastTsKey ? Math.floor(Date.parse(this.lastTsKey) / 1000) : 0;
    const tail = this.lastTsKey ? INCREMENTAL_TAIL : INITIAL_TAIL;

    let response: { statusCode: number; body: Buffer };
    try {
      response = await this.fetchLogs(this.options.containerName, sinceSec, tail);
    } catch (err) {
      this.markFailure('disconnected', `No se pudo leer Docker: ${errorMessage(err)}`);
      return;
    }
    this.lastLatencyMs = Date.now() - startedAt;

    if (response.statusCode === 404) {
      this.markFailure(
        'unconfigured',
        `No se encontró el contenedor "${this.options.containerName}". Definí TRAEFIK_CONTAINER con el nombre del proxy de Coolify.`,
      );
      return;
    }
    if (response.statusCode >= 400) {
      this.markFailure(
        'disconnected',
        `Docker respondió HTTP ${response.statusCode}: ${response.body.toString('utf8').slice(0, 160)}`,
      );
      return;
    }

    const lines = splitDockerLogLines(demuxDockerLogs(response.body));
    const fresh = this.takeFreshLines(lines);
    const added = await this.ingest(fresh, nowMs);

    this.prune(nowMs);
    if (added > 0) this.dirty = true;
    this.save(false, nowMs);

    if (this.accessLinesSeen === 0 && this.events.length === 0) {
      this.markFailure(
        'disconnected',
        'Todavía no hay líneas de access log de Traefik. Activá --accesslog=true y --accesslog.format=json en el proxy de Coolify.',
      );
      return;
    }
    this.state = 'connected';
    this.lastSuccessAt = new Date(nowMs).toISOString();
    this.lastError = null;
  }

  private markFailure(state: RemoteConnectionState, message: string) {
    if (this.lastError !== message) this.logger.warn(`[${EDGE_TARGET_LABEL}] ${message}`);
    this.state = state;
    this.lastError = message;
  }

  /** Descarta lo ya procesado (Docker solo filtra por segundo entero). */
  private takeFreshLines(lines: TraefikLogLine[]): TraefikLogLine[] {
    const fresh: TraefikLogLine[] = [];
    let maxKey = this.lastTsKey;
    let maxLines = new Set(this.lastTsLines);

    for (const line of lines) {
      const key = dockerTsKey(line.dockerTs);
      if (this.lastTsKey && key < this.lastTsKey) continue;
      if (this.lastTsKey && key === this.lastTsKey && this.lastTsLines.has(line.raw)) continue;
      fresh.push(line);
      if (!maxKey || key > maxKey) {
        maxKey = key;
        maxLines = new Set([line.raw]);
      } else if (key === maxKey) {
        maxLines.add(line.raw);
      }
    }

    this.lastTsKey = maxKey;
    this.lastTsLines = maxLines;
    return fresh;
  }

  private async ingest(lines: TraefikLogLine[], nowMs: number): Promise<number> {
    const excludedHosts = this.options.getExcludedHosts();
    const parsed: EdgeEventInput[] = [];

    for (const line of lines) {
      if (line.raw.startsWith('{') && line.raw.includes('"DownstreamStatus"')) {
        this.accessLinesSeen += 1;
        this.lastAccessLineAt = new Date(nowMs).toISOString();
      }
      const event = parseTraefikAccessLine(line, { excludedHosts });
      if (!event) continue;
      if (String(event.userAgent || '').toLowerCase().startsWith(OWN_USER_AGENT_PREFIX)) continue;
      event.ipAddress = this.resolveRealIp(event, line);
      if (this.ignoredIps.has(event.ipAddress)) continue;
      parsed.push(event);
    }
    if (parsed.length === 0) return 0;

    // Geolocalización: una consulta por IP nueva (con tope por ciclo), el resto usa la caché.
    const geoByIp = new Map<string, IpGeoInfo | null>();
    let lookups = 0;
    for (const event of parsed) {
      const ip = event.ipAddress;
      if (geoByIp.has(ip) || isPrivateIp(ip)) continue;
      const cached = this.options.geo.peek(ip, nowMs);
      if (cached !== undefined) {
        geoByIp.set(ip, cached);
      } else if (lookups < MAX_GEO_LOOKUPS_PER_POLL) {
        lookups += 1;
        geoByIp.set(ip, await this.options.geo.lookup(ip, nowMs));
      }
    }

    for (const event of parsed) {
      const priv = isPrivateIp(event.ipAddress);
      const geo = geoByIp.get(event.ipAddress) ?? null;
      this.events.push({
        ...event,
        id: this.nextId++,
        isPrivateIp: priv,
        countryCode: priv ? 'LOCAL' : (geo?.countryCode ?? null),
        countryName: priv ? 'Red Local / Servidor' : (geo?.countryName ?? null),
        region: geo?.region ?? null,
        city: geo?.city ?? null,
        ispOrg: geo?.ispOrg ?? null,
      });
    }
    return parsed.length;
  }

  /** Si algún día el tráfico pasa por Cloudflare, ClientHost es el nodo de Cloudflare. */
  private resolveRealIp(event: EdgeEventInput, line: TraefikLogLine): string {
    if (!isCloudflareIp(event.ipAddress)) return event.ipAddress;
    try {
      const entry = JSON.parse(line.raw);
      const cf = String(entry['request_Cf-Connecting-Ip'] || '').split(',')[0].trim();
      return net.isIP(cf) ? cf : event.ipAddress;
    } catch {
      return event.ipAddress;
    }
  }

  private prune(nowMs: number) {
    const cutoff = nowMs - RETENTION_MS;
    const before = this.events.length;
    this.events = this.events.filter((e) => Date.parse(e.createdAt) >= cutoff);
    if (this.events.length > MAX_EVENTS) this.events = this.events.slice(-MAX_EVENTS);
    if (this.events.length !== before) this.dirty = true;
  }

  private save(force: boolean, nowMs = Date.now()) {
    if (!this.dirty) return;
    if (!force && nowMs - this.lastSavedAt < SAVE_INTERVAL_MS) return;
    try {
      const payload: PersistedEdgeState = {
        nextId: this.nextId,
        lastTsKey: this.lastTsKey,
        lastTsLines: Array.from(this.lastTsLines),
        events: this.events,
      };
      // Escritura atómica y compacta (hasta 10.000 eventos)
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const tmp = `${this.stateFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, this.stateFile);
      this.dirty = false;
      this.lastSavedAt = nowMs;
    } catch (err) {
      this.logger.warn(`[${EDGE_TARGET_LABEL}] No se pudo guardar el estado: ${errorMessage(err)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Contrato SecurityDataSource (mismo que RemoteSecurityService)
  // ---------------------------------------------------------------------------

  isConfigured(): boolean {
    return true;
  }

  getStatus() {
    return {
      targetId: EDGE_TARGET_ID,
      targetLabel: EDGE_TARGET_LABEL,
      configured: true,
      apiUrlConfigured: true,
      keyConfigured: true,
      targetHost: `docker:${this.options.containerName}`,
      connection: {
        status: this.state,
        lastCheckedAt: this.lastCheckedAt,
        lastSuccessAt: this.lastSuccessAt,
        lastLatencyMs: this.lastLatencyMs,
        lastStatusCode: null as number | null,
        lastErrorKind: this.lastError ? ('NETWORK_ERROR' as const) : null,
        lastError: this.lastError,
      },
      edge: {
        containerName: this.options.containerName,
        accessLinesSeen: this.accessLinesSeen,
        lastAccessLineAt: this.lastAccessLineAt,
        storedEvents: this.events.length,
        excludedHosts: Array.from(this.options.getExcludedHosts()),
      },
    };
  }

  async checkConnection(origin: 'startup' | 'manual' = 'startup'): Promise<RemoteConnectionCheckResult> {
    await this.poll();
    const ok = this.state === 'connected';
    const message = ok
      ? `Access log de Traefik activo (${this.events.length} eventos guardados)`
      : this.lastError || 'Sin datos del proxy';
    this.logger.log(`[${EDGE_TARGET_LABEL}] ${ok ? 'OK' : 'SIN DATOS'} (${origin}): ${message}`);
    return {
      ok,
      targetId: EDGE_TARGET_ID,
      state: this.state,
      origin,
      targetUrl: `docker:${this.options.containerName}`,
      statusCode: null,
      latencyMs: this.lastLatencyMs,
      errorKind: ok ? null : this.state === 'unconfigured' ? 'NOT_CONFIGURED' : 'NETWORK_ERROR',
      message,
    };
  }

  async proxyGet(remotePath: string, query: QueryParams = {}): Promise<SecurityResponse> {
    switch (remotePath.split('?')[0]) {
      case '/security/access-logs':
        return this.getAccessLogs(query);
      case '/security/ip-summary':
        return this.getIpSummary(query);
      case '/security/country-summary':
        return this.getCountrySummary(query);
      case '/security/ip-blocks':
        return { data: [] };
      default:
        throw Object.assign(new Error(`Ruta no soportada en ${EDGE_TARGET_LABEL}: ${remotePath}`), {
          statusCode: 404,
        });
    }
  }

  async proxyMutate(): Promise<never> {
    throw Object.assign(
      new Error(
        'El bloqueo de IPs en el borde (Traefik) todavía no está disponible: bloqueala desde uno de los proyectos conectados o en el firewall del servidor.',
      ),
      { statusCode: 501 },
    );
  }

  private filterEvents(query: QueryParams): EdgeEvent[] {
    const onlyPublic = String(query.onlyPublic ?? '') === 'true';
    const statusGroup = String(query.statusGroup || '').trim().toUpperCase();
    const countryCode = String(query.countryCode || '').trim().toUpperCase();
    const term = String(query.search || '').trim().toLowerCase();
    const hasCursor = query.sinceId !== undefined && query.sinceId !== null && query.sinceId !== '';
    const sinceId = Number(query.sinceId);

    return this.events.filter((e) => {
      if (onlyPublic && e.isPrivateIp) return false;
      if (statusGroup === 'ERRORS' && !(e.statusCode >= 400 || e.statusCode === 0)) return false;
      if (statusGroup === '5XX' && !isServerError(e)) return false;
      if (statusGroup === '4XX' && !isClientError(e)) return false;
      if (countryCode && e.countryCode !== countryCode) return false;
      if (hasCursor && !(e.id > sinceId)) return false;
      if (term) {
        const haystack = [e.ipAddress, e.path, e.host, e.countryName, e.eventType, e.ispOrg, e.userAgent]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });
  }

  private mapRow(e: EdgeEvent) {
    const detailParts = [
      `Host: ${e.host}`,
      e.router ? `Router: ${e.router}` : 'Sin router (dominio no configurado o IP directa)',
      e.durationMs !== null ? `${e.durationMs} ms` : null,
    ].filter(Boolean);
    return {
      id: e.id,
      source: 'TRAEFIK',
      eventType: e.eventType,
      ipAddress: e.ipAddress,
      isPrivateIp: e.isPrivateIp,
      countryCode: e.countryCode,
      countryName: e.countryName,
      region: e.region,
      city: e.city,
      ispOrg: e.ispOrg,
      userAgent: e.userAgent,
      method: e.method,
      path: e.path,
      host: e.host,
      statusCode: e.statusCode,
      usernameAttempted: null,
      details: JSON.stringify({ message: detailParts.join(' · ') }),
      createdAt: e.createdAt,
    };
  }

  getAccessLogs(query: QueryParams = {}, nowMs = Date.now()) {
    const page = Math.max(0, Number(query.page ?? 0) || 0);
    const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? 25) || 25));
    const hasCursor = query.sinceId !== undefined && query.sinceId !== null && query.sinceId !== '';
    const filtered = this.filterEvents(query);
    const ordered = hasCursor ? filtered : [...filtered].reverse();
    const pageRows = ordered.slice(hasCursor ? 0 : page * pageSize, (hasCursor ? 0 : page * pageSize) + pageSize);
    const skipSummary = query.skipSummary === true || String(query.skipSummary) === 'true' || String(query.skipSummary) === '1';

    return {
      data: pageRows.map((e) => this.mapRow(e)),
      total: filtered.length,
      summary: skipSummary ? undefined : this.getSummary24h(nowMs),
    };
  }

  private getSummary24h(nowMs: number) {
    const since = nowMs - DAY_MS;
    const recent = this.events.filter((e) => Date.parse(e.createdAt) >= since);
    const publicRecent = recent.filter((e) => !e.isPrivateIp);
    return {
      uniquePublicIps24h: new Set(publicRecent.map((e) => e.ipAddress)).size,
      uniqueCountries24h: new Set(publicRecent.map((e) => e.countryCode).filter((c) => c && c !== 'LOCAL')).size,
      failedLogins24h: 0,
      frontendVisits24h: 0,
      apiRejected24h: recent.filter(isRejected).length,
      errors4xx24h: recent.filter(isClientError).length,
      errors5xx24h: recent.filter(isServerError).length,
      activeDbConnections: 0,
      publicDbConnections: 0,
    };
  }

  getIpSummary(query: QueryParams = {}) {
    const onlyPublic = String(query.onlyPublic ?? '') === 'true';
    const byIp = new Map<string, EdgeEvent[]>();
    for (const e of this.events) {
      if (onlyPublic && e.isPrivateIp) continue;
      const list = byIp.get(e.ipAddress) || [];
      list.push(e);
      byIp.set(e.ipAddress, list);
    }

    const rows = Array.from(byIp.entries()).map(([ipAddress, list]) => {
      const last = list[list.length - 1];
      const withGeo = [...list].reverse().find((e) => e.countryCode) || last;
      return {
        ipAddress,
        isPrivateIp: last.isPrivateIp,
        countryCode: withGeo.countryCode,
        countryName: withGeo.countryName,
        region: withGeo.region,
        city: withGeo.city,
        ispOrg: withGeo.ispOrg,
        totalEvents: list.length,
        loginSuccessCount: 0,
        loginFailedCount: 0,
        apiRejectedCount: list.filter(isRejected).length,
        clientErrorCount: list.filter(isClientError).length,
        serverErrorCount: list.filter(isServerError).length,
        frontendVisitCount: 0,
        lastSeenAt: last.createdAt,
        usernamesAttempted: null,
        lastUserAgent: [...list].reverse().find((e) => e.userAgent)?.userAgent ?? null,
      };
    });

    rows.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
    return { data: rows.slice(0, 500) };
  }

  getCountrySummary(query: QueryParams = {}) {
    const onlyPublic = String(query.onlyPublic ?? '') === 'true';
    const byCountry = new Map<string, EdgeEvent[]>();
    for (const e of this.events) {
      if (onlyPublic && e.isPrivateIp) continue;
      const key = e.countryCode || (e.isPrivateIp ? 'LOCAL' : 'UNKNOWN');
      const list = byCountry.get(key) || [];
      list.push(e);
      byCountry.set(key, list);
    }

    const rows = Array.from(byCountry.entries()).map(([key, list]) => {
      const ips = Array.from(new Set(list.map((e) => e.ipAddress)));
      return {
        countryCode: key === 'UNKNOWN' ? null : key,
        countryName: list.find((e) => e.countryName)?.countryName ?? null,
        isPrivateIp: list.every((e) => e.isPrivateIp),
        uniqueIps: ips.length,
        totalEvents: list.length,
        loginSuccessCount: 0,
        loginFailedCount: 0,
        apiRejectedCount: list.filter(isRejected).length,
        clientErrorCount: list.filter(isClientError).length,
        serverErrorCount: list.filter(isServerError).length,
        frontendVisitCount: 0,
        lastSeenAt: list[list.length - 1].createdAt,
        sampleIps: ips.slice(0, 5).join(', ') || null,
      };
    });

    rows.sort((a, b) => toNum(b.totalEvents) - toNum(a.totalEvents) || Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
    return { data: rows.slice(0, 250) };
  }
}
