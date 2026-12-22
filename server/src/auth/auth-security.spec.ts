import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIpAllowed, resolveClientIp } from './client-ip.util';
import { SessionRevocationStore } from './session-revocation.store';
import { base32Decode, base32Encode, generateTotp, verifyTotp } from './totp.util';

describe('TOTP', () => {
  // Vector oficial RFC 6238 (SHA-1, secreto "12345678901234567890", T=59s)
  const rfcSecret = base32Encode(Buffer.from('12345678901234567890'));

  it('matches the RFC 6238 test vector', () => {
    expect(generateTotp(rfcSecret, 59_000)).toBe('287082');
  });

  it('accepts the current code and ±30s drift, rejects others', () => {
    const now = 1_700_000_000_000;
    const code = generateTotp(rfcSecret, now);

    expect(verifyTotp(rfcSecret, code, now)).toBe(true);
    expect(verifyTotp(rfcSecret, code, now + 30_000)).toBe(true);
    expect(verifyTotp(rfcSecret, code, now + 120_000)).toBe(false);
    expect(verifyTotp(rfcSecret, 'abc', now)).toBe(false);
  });

  it('round-trips base32', () => {
    const buf = Buffer.from('hola monitor');
    expect(base32Decode(base32Encode(buf)).toString()).toBe('hola monitor');
  });
});

describe('client IP utils', () => {
  it('prefers cf-connecting-ip (behind Cloudflare) and falls back to the Express-resolved IP', () => {
    expect(resolveClientIp({ headers: { 'cf-connecting-ip': '181.1.2.3' }, ip: '172.68.0.9' })).toBe('181.1.2.3');
    expect(resolveClientIp({ headers: {}, ip: '::ffff:10.0.0.5' })).toBe('10.0.0.5');
    expect(resolveClientIp({ headers: {} })).toBe('desconocida');
  });

  it('no acepta cf-connecting-ip inventado si el pedido no viene de Cloudflare (no saltea MONITOR_ALLOWED_IPS)', () => {
    // Traefik agrega la IP real (190.50.10.5) al final de X-Forwarded-For
    const spoofed = {
      headers: { 'cf-connecting-ip': '181.10.20.30', 'x-forwarded-for': '181.10.20.30, 190.50.10.5' },
      ip: '190.50.10.5',
      socket: { remoteAddress: '::ffff:10.0.1.7' },
    };
    expect(resolveClientIp(spoofed)).toBe('190.50.10.5');
    expect(isIpAllowed(resolveClientIp(spoofed), ['181.10.20.30'])).toBe(false);
  });

  it('con Cloudflare real usa cf-connecting-ip (también en el handshake de socket.io)', () => {
    expect(
      resolveClientIp({
        headers: { 'cf-connecting-ip': '181.10.20.30', 'x-forwarded-for': '181.10.20.30, 172.70.10.20' },
        ip: '10.0.1.7',
      }),
    ).toBe('181.10.20.30');
  });

  it('supports exact IPs and IPv4 CIDR ranges; empty list allows all', () => {
    expect(isIpAllowed('190.10.20.30', ['190.10.0.0/16'])).toBe(true);
    expect(isIpAllowed('190.11.20.30', ['190.10.0.0/16'])).toBe(false);
    expect(isIpAllowed('::ffff:8.8.8.8', ['8.8.8.8'])).toBe(true);
    expect(isIpAllowed('1.1.1.1', [])).toBe(true);
  });
});

describe('Monitor access security', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-access-'));
  });

  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('revokes tokens issued before revokeAll, also after restart', () => {
    const store = new SessionRevocationStore(tmpDir);
    expect(store.isTokenRevoked(100)).toBe(false);

    store.revokeAll(200_000);
    const reloaded = new SessionRevocationStore(tmpDir);

    expect(reloaded.isTokenRevoked(199)).toBe(true);
    expect(reloaded.isTokenRevoked(200)).toBe(false);
  });
});
