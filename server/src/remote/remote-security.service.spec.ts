import {
  RemoteSecurityLogger,
  RemoteSecurityService,
} from './remote-security.service';

function createMockLogger(): RemoteSecurityLogger & {
  logs: string[];
  warns: string[];
  errors: string[];
} {
  const logs: string[] = [];
  const warns: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    warns,
    errors,
    log: (msg: string) => logs.push(msg),
    warn: (msg: string) => warns.push(msg),
    error: (msg: string) => errors.push(msg),
  };
}

describe('RemoteSecurityService', () => {
  const target = {
    id: 'tienda',
    label: 'Tienda Online',
    apiUrl: '',
    monitorKey: '',
    apiUrlEnvVar: 'TIENDA_API_URL',
    monitorKeyEnvVar: 'TIENDA_MONITOR_KEY',
  };
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('logs detailed warning when env vars are missing', async () => {
    target.apiUrl = '';
    target.monitorKey = '';

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    const result = await service.checkConnection('startup');

    expect(result).toMatchObject({
      ok: false,
      state: 'unconfigured',
      errorKind: 'NOT_CONFIGURED',
    });
    expect(logger.warns).toHaveLength(1);
    expect(logger.warns[0]).toContain('CONEXION DESHABILITADA');
    expect(logger.warns[0]).toContain('TIENDA_API_URL: NO configurada');
    expect(logger.warns[0]).toContain('TIENDA_MONITOR_KEY: NO configurada');
    expect(service.getStatus().connection.status).toBe('unconfigured');
  });

  it('logs detailed success message when Tienda backend responds 200 JSON', async () => {
    target.apiUrl = 'https://api.example.com/api';
    target.monitorKey = 'super-secret-bridge-key';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          total: 42,
          data: [],
          summary: {
            uniquePublicIps24h: 7,
            errors4xx24h: 3,
            errors5xx24h: 0,
            activeDbConnections: 2,
          },
        }),
    } as Response);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    const result = await service.checkConnection('startup');

    expect(result).toMatchObject({
      ok: true,
      state: 'connected',
      statusCode: 200,
      errorKind: null,
    });
    expect(logger.logs.some((l) => l.includes('CONEXION EXITOSA'))).toBe(true);
    const successLog = logger.logs.find((l) => l.includes('CONEXION EXITOSA'))!;
    expect(successLog).toContain(
      'https://api.example.com/api/security/access-logs?page=0&pageSize=1&onlyPublic=true',
    );
    expect(successLog).toContain('HTTP 200 OK');
    expect(successLog).toContain('totalLogs=42');
    expect(successLog).not.toContain('super-secret-bridge-key');
    expect(service.getStatus().connection).toMatchObject({
      status: 'connected',
      lastStatusCode: 200,
      lastError: null,
    });
  });

  it('logs detailed HTTP 401 error with key mismatch hint', async () => {
    target.apiUrl = 'https://api.example.com/api';
    target.monitorKey = 'wrong-key';

    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => JSON.stringify({ message: 'Invalid monitor key' }),
    } as Response);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    const result = await service.checkConnection('startup');

    expect(result).toMatchObject({
      ok: false,
      state: 'disconnected',
      statusCode: 401,
      errorKind: 'HTTP_ERROR',
    });
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]).toContain('ERROR DE CONEXION');
    expect(logger.errors[0]).toContain('HTTP_ERROR (HTTP 401)');
    expect(logger.errors[0]).toContain('Invalid monitor key');
    expect(logger.errors[0]).toContain('MONITOR_BRIDGE_KEY');
  });

  it('logs detailed network cause (e.g. ECONNREFUSED) when fetch fails', async () => {
    target.apiUrl = 'http://127.0.0.1:4000/api';
    target.monitorKey = 'valid-key';

    const cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:4000'), {
      code: 'ECONNREFUSED',
      address: '127.0.0.1',
      port: 4000,
    });
    const fetchErr = Object.assign(new TypeError('fetch failed'), { cause });

    global.fetch = jest.fn().mockRejectedValue(fetchErr);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    const result = await service.checkConnection('startup');

    expect(result).toMatchObject({
      ok: false,
      state: 'disconnected',
      statusCode: 502,
      errorKind: 'NETWORK_ERROR',
    });
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]).toContain('NETWORK_ERROR');
    expect(logger.errors[0]).toContain('code=ECONNREFUSED');
    expect(logger.errors[0]).toContain('ip=127.0.0.1');
    expect(logger.errors[0]).toContain('port=4000');
    expect(logger.errors[0]).toContain('rechazó la conexión');
  });

  it('logs TIMEOUT error when request aborts', async () => {
    target.apiUrl = 'https://api.example.com/api';
    target.monitorKey = 'valid-key';

    const abortErr = Object.assign(new Error('The operation was aborted'), {
      name: 'AbortError',
    });
    global.fetch = jest.fn().mockRejectedValue(abortErr);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    await expect(service.proxyGet('/security/ip-summary')).rejects.toMatchObject({
      statusCode: 504,
      errorKind: 'TIMEOUT',
    });
    expect(logger.errors).toHaveLength(1);
    expect(logger.errors[0]).toContain('TIMEOUT (HTTP 504)');
  });

  it('logs INVALID_JSON error when backend returns HTML instead of JSON', async () => {
    target.apiUrl = 'https://example.com';
    target.monitorKey = 'valid-key';

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => '<!doctype html><html><body>Tienda App</body></html>',
    } as Response);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    const result = await service.checkConnection('manual');

    expect(result).toMatchObject({
      ok: false,
      state: 'disconnected',
      statusCode: 502,
      errorKind: 'INVALID_JSON',
    });
    expect(logger.errors[0]).toContain('INVALID_JSON');
    expect(logger.errors[0]).toContain('<!doctype html>');
  });

  it('logs recovery when proxyGet succeeds after a previous failure', async () => {
    target.apiUrl = 'https://api.example.com/api';
    target.monitorKey = 'valid-key';

    global.fetch = jest
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => JSON.stringify({ data: [{ ipAddress: '1.2.3.4' }] }),
      } as Response);

    const logger = createMockLogger();
    const service = new RemoteSecurityService(target, logger);

    await service.checkConnection('startup');
    expect(service.getStatus().connection.status).toBe('disconnected');

    const payload = await service.proxyGet('/security/ip-summary', {
      onlyPublic: 'true',
    });
    expect(payload).toEqual({ data: [{ ipAddress: '1.2.3.4' }] });
    expect(service.getStatus().connection.status).toBe('connected');
    expect(
      logger.logs.some((l) => l.includes('CONEXION RESTABLECIDA')),
    ).toBe(true);
  });

  it('supports independent target configuration for Turnos', async () => {

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({ total: 5, data: [], summary: {} }),
    } as Response);

    const logger = createMockLogger();
    const turnosService = new RemoteSecurityService(
      {
        id: 'turnos',
        label: 'Turnos',
        apiUrlEnvVar: 'TURNOS_API_URL',
        monitorKeyEnvVar: 'TURNOS_MONITOR_KEY',
        apiUrl: 'https://api-turnos.example.com/api',
        monitorKey: 'turnos-secret-key',
      },
      logger,
    );

    const result = await turnosService.checkConnection('startup');

    expect(result).toMatchObject({
      ok: true,
      targetId: 'turnos',
      state: 'connected',
      statusCode: 200,
    });
    expect(logger.logs.some((l) => l.includes('[Turnos] CONEXION EXITOSA'))).toBe(
      true,
    );
    expect(turnosService.getStatus()).toMatchObject({
      targetId: 'turnos',
      targetLabel: 'Turnos',
      configured: true,
      targetHost: 'https://api-turnos.example.com/api',
    });
  });
});
