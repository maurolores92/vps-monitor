import { envConfig } from '../config/env';
import {
  signMonitorToken,
  verifyMonitorToken,
  verifySuperAdminCredentials,
} from './auth.service';

describe('monitor auth.service', () => {
  const originalUser = envConfig.adminUser;
  const originalPass = envConfig.adminPassword;
  const originalHash = envConfig.adminPasswordHash;

  afterEach(() => {
    envConfig.adminUser = originalUser;
    envConfig.adminPassword = originalPass;
    envConfig.adminPasswordHash = originalHash;
  });

  it('returns NOT_CONFIGURED when no password or hash is set', async () => {
    envConfig.adminUser = 'superadmin';
    envConfig.adminPassword = '';
    envConfig.adminPasswordHash = '';

    await expect(
      verifySuperAdminCredentials('superadmin', 'anything'),
    ).resolves.toEqual({ valid: false, reason: 'NOT_CONFIGURED' });
  });

  it('validates configured plain password (case-insensitive user) and issues JWT', async () => {
    envConfig.adminUser = 'superadmin';
    envConfig.adminPassword = 'clave-solo-para-tests';
    envConfig.adminPasswordHash = '';

    await expect(
      verifySuperAdminCredentials('SuperAdmin', 'clave-solo-para-tests'),
    ).resolves.toEqual({ valid: true });

    await expect(
      verifySuperAdminCredentials('superadmin', 'WrongPass'),
    ).resolves.toEqual({ valid: false, reason: 'INVALID_PASSWORD' });

    // Hash mutilado por la interpolación de `$` (Coolify/compose): se ignora y vale la clave plana
    envConfig.adminPasswordHash = '2b0abc';
    await expect(
      verifySuperAdminCredentials('superadmin', 'clave-solo-para-tests'),
    ).resolves.toEqual({ valid: true });

    const token = signMonitorToken('superadmin');
    expect(verifyMonitorToken(token)).toMatchObject({
      username: 'superadmin',
      role: 'superadmin',
    });
  });
});
