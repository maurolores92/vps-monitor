import { errorDetails, errorMessage } from '../shared/errors';
import type { QueryParams, SecurityResponse } from './security-records';

export type RemoteConnectionState =
  | 'unconfigured'
  | 'checking'
  | 'connected'
  | 'disconnected';

export type RemoteErrorKind =
  | 'NOT_CONFIGURED'
  | 'INVALID_URL'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'INVALID_JSON'
  | 'UNKNOWN_ERROR';

export interface RemoteSecurityLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

export interface RemoteSecurityTargetConfig {
  id: string;
  label: string;
  apiUrl: string;
  monitorKey: string;
  /** Nombres de las variables, para que los avisos digan qué falta configurar. */
  apiUrlEnvVar: string;
  monitorKeyEnvVar: string;
}

export interface RemoteConnectionCheckResult {
  ok: boolean;
  targetId: string;
  state: RemoteConnectionState;
  origin: 'startup' | 'manual';
  targetUrl: string | null;
  statusCode: number | null;
  latencyMs: number | null;
  errorKind: RemoteErrorKind | null;
  message: string;
}

interface NetworkCauseInfo {
  code?: string;
  errno?: string | number;
  address?: string;
  port?: number;
  hostname?: string;
  message?: string;
}

interface DetailedRemoteError extends Error {
  statusCode: number;
  errorKind: RemoteErrorKind;
  targetUrl: string;
  latencyMs: number;
  hint: string;
  causeInfo?: NetworkCauseInfo;
  responseSnippet?: string;
}

interface FetchMetaResult {
  payload: SecurityResponse;
  statusCode: number;
  statusText: string;
  latencyMs: number;
  targetUrl: string;
}

const REQUEST_TIMEOUT_MS = 5000;

/** Un error de red puede traer la causa real anidada en `cause` o en `errors`. */
interface NestedNetworkError extends NetworkCauseInfo {
  cause?: NestedNetworkError;
  errors?: NestedNetworkError[];
}

function extractNetworkCause(rawError: unknown): NetworkCauseInfo | undefined {
  const err = rawError as NestedNetworkError | null | undefined;
  const rawCause = err?.cause ?? err;
  if (!rawCause || typeof rawCause !== 'object') {
    return undefined;
  }

  // Node fetch (undici) puede anidar AggregateError o múltiples causas
  const nested =
    Array.isArray(rawCause.errors) && rawCause.errors.length > 0
      ? rawCause.errors[0]
      : rawCause.cause && typeof rawCause.cause === 'object'
        ? rawCause.cause
        : rawCause;

  const code = nested?.code || rawCause?.code;
  const errno = nested?.errno ?? rawCause?.errno;
  const address = nested?.address || rawCause?.address;
  const port = nested?.port ?? rawCause?.port;
  const hostname = nested?.hostname || rawCause?.hostname;
  const message =
    nested?.message && nested.message !== err?.message
      ? nested.message
      : rawCause?.message && rawCause.message !== err?.message
        ? rawCause.message
        : undefined;

  if (!code && !errno && !address && !port && !hostname && !message) {
    return undefined;
  }

  return { code, errno, address, port, hostname, message };
}

function getNetworkHint(
  target: RemoteSecurityTargetConfig,
  code?: string,
): string {
  switch (code) {
    case 'ECONNREFUSED':
      return `El servidor destino rechazó la conexión (el backend de ${target.label} puede estar caído, iniciándose o escuchando en otro puerto).`;
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `No se pudo resolver el dominio (DNS) configurado en ${target.apiUrlEnvVar}.`;
    case 'ETIMEDOUT':
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'No hay conectividad de red o un firewall/red Docker está bloqueando el acceso al backend.';
    case 'ECONNRESET':
      return 'La conexión fue cerrada abruptamente por el backend o el proxy inverso.';
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'CERT_HAS_EXPIRED':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
      return `Error de certificado SSL/TLS al conectar por HTTPS con ${target.apiUrlEnvVar}.`;
    default:
      return `Verificá que el backend de ${target.label} esté activo y accesible desde este contenedor/red.`;
  }
}

function getHttpErrorHint(
  target: RemoteSecurityTargetConfig,
  statusCode: number,
): string {
  if (statusCode === 401 || statusCode === 403) {
    return `Autenticación rechazada. Verificá que ${target.monitorKeyEnvVar} coincida exactamente con MONITOR_BRIDGE_KEY en el backend de ${target.label}.`;
  }
  if (statusCode === 404) {
    return `Ruta no encontrada (404). Verificá que ${target.apiUrlEnvVar} incluya el prefijo correcto (ej: .../api) y que las rutas /security/* estén desplegadas en el backend de ${target.label}.`;
  }
  if (statusCode === 502 || statusCode === 503 || statusCode === 504) {
    return `El proxy inverso (Traefik/Nginx) respondió pero el backend de ${target.label} no está disponible o tardó demasiado.`;
  }
  if (statusCode >= 500) {
    return `El backend de ${target.label} respondió con un error interno (5xx). Revisá los logs del contenedor backend.`;
  }
  return `El backend de ${target.label} rechazó la solicitud con HTTP ${statusCode}.`;
}

function sanitizeSnippet(raw: string, maxLen = 220): string | undefined {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...` : cleaned;
}

function createDetailedError(params: {
  message: string;
  statusCode: number;
  errorKind: RemoteErrorKind;
  targetUrl: string;
  latencyMs: number;
  hint: string;
  causeInfo?: NetworkCauseInfo;
  responseSnippet?: string;
}): DetailedRemoteError {
  const err = new Error(params.message) as DetailedRemoteError;
  err.statusCode = params.statusCode;
  err.errorKind = params.errorKind;
  err.targetUrl = params.targetUrl;
  err.latencyMs = params.latencyMs;
  err.hint = params.hint;
  err.causeInfo = params.causeInfo;
  err.responseSnippet = params.responseSnippet;
  return err;
}

/**
 * Fuente de datos de seguridad que consume el monitor (rutas, alertas, resumen diario).
 * La implementan los backends remotos (RemoteSecurityService) y el borde local (EdgeSecurityService).
 */
export interface SecurityDataSource {
  isConfigured(): boolean;
  getStatus(): {
    targetId: string;
    targetLabel: string;
    configured: boolean;
    connection: { status: RemoteConnectionState; lastError: string | null } & Record<string, unknown>;
  } & Record<string, unknown>;
  checkConnection(origin?: 'startup' | 'manual'): Promise<RemoteConnectionCheckResult>;
  proxyGet(remotePath: string, queryParams?: QueryParams): Promise<SecurityResponse>;
  proxyMutate(method: 'POST' | 'DELETE', remotePath: string, body?: unknown): Promise<unknown>;
}

export class RemoteSecurityService implements SecurityDataSource {
  private lastState: RemoteConnectionState;
  private lastCheckedAt: string | null = null;
  private lastSuccessAt: string | null = null;
  private lastLatencyMs: number | null = null;
  private lastStatusCode: number | null = null;
  private lastError: string | null = null;
  private lastErrorKind: RemoteErrorKind | null = null;

  constructor(
    private readonly target: RemoteSecurityTargetConfig,
    private readonly logger: RemoteSecurityLogger = console,
  ) {
    this.lastState = this.isConfigured() ? 'checking' : 'unconfigured';
  }

  isConfigured(): boolean {
    return Boolean(this.target.apiUrl && this.target.monitorKey);
  }

  getStatus() {
    const configured = this.isConfigured();
    const apiUrl = this.target.apiUrl;
    const monitorKey = this.target.monitorKey;

    return {
      targetId: this.target.id,
      targetLabel: this.target.label,
      configured,
      apiUrlConfigured: Boolean(apiUrl),
      keyConfigured: Boolean(monitorKey),
      targetHost: apiUrl || null,
      connection: {
        status: configured ? this.lastState : ('unconfigured' as RemoteConnectionState),
        lastCheckedAt: this.lastCheckedAt,
        lastSuccessAt: this.lastSuccessAt,
        lastLatencyMs: this.lastLatencyMs,
        lastStatusCode: this.lastStatusCode,
        lastErrorKind: this.lastErrorKind,
        lastError: this.lastError,
      },
    };
  }

  async checkConnection(
    origin: 'startup' | 'manual' = 'startup',
  ): Promise<RemoteConnectionCheckResult> {
    const nowIso = new Date().toISOString();
    const apiUrl = this.target.apiUrl;
    const monitorKey = this.target.monitorKey;
    const tag = `[${this.target.label}]`;

    if (!this.isConfigured()) {
      const missing: string[] = [];
      if (!apiUrl) missing.push(this.target.apiUrlEnvVar);
      if (!monitorKey) missing.push(this.target.monitorKeyEnvVar);

      const message = `Faltan variables de entorno: ${missing.join(', ')}`;
      this.lastState = 'unconfigured';
      this.lastCheckedAt = nowIso;
      this.lastLatencyMs = null;
      this.lastStatusCode = null;
      this.lastErrorKind = 'NOT_CONFIGURED';
      this.lastError = message;

      this.logger.warn(
        [
          `${tag} CONEXION DESHABILITADA (${origin})`,
          `  - ${this.target.apiUrlEnvVar}: ${apiUrl ? `configurada (${apiUrl})` : 'NO configurada'}`,
          `  - ${this.target.monitorKeyEnvVar}: ${monitorKey ? `configurada (${monitorKey.length} caracteres)` : 'NO configurada'}`,
          `  - Detalle: Definí ${missing.join(' y ')} en .env o en las variables de entorno para conectar con el backend de ${this.target.label}.`,
        ].join('\n'),
      );

      return {
        ok: false,
        targetId: this.target.id,
        state: 'unconfigured',
        origin,
        targetUrl: apiUrl || null,
        statusCode: null,
        latencyMs: null,
        errorKind: 'NOT_CONFIGURED',
        message,
      };
    }

    this.logger.log(
      `${tag} Verificando conexión con backend (${origin}) en ${apiUrl}...`,
    );

    try {
      const res = await this.performGet('/security/access-logs', {
        page: 0,
        pageSize: 1,
        onlyPublic: 'true',
      });

      this.recordSuccess(res);

      const summary = res.payload?.summary;
      const summaryLine = summary
        ? `totalLogs=${res.payload?.total ?? '?'}, ipsPublicas24h=${summary.uniquePublicIps24h ?? '?'}, errores24h(4xx=${summary.errors4xx24h ?? '?'}, 5xx=${summary.errors5xx24h ?? '?'}), dbActivas=${summary.activeDbConnections ?? '?'}`
        : 'respuesta JSON válida recibida';

      this.logger.log(
        [
          `${tag} CONEXION EXITOSA con el backend de ${this.target.label} (${origin})`,
          `  - URL probada: ${res.targetUrl}`,
          `  - Respuesta: HTTP ${res.statusCode}${res.statusText ? ` ${res.statusText}` : ''} en ${res.latencyMs}ms`,
          `  - API Key: configurada (${monitorKey.length} caracteres)`,
          `  - Datos recibidos: ${summaryLine}`,
        ].join('\n'),
      );

      return {
        ok: true,
        targetId: this.target.id,
        state: 'connected',
        origin,
        targetUrl: res.targetUrl,
        statusCode: res.statusCode,
        latencyMs: res.latencyMs,
        errorKind: null,
        message: `Conectado exitosamente (HTTP ${res.statusCode} en ${res.latencyMs}ms)`,
      };
    } catch (err) {
      const detailed = err as DetailedRemoteError;
      this.recordFailure(detailed);
      this.logDetailedError(detailed, origin);

      return {
        ok: false,
        targetId: this.target.id,
        state: 'disconnected',
        origin,
        targetUrl: detailed.targetUrl || apiUrl || null,
        statusCode: detailed.statusCode ?? null,
        latencyMs: detailed.latencyMs ?? null,
        errorKind: detailed.errorKind || 'UNKNOWN_ERROR',
        message:
          detailed.message || `Error conectando con ${this.target.label}`,
      };
    }
  }

  /** POST/DELETE hacia el backend remoto (ej. bloqueo de IPs). */
  async proxyMutate(
    method: 'POST' | 'DELETE',
    remotePath: string,
    body?: unknown,
  ): Promise<unknown> {
    try {
      const res = await this.performGet(remotePath, {}, method, body);
      this.recordSuccess(res);
      this.logger.log(
        `[${this.target.label}] [OK] ${method} ${remotePath} -> HTTP ${res.statusCode} (${res.latencyMs}ms)`,
      );
      return res.payload;
    } catch (err) {
      this.logDetailedError(err as DetailedRemoteError, `${method} ${remotePath}`);
      throw err;
    }
  }

  async proxyGet(
    remotePath: string,
    queryParams: QueryParams = {},
  ): Promise<SecurityResponse> {
    const wasDisconnected = this.lastState === 'disconnected';
    const tag = `[${this.target.label}]`;

    try {
      const res = await this.performGet(remotePath, queryParams);
      this.recordSuccess(res);

      if (wasDisconnected) {
        this.logger.log(
          `${tag} CONEXION RESTABLECIDA con el backend (${res.targetUrl} -> HTTP ${res.statusCode} en ${res.latencyMs}ms)`,
        );
      } else {
        this.logger.log(
          `${tag} [OK] GET ${remotePath} -> HTTP ${res.statusCode} (${res.latencyMs}ms)`,
        );
      }

      return res.payload;
    } catch (err) {
      const detailed = err as DetailedRemoteError;
      this.recordFailure(detailed);
      this.logDetailedError(detailed, `GET ${remotePath}`);
      throw err;
    }
  }

  private recordSuccess(res: FetchMetaResult) {
    const nowIso = new Date().toISOString();
    this.lastState = 'connected';
    this.lastCheckedAt = nowIso;
    this.lastSuccessAt = nowIso;
    this.lastLatencyMs = res.latencyMs;
    this.lastStatusCode = res.statusCode;
    this.lastError = null;
    this.lastErrorKind = null;
  }

  private recordFailure(err: DetailedRemoteError) {
    this.lastState =
      err.errorKind === 'NOT_CONFIGURED' ? 'unconfigured' : 'disconnected';
    this.lastCheckedAt = new Date().toISOString();
    this.lastLatencyMs = Number.isFinite(err.latencyMs) ? err.latencyMs : null;
    this.lastStatusCode = Number.isFinite(err.statusCode) ? err.statusCode : null;
    this.lastErrorKind = err.errorKind || 'UNKNOWN_ERROR';
    this.lastError = err.message || 'Error desconocido';
  }

  private logDetailedError(err: DetailedRemoteError, context: string) {
    const apiUrl = this.target.apiUrl;
    const lines = [
      `[${this.target.label}] ERROR DE CONEXION (${context})`,
      `  - URL intentada: ${err.targetUrl || apiUrl || 'no configurada'}`,
      `  - Tipo de error: ${err.errorKind || 'UNKNOWN_ERROR'}${err.statusCode ? ` (HTTP ${err.statusCode})` : ''}`,
      `  - Tiempo transcurrido: ${Number.isFinite(err.latencyMs) ? `${err.latencyMs}ms` : 'N/A'}`,
      `  - Detalle técnico: ${err.message}`,
    ];

    if (err.causeInfo) {
      const causeParts = [
        err.causeInfo.code ? `code=${err.causeInfo.code}` : null,
        err.causeInfo.hostname ? `host=${err.causeInfo.hostname}` : null,
        err.causeInfo.address ? `ip=${err.causeInfo.address}` : null,
        err.causeInfo.port !== undefined ? `port=${err.causeInfo.port}` : null,
        err.causeInfo.message ? `msg="${err.causeInfo.message}"` : null,
      ].filter(Boolean);
      if (causeParts.length > 0) {
        lines.push(`  - Causa de red: ${causeParts.join(', ')}`);
      }
    }

    if (err.responseSnippet) {
      lines.push(`  - Respuesta del servidor: ${err.responseSnippet}`);
    }

    if (err.hint) {
      lines.push(`  - Diagnóstico sugerido: ${err.hint}`);
    }

    this.logger.error(lines.join('\n'));
  }

  private buildTargetUrl(
    remotePath: string,
    queryParams: QueryParams = {},
  ): string {
    const apiUrl = this.target.apiUrl;
    const normalizedPath = remotePath.startsWith('/')
      ? remotePath
      : `/${remotePath}`;
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        search.set(k, String(v));
      }
    }
    const qs = search.toString();
    const rawUrl = `${apiUrl}${normalizedPath}${qs ? `?${qs}` : ''}`;

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw createDetailedError({
        message: `${this.target.apiUrlEnvVar} tiene un formato inválido: "${apiUrl}"`,
        statusCode: 500,
        errorKind: 'INVALID_URL',
        targetUrl: rawUrl,
        latencyMs: 0,
        hint: `Configurá ${this.target.apiUrlEnvVar} con una URL completa válida incluyendo http:// o https:// (ej: https://api.ejemplo.com/api).`,
      });
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw createDetailedError({
        message: `${this.target.apiUrlEnvVar} usa un protocolo no soportado: "${parsed.protocol}"`,
        statusCode: 500,
        errorKind: 'INVALID_URL',
        targetUrl: rawUrl,
        latencyMs: 0,
        hint: `${this.target.apiUrlEnvVar} debe comenzar con http:// o https://.`,
      });
    }

    return parsed.toString();
  }

  private async performGet(
    remotePath: string,
    queryParams: QueryParams = {},
    method: 'GET' | 'POST' | 'DELETE' = 'GET',
    body?: unknown,
  ): Promise<FetchMetaResult> {
    const apiUrl = this.target.apiUrl;
    const monitorKey = this.target.monitorKey;

    if (!this.isConfigured()) {
      throw createDetailedError({
        message: `Falta configurar ${this.target.apiUrlEnvVar} y ${this.target.monitorKeyEnvVar} en el servidor de monitoreo.`,
        statusCode: 503,
        errorKind: 'NOT_CONFIGURED',
        targetUrl: apiUrl || '',
        latencyMs: 0,
        hint: `Definí ${this.target.apiUrlEnvVar} y ${this.target.monitorKeyEnvVar} en .env o en las variables de entorno.`,
      });
    }

    const url = this.buildTargetUrl(remotePath, queryParams);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const startedAt = Date.now();

    try {
      const response = await fetch(url, {
        method,
        headers: {
          Accept: 'application/json',
          'x-monitor-key': monitorKey,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
      });

      const latencyMs = Date.now() - startedAt;
      let rawText = '';
      let payload: SecurityResponse = {};
      let jsonValid = true;

      if (typeof response.text === 'function') {
        rawText = await response.text();
        if (rawText.trim()) {
          try {
            payload = JSON.parse(rawText);
          } catch {
            jsonValid = false;
          }
        }
      } else {
        payload = await response.json().catch(() => {
          jsonValid = false;
          return {};
        });
      }

      if (!response.ok) {
        const snippet = sanitizeSnippet(rawText);
        const serverMessage =
          payload && typeof payload.message === 'string' && payload.message.trim()
            ? payload.message.trim()
            : null;
        const message = serverMessage
          ? `${serverMessage} (HTTP ${response.status})`
          : `${this.target.label} API respondió HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;

        throw createDetailedError({
          message,
          statusCode: response.status,
          errorKind: 'HTTP_ERROR',
          targetUrl: url,
          latencyMs,
          hint: getHttpErrorHint(this.target, response.status),
          responseSnippet: serverMessage ? undefined : snippet,
        });
      }

      if (!jsonValid) {
        throw createDetailedError({
          message: `El backend de ${this.target.label} respondió HTTP ${response.status} pero el cuerpo no es JSON válido.`,
          statusCode: 502,
          errorKind: 'INVALID_JSON',
          targetUrl: url,
          latencyMs,
          hint: `${this.target.apiUrlEnvVar} probablemente apunta a una página HTML o proxy incorrecto en lugar del backend API.`,
          responseSnippet: sanitizeSnippet(rawText),
        });
      }

      return {
        payload,
        statusCode: response.status,
        statusText: response.statusText || '',
        latencyMs,
        targetUrl: url,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;

      if (err && typeof err === 'object' && 'errorKind' in err) {
        throw err;
      }

      if (errorDetails(err).name === 'AbortError') {
        throw createDetailedError({
          message: `Timeout consultando el backend de ${this.target.label} (${REQUEST_TIMEOUT_MS / 1000}s).`,
          statusCode: 504,
          errorKind: 'TIMEOUT',
          targetUrl: url,
          latencyMs,
          hint: `El backend no respondió dentro de ${REQUEST_TIMEOUT_MS}ms. Verificá si está sobrecargado, caído o bloqueado por firewall.`,
        });
      }

      const causeInfo = extractNetworkCause(err);
      const causeSuffix = causeInfo?.code
        ? ` [${causeInfo.code}${causeInfo.address ? ` ${causeInfo.address}` : ''}${causeInfo.port !== undefined ? `:${causeInfo.port}` : ''}]`
        : '';

      throw createDetailedError({
        message: `Error de red conectando con ${this.target.label}: ${errorMessage(err, 'Fallo de conexión')}${causeSuffix}`,
        statusCode: 502,
        errorKind: 'NETWORK_ERROR',
        targetUrl: url,
        latencyMs,
        hint: getNetworkHint(this.target, causeInfo?.code),
        causeInfo,
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
