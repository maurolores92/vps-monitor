import {
  assess4xxBurstThreat,
  assessCountryAlertThreat,
  classifySecurityHit,
  isCloudOrHostingIsp,
  isCriticalAppPath,
} from './security-threat.util';

describe('security-threat.util', () => {
  it('flags active SQLi, Path Traversal, RCE, and sensitive credential probes for immediate alerts', () => {
    const sqli = classifySecurityHit({
      path: '/api/orders?id=1%27%20UNION%20SELECT%20*',
      statusCode: 500,
    });
    expect(sqli.dangerous).toBe(true);
    expect(sqli.immediateAlert).toBe(true);
    expect(sqli.reasons).toContain('Posible intento de SQL Injection');

    const traversal = classifySecurityHit({
      path: '/api/files/../../etc/passwd',
      statusCode: 404,
    });
    expect(traversal.immediateAlert).toBe(true);
    expect(traversal.reasons).toContain('Intento de Path Traversal / lectura de archivos');

    const envProbe = classifySecurityHit({
      path: '/.env',
      statusCode: 404,
    });
    expect(envProbe.immediateAlert).toBe(true);

    // Single generic WordPress 404 is marked dangerous for bursts, without triggering immediate panic alone
    const wp404 = classifySecurityHit({
      path: '/wp-login.php',
      statusCode: 404,
    });
    expect(wp404.dangerous).toBe(true);
    expect(wp404.immediateAlert).toBe(false);
  });

  it('elevates foreign login success to critical danger and marks passive foreign 404 bots as low risk', () => {
    const foreignLogin = assessCountryAlertThreat({
      loginSuccessCount: 1,
      loginFailedCount: 0,
      serverErrorCount: 0,
      apiRejectedCount: 0,
      ispOrg: 'DigitalOcean, LLC',
    });
    expect(foreignLogin.level).toBe('critical');
    expect(foreignLogin.dangerous).toBe(true);
    expect(foreignLogin.reasons[0]).toContain('EXITOSO');

    const passiveBot = assessCountryAlertThreat({
      loginSuccessCount: 0,
      loginFailedCount: 0,
      serverErrorCount: 0,
      apiRejectedCount: 0,
      clientErrorCount: 1,
      ispOrg: 'Amazon.com, Inc.',
    });
    expect(passiveBot.level).toBe('low');
    expect(passiveBot.dangerous).toBe(false);
    expect(passiveBot.reasons[0]).toContain('Riesgo bajo');
  });

  it('identifies dangerous 4xx bursts vs harmless 404 crawls and detects critical routes/cloud ISPs', () => {
    const dangerousBurst = assess4xxBurstThreat({
      paths: ['/wp-login.php', '/api/users'],
      codes: [404, 403],
      countryCode: 'DE',
      allowedCountries: ['AR'],
      ispOrg: 'Hetzner Online GmbH',
    });
    expect(dangerousBurst.level).toBe('critical');
    expect(dangerousBurst.dangerous).toBe(true);

    const lowBurst = assess4xxBurstThreat({
      paths: ['/pagina-inexistente', '/otra-ruta'],
      codes: [404],
      countryCode: 'US',
      allowedCountries: ['AR'],
      ispOrg: 'Amazon.com, Inc.',
    });
    expect(lowBurst.level).toBe('low');
    expect(lowBurst.dangerous).toBe(false);

    expect(isCloudOrHostingIsp('AS14061 DigitalOcean, LLC')).toBe(true);
    expect(isCloudOrHostingIsp('AS7303 Telecom Argentina S.A.')).toBe(false);
    expect(isCriticalAppPath('/api/auth/login')).toBe(true);
    expect(isCriticalAppPath('/api/images/models/1.png')).toBe(false);
  });
});
