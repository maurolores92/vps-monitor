import tls from 'node:tls';
import { errorDetails, errorMessage } from '../shared/errors';

export interface DomainHttpCheckResult {
  domain: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  error: string | null;
}

export interface DomainCertCheckResult {
  domain: string;
  ok: boolean;
  validTo: string | null;
  daysLeft: number | null;
  error: string | null;
}

export interface DomainChecker {
  checkHttp(domain: string): Promise<DomainHttpCheckResult>;
  checkCert(domain: string): Promise<DomainCertCheckResult>;
}

const HTTP_TIMEOUT_MS = 8000;
const TLS_TIMEOUT_MS = 8000;

/** Solo hostnames públicos razonables (descarta localhost, IPs, wildcards, nombres internos sin punto). */
export function isCheckableDomain(raw: string): boolean {
  const d = String(raw || '').trim().toLowerCase();
  if (!d || d.includes('*') || d.includes('/') || d.includes(' ')) return false;
  if (!d.includes('.')) return false;
  if (d === 'localhost' || d.endsWith('.localhost') || d.endsWith('.local') || d.endsWith('.internal')) {
    return false;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(d)) return false;
  // Dominios automáticos de Coolify (<uuid>.<ip>.sslip.io) y similares: usan certificado
  // autofirmado de Traefik y no son sitios públicos reales.
  if (/(^|\.)(sslip\.io|nip\.io|traefik\.me)$/.test(d)) return false;
  return /^[a-z0-9.-]+$/.test(d);
}

/**
 * Considera "caído" solo lo que un usuario vería como roto: timeout, error de red/TLS o 5xx
 * (502/503/504 de Traefik cuando el backend no responde). 3xx/4xx = el servicio responde.
 */
export function isHttpFailure(statusCode: number | null): boolean {
  return statusCode === null || statusCode >= 500;
}

export class NodeDomainChecker implements DomainChecker {
  async checkHttp(domain: string): Promise<DomainHttpCheckResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    const startedAt = Date.now();
    try {
      const res = await fetch(`https://${domain}/`, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'VPS-Monitor/1.0 (uptime-check)' },
      });
      // No necesitamos el cuerpo
      res.body?.cancel().catch(() => undefined);
      return {
        domain,
        ok: !isHttpFailure(res.status),
        statusCode: res.status,
        latencyMs: Date.now() - startedAt,
        error: null,
      };
    } catch (err) {
      const { name, cause: rawCause } = errorDetails(err);
      const { code, message } = errorDetails(rawCause);
      const cause = code || message;
      return {
        domain,
        ok: false,
        statusCode: null,
        latencyMs: Date.now() - startedAt,
        error:
          name === 'AbortError'
            ? `Timeout (${HTTP_TIMEOUT_MS / 1000}s)`
            : `${errorMessage(err, 'Error de red')}${cause ? ` [${cause}]` : ''}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  checkCert(domain: string): Promise<DomainCertCheckResult> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: DomainCertCheckResult) => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          /* noop */
        }
        resolve(result);
      };

      const socket = tls.connect({
        host: domain,
        port: 443,
        servername: domain,
        // Leemos el certificado aunque sea inválido para poder informar el motivo exacto
        rejectUnauthorized: false,
        timeout: TLS_TIMEOUT_MS,
      });

      socket.once('secureConnect', () => {
        const cert = socket.getPeerCertificate();
        const validTo = cert?.valid_to ? new Date(cert.valid_to) : null;
        const daysLeft =
          validTo && Number.isFinite(validTo.getTime())
            ? Math.floor((validTo.getTime() - Date.now()) / 86_400_000)
            : null;
        const authError = socket.authorized ? null : String(socket.authorizationError || 'Certificado no confiable');
        finish({
          domain,
          ok: socket.authorized && daysLeft !== null && daysLeft >= 0,
          validTo: validTo ? validTo.toISOString() : null,
          daysLeft,
          error: authError,
        });
      });
      socket.once('timeout', () =>
        finish({ domain, ok: false, validTo: null, daysLeft: null, error: `Timeout TLS (${TLS_TIMEOUT_MS / 1000}s)` }),
      );
      socket.once('error', (err: NodeJS.ErrnoException) =>
        finish({ domain, ok: false, validTo: null, daysLeft: null, error: err.code || err.message || 'Error TLS' }),
      );
    });
  }
}
