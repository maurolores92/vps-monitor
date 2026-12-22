import net from 'node:net';
import { isCloudflareIp } from './cloudflare-ip-ranges';

const normalizeIp = (raw: string): string => {
  const ip = String(raw || '').trim();
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
};

interface ClientIpSource {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

const splitHeader = (raw: string | string[] | undefined): string[] =>
  (Array.isArray(raw) ? raw : [raw || ''])
    .flatMap((value) => String(value).split(','))
    .map((value) => normalizeIp(value))
    .filter(Boolean);

const isInternalIp = (ip: string): boolean => {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  const lower = ip.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
};

/**
 * IP real del cliente sin confiar en headers que el propio cliente puede inventar
 * (si no, cualquiera saltearía MONITOR_ALLOWED_IPS mandando `cf-connecting-ip` falso).
 *
 * Recorre `X-Forwarded-For` + la IP de la conexión desde el final (lo que agregaron Traefik y la
 * red Docker) salteando IPs internas. El primer salto público es quien llegó al servidor: si es un
 * nodo de Cloudflare se usa `cf-connecting-ip`; si no, ese salto ES el cliente.
 */
export const resolveClientIp = (req: ClientIpSource): string => {
  const peer = req.socket?.remoteAddress ?? req.ip;
  const chain = [...splitHeader(req.headers['x-forwarded-for']), ...(peer ? [normalizeIp(peer)] : [])];

  for (let i = chain.length - 1; i >= 0; i--) {
    const hop = chain[i];
    if (!net.isIP(hop) || isInternalIp(hop)) continue;
    if (!isCloudflareIp(hop)) return hop;
    const cf = splitHeader(req.headers['cf-connecting-ip']).find((ip) => net.isIP(ip));
    if (cf) return cf;
    const previous = chain
      .slice(0, i)
      .reverse()
      .find((ip) => net.isIP(ip) && !isInternalIp(ip));
    return previous || hop;
  }

  // Solo saltos internos (acceso desde la red Docker/VPS): la IP de la conexión.
  return chain[chain.length - 1] || 'desconocida';
};

const ipv4ToInt = (ip: string) =>
  ip.split('.').reduce((acc, octet) => (acc << 8) + Number(octet), 0) >>> 0;

const matchesRule = (ip: string, rule: string): boolean => {
  if (!rule.includes('/')) return normalizeIp(rule) === ip;
  const [base, bitsRaw] = rule.split('/');
  const bits = Number(bitsRaw);
  if (!net.isIPv4(ip) || !net.isIPv4(base) || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
};

/** Lista vacía = sin restricción. Admite IPs exactas y CIDR IPv4. */
export const isIpAllowed = (rawIp: string, allowList: string[]): boolean => {
  if (allowList.length === 0) return true;
  const ip = normalizeIp(rawIp);
  return allowList.some((rule) => matchesRule(ip, rule));
};
