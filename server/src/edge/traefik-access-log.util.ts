/**
 * Lectura del access log de Traefik (proxy de Coolify) desde `docker logs`.
 * Traefik debe tener `--accesslog=true --accesslog.format=json`; cada línea es un JSON con
 * ClientHost, RequestHost, RequestPath, DownstreamStatus, etc.
 */

export interface TraefikLogLine {
  /** Timestamp RFC3339Nano que agrega Docker (`timestamps=1`). */
  dockerTs: string;
  raw: string;
}

export interface EdgeEventInput {
  createdAt: string;
  ipAddress: string;
  host: string;
  method: string | null;
  path: string;
  statusCode: number;
  router: string | null;
  userAgent: string | null;
  durationMs: number | null;
  eventType: EdgeEventType;
}

export type EdgeEventType = 'SCAN_PROBE' | 'UNKNOWN_HOST' | 'API_REJECTED' | 'HTTP_4XX' | 'HTTP_5XX';

/**
 * Docker multiplexa stdout/stderr cuando el contenedor no tiene TTY: cada bloque trae un header
 * de 8 bytes [stream, 0, 0, 0, tamaño(4 bytes BE)]. Si no hay header (TTY) se toma el texto tal cual.
 */
export function demuxDockerLogs(buffer: Buffer): string {
  const looksMultiplexed =
    buffer.length >= 8 && buffer[0] <= 2 && buffer[1] === 0 && buffer[2] === 0 && buffer[3] === 0;
  if (!looksMultiplexed) return buffer.toString('utf8');

  const parts: Buffer[] = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(offset + 4);
    const start = offset + 8;
    const end = Math.min(buffer.length, start + size);
    parts.push(buffer.subarray(start, end));
    offset = end;
  }
  return Buffer.concat(parts).toString('utf8');
}

/** Separa "2026-12-05T02:08:09.123456789Z <contenido>" en timestamp + línea. */
export function splitDockerLogLines(text: string): TraefikLogLine[] {
  const lines: TraefikLogLine[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (!line.trim()) continue;
    const space = line.indexOf(' ');
    if (space <= 0) continue;
    const dockerTs = line.slice(0, space);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(dockerTs)) continue;
    lines.push({ dockerTs, raw: line.slice(space + 1) });
  }
  return lines;
}

/** Rutas típicas de scanners/bots buscando vulnerabilidades o archivos expuestos. */
const SCAN_PATTERNS: RegExp[] = [
  /\/\.(env|git|svn|hg|aws|ssh|docker|vscode|idea|ds_store|htaccess|htpasswd)(\/|$|\.|\b)/i,
  /wp-(admin|login|content|includes|config)|xmlrpc\.php|wordpress/i,
  /phpmyadmin|pma\/|myadmin|adminer|phpinfo|\.php(\?|$|\/)/i,
  /\/(cgi-bin|boaform|hnap1|goform|setup\.cgi|shell|cmd|console|actuator|solr|jenkins|manager\/html)/i,
  /\/(vendor\/phpunit|eval-stdin|config\.(json|yml|yaml|php)|backup|dump|db\.sql|\.sql|\.bak|\.old)(\/|$|\b)/i,
  /\.\.\/|%2e%2e|\/etc\/passwd|\/proc\/self/i,
  /\/(server-status|owa\/|ecp\/|autodiscover|remote\/login|global-protect|sslvpn|\+cscoe\+)/i,
];

export function isScanProbePath(path: string): boolean {
  return SCAN_PATTERNS.some((pattern) => pattern.test(path));
}

export function classifyEdgeEvent(params: {
  path: string;
  statusCode: number;
  router: string | null;
}): EdgeEventType {
  if (isScanProbePath(params.path)) return 'SCAN_PROBE';
  if (!params.router && params.statusCode === 404) return 'UNKNOWN_HOST';
  if (params.statusCode === 401 || params.statusCode === 403) return 'API_REJECTED';
  if (params.statusCode >= 500) return 'HTTP_5XX';
  return 'HTTP_4XX';
}

const str = (value: unknown, max: number): string | null => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

const normalizeIp = (raw: string): string => {
  let ip = raw.trim();
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
};

/**
 * Convierte una línea JSON del access log en un evento de seguridad, o null si no aplica:
 * - no es JSON de access log (logs normales de Traefik);
 * - respuesta < 400;
 * - host de un backend que ya reporta sus propios eventos (evita duplicados);
 * - 502/503/504 generados por Traefik al no alcanzar el contenedor (deploy/reinicio: ya hay
 *   alertas de contenedor caído y de dominio caído; acá solo generarían ruido).
 */
export function parseTraefikAccessLine(
  line: TraefikLogLine,
  options: { excludedHosts: Set<string> },
): EdgeEventInput | null {
  if (!line.raw.startsWith('{')) return null;
  let entry: Record<string, unknown> | null;
  try {
    entry = JSON.parse(line.raw);
  } catch {
    return null;
  }
  if (!entry || typeof entry !== 'object' || !('DownstreamStatus' in entry)) return null;

  const statusCode = Number(entry.DownstreamStatus || 0);
  if (!Number.isFinite(statusCode) || statusCode < 400) return null;

  const host = String(entry.RequestHost || '').trim().toLowerCase().replace(/:\d+$/, '');
  if (host && options.excludedHosts.has(host)) return null;

  const originStatus = Number(entry.OriginStatus || 0);
  if (statusCode >= 502 && statusCode <= 504 && originStatus === 0) return null;

  const ipAddress = normalizeIp(String(entry.ClientHost || ''));
  if (!ipAddress) return null;

  const path = String(entry.RequestPath || '/').split('?')[0].slice(0, 500) || '/';
  const router = str(entry.RouterName, 200);
  const durationNs = Number(entry.Duration);
  const createdAt = (() => {
    const fromLog = new Date(String(entry.StartUTC || entry.time || line.dockerTs));
    return Number.isFinite(fromLog.getTime()) ? fromLog.toISOString() : new Date(line.dockerTs).toISOString();
  })();

  return {
    createdAt,
    ipAddress,
    host: host || '(sin host / IP directa)',
    method: str(entry.RequestMethod, 16)?.toUpperCase() ?? null,
    path,
    statusCode,
    router,
    userAgent: str(entry['request_User-Agent'], 1000),
    durationMs: Number.isFinite(durationNs) && durationNs > 0 ? Math.round(durationNs / 1e6) : null,
    eventType: classifyEdgeEvent({ path, statusCode, router }),
  };
}

/** Hosts de las APIs que ya reportan sus eventos al monitor (se excluyen del borde). */
export function hostsFromApiUrls(urls: string[]): Set<string> {
  const hosts = new Set<string>();
  for (const url of urls) {
    try {
      if (url) hosts.add(new URL(url).hostname.toLowerCase());
    } catch {
      /* URL inválida: se ignora */
    }
  }
  return hosts;
}
