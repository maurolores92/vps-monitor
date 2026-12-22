import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RemoteAuthDetector } from './remote-auth-detector';

const options = { allowedCountries: ['AR'], permissionDenyThreshold: 3 };
const at = (min: number) => new Date(Date.UTC(2026, 11, 5, 12, min)).toISOString();

describe('RemoteAuthDetector', () => {
  let tmpDir: string;
  let detector: RemoteAuthDetector;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-auth-'));
    detector = new RemoteAuthDetector(tmpDir);
  });

  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  it('alerts on a successful login right after several failures from the same IP', () => {
    const logs = [
      { id: 1, eventType: 'LOGIN_FAILED', ipAddress: '45.1.1.1', createdAt: at(0) },
      { id: 2, eventType: 'LOGIN_FAILED', ipAddress: '45.1.1.1', createdAt: at(1) },
      { id: 3, eventType: 'USER_NOT_FOUND', ipAddress: '45.1.1.1', createdAt: at(2) },
      { id: 4, eventType: 'LOGIN_SUCCESS', ipAddress: '45.1.1.1', usernameAttempted: 'juan', countryCode: 'AR', createdAt: at(3) },
    ];

    const alerts = detector.evaluate('tienda', 'Tienda', logs, options);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'critical', ip: '45.1.1.1' });
    expect(alerts[0].title).toContain('3 intentos fallidos');
  });

  it('treats Turnos SESSION_FORCED_TAKEOVER as a successful login (role read from details)', () => {
    const logs = [
      { id: 1, eventType: 'LOGIN_FAILED', ipAddress: '45.2.2.2', createdAt: at(0) },
      { id: 2, eventType: 'LOGIN_FAILED', ipAddress: '45.2.2.2', createdAt: at(1) },
      { id: 3, eventType: 'LOGIN_FAILED', ipAddress: '45.2.2.2', createdAt: at(2) },
      {
        id: 4,
        eventType: 'SESSION_FORCED_TAKEOVER',
        ipAddress: '45.2.2.2',
        usernameAttempted: 'martin',
        countryCode: 'AR',
        details: JSON.stringify({ message: 'SESSION_FORCED_TAKEOVER', role: 'admin' }),
        createdAt: at(3),
      },
    ];

    const alerts = detector.evaluate('turnos', 'Turnos', logs, options);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ severity: 'critical', ip: '45.2.2.2' });
  });

  it('alerts on a successful login from a country outside the allowed list', () => {
    const logs = [
      { id: 1, eventType: 'LOGIN_SUCCESS', ipAddress: '5.5.5.5', usernameAttempted: 'ana', countryCode: 'RU', createdAt: at(0) },
    ];

    const alerts = detector.evaluate('tienda', 'Tienda', logs, options);

    expect(alerts.map((a) => a.key)).toEqual(['login-foreign:tienda:ana:RU']);
  });

  it('learns the first admin IP silently and alerts on a new one (persisted across restarts)', () => {
    const details = JSON.stringify({ role: 'superadmin' });
    detector.evaluate('tienda', 'Tienda', [
      { id: 1, eventType: 'LOGIN_SUCCESS', ipAddress: '181.1.1.1', usernameAttempted: 'root', countryCode: 'AR', details },
    ], options);
    const restarted = new RemoteAuthDetector(tmpDir);

    const alerts = restarted.evaluate('tienda', 'Tienda', [
      { id: 2, eventType: 'LOGIN_SUCCESS', ipAddress: '181.1.1.1', usernameAttempted: 'root', countryCode: 'AR', details },
      { id: 3, eventType: 'LOGIN_SUCCESS', ipAddress: '190.2.2.2', usernameAttempted: 'root', countryCode: 'AR', details },
    ], options);

    expect(alerts).toHaveLength(1);
    expect(alerts[0].key).toBe('admin-new-ip:tienda:root:190.2.2.2');
  });

  it('does not treat non-admin users as privileged', () => {
    detector.evaluate('tienda', 'Tienda', [
      { id: 1, eventType: 'LOGIN_SUCCESS', ipAddress: '1.1.1.1', usernameAttempted: 'tecnico', countryCode: 'AR', details: '{"role":"technician"}' },
    ], options);

    const alerts = detector.evaluate('tienda', 'Tienda', [
      { id: 2, eventType: 'LOGIN_SUCCESS', ipAddress: '2.2.2.2', usernameAttempted: 'tecnico', countryCode: 'AR', details: '{"role":"technician"}' },
    ], options);

    expect(alerts).toHaveLength(0);
  });

  it('alerts on bursts of PERMISSION_WOULD_DENY for the same user', () => {
    const logs = [1, 2, 3].map((id) => ({
      id,
      eventType: 'PERMISSION_WOULD_DENY',
      usernameAttempted: 'pedro',
      ipAddress: '1.2.3.4',
      path: '/api/users',
      createdAt: at(id),
    }));

    const alerts = detector.evaluate('tienda', 'Tienda', logs, options);

    expect(alerts).toHaveLength(1);
    expect(alerts[0].key).toBe('permission-deny-burst:tienda:pedro');
  });

  it('alerts on bursts of Turnos PERMISSION_DENIED for the same user', () => {
    const logs = [1, 2, 3].map((id) => ({
      id,
      eventType: 'PERMISSION_DENIED',
      usernameAttempted: 'lucia',
      ipAddress: '1.2.3.5',
      method: 'DELETE',
      path: '/api/documents/9',
      createdAt: at(id),
    }));

    const alerts = detector.evaluate('turnos', 'Turnos', logs, options);

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ key: 'permission-deny-burst:turnos:lucia', severity: 'warning' });
  });

  it('never processes the same log id twice', () => {
    const logs = [{ id: 1, eventType: 'LOGIN_SUCCESS', ipAddress: '5.5.5.5', usernameAttempted: 'ana', countryCode: 'RU' }];
    detector.evaluate('tienda', 'Tienda', logs, options);

    const second = detector.evaluate('tienda', 'Tienda', [...logs, ...logs], options);

    expect(second).toHaveLength(0);
  });
});
