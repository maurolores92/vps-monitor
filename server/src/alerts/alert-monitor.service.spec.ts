import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MonitorSnapshotDto } from '../docker/docker-stats.util';
import { AlertMonitorService } from './alert-monitor.service';
import { mockOf } from '../testing/mock-of';
import type { QueryParams } from '../remote/security-records';
import type { SecurityDataSource } from '../remote/remote-security.service';
import type { DbMonitorService } from '../db/db-monitor.service';
import type { WhatsappService } from '../whatsapp/whatsapp.service';

function makeSnapshot(overrides: {
  cpuPercentTotal?: number;
  ramPercentContainers?: number;
  containers?: Array<{
    name: string;
    project?: string;
    state?: string;
    health?: string | null;
    cpuPercent?: number;
    ramUsedMb?: number;
  }>;
}): MonitorSnapshotDto {
  const containers = (overrides.containers || []).map((c, idx) => ({
    id: `id-${idx}`,
    shortId: `short-${idx}`,
    name: c.name,
    displayName: c.name,
    image: 'node:24-alpine',
    project: c.project || 'Tienda Online',
    state: c.state || 'running',
    status: c.state === 'exited' ? 'Exited (1)' : 'Up 10m',
    health: c.health !== undefined ? c.health : 'healthy',
    createdAt: 1000,
    cpuPercent: c.cpuPercent ?? 5,
    ramUsedMb: c.ramUsedMb ?? 128,
    ramLimitMb: 4096,
    ramPercent: 3,
    netRxMb: 1,
    netTxMb: 1,
    blockReadMb: 0,
    blockWriteMb: 0,
    pids: 5,
  }));

  return {
    timestamp: new Date().toISOString(),
    host: {
      hostname: 'vps-prod',
      osName: 'Ubuntu',
      dockerVersion: '27.0',
      mode: 'docker',
      cpuCount: 2,
      cpuPercentTotal: overrides.cpuPercentTotal ?? 20,
      loadAvg1m: 0.5,
      ramTotalMb: 8192,
      ramUsedContainersMb: 2048,
      ramPercentContainers: overrides.ramPercentContainers ?? 25,
      containersTotal: containers.length,
      containersRunning: containers.filter((c) => c.state === 'running').length,
      containersStopped: containers.filter((c) => c.state !== 'running').length,
      uptimeSec: 1000,
    },
    containers,
  };
}

describe('AlertMonitorService', () => {
  let tmpDir: string;
  let sentMessages: string[];
  let mockWhatsapp: WhatsappService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-alerts-'));
    // El disco real de la máquina de tests no debe disparar alertas de disco lleno
    jest.spyOn(fs, 'statfsSync').mockImplementation(() => {
      throw new Error('statfs deshabilitado en tests');
    });
    sentMessages = [];
    mockWhatsapp = mockOf<WhatsappService>({
      getConfig: () => ({
        alertsEnabled: true,
        selectedGroupId: '120363000@g.us',
        selectedGroupName: 'Alertas VPS',
        updatedAt: null,
      }),
      getStatus: () => ({ status: 'connected' }),
      sendAlertMessage: jest.fn(async (msg: string) => {
        sentMessages.push(msg);
      }),
    });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  it('alerts on container down and recovery, and ignores buildx containers', async () => {
    const service = new AlertMonitorService(mockWhatsapp, [], tmpDir);

    await service.evaluateSnapshot(
      makeSnapshot({
        containers: [
          { name: 'api-prod', project: 'Tienda Online', state: 'running' },
          { name: 'buildx_buildkit_coolify', project: 'Servidor', state: 'running' },
        ],
      }),
      1000,
    );
    expect(sentMessages).toHaveLength(0);

    await service.evaluateSnapshot(
      makeSnapshot({
        containers: [
          { name: 'api-prod', project: 'Tienda Online', state: 'exited' },
          { name: 'buildx_buildkit_coolify', project: 'Servidor', state: 'exited' },
        ],
      }),
      5000,
    );
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('Contenedor detenido');
    expect(sentMessages[0]).toContain('api-prod');

    await service.evaluateSnapshot(
      makeSnapshot({
        containers: [
          { name: 'api-prod', project: 'Tienda Online', state: 'running' },
        ],
      }),
      9000,
    );
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[1]).toContain('Contenedor recuperado');
  });

  it('treats a Coolify redeploy (new timestamped container) as healthy, not as a crash', async () => {
    const service = new AlertMonitorService(mockWhatsapp, [], tmpDir);
    const oldName = 'front-abcd123469ca9c527db8a43f-20261204T123322';
    const newName = 'front-abcd123469ca9c527db8a43f-20261205T090000';

    await service.evaluateSnapshot(makeSnapshot({ containers: [{ name: oldName }] }), 1000);
    // Durante el redeploy conviven el viejo (detenido) y el nuevo (corriendo)
    await service.evaluateSnapshot(
      makeSnapshot({
        containers: [
          { name: oldName, state: 'exited' },
          { name: newName, state: 'running' },
        ],
      }),
      5000,
    );
    // Y luego el viejo desaparece
    await service.evaluateSnapshot(makeSnapshot({ containers: [{ name: newName }] }), 9000);

    expect(sentMessages).toHaveLength(0);
    expect(service.getStatus().activeIncidents).toHaveLength(0);
  });

  it('closes container-down incidents when the container is removed', async () => {
    const service = new AlertMonitorService(mockWhatsapp, [], tmpDir);
    await service.evaluateSnapshot(makeSnapshot({ containers: [{ name: 'worker' }] }), 1000);
    await service.evaluateSnapshot(
      makeSnapshot({ containers: [{ name: 'worker', state: 'exited' }] }),
      5000,
    );
    expect(service.getStatus().activeIncidents).toEqual(['container-down:worker']);

    await service.evaluateSnapshot(makeSnapshot({ containers: [] }), 9000);
    expect(service.getStatus().activeIncidents).toHaveLength(0);
  });

  it('lets the operator acknowledge incidents without sending WhatsApp', async () => {
    const service = new AlertMonitorService(mockWhatsapp, [], tmpDir);
    await service.evaluateSnapshot(makeSnapshot({ containers: [{ name: 'worker' }] }), 1000);
    await service.evaluateSnapshot(
      makeSnapshot({ containers: [{ name: 'worker', state: 'exited' }] }),
      5000,
    );
    expect(sentMessages).toHaveLength(1);

    expect(await service.acknowledgeIncident('container-down:worker', 6000)).toBe(true);
    expect(service.getStatus().activeIncidents).toHaveLength(0);
    expect(service.getStatus().history[0].title).toContain('normalizado');
    expect(sentMessages).toHaveLength(1);
    expect(await service.acknowledgeIncident('container-down:worker', 7000)).toBe(false);
  });

  it('fires sustained CPU alert only after sustainedSeconds and respects cooldown', async () => {
    const service = new AlertMonitorService(mockWhatsapp, [], tmpDir);
    service.updateConfig({
      cpuThresholdPercent: 80,
      sustainedSeconds: 30,
      cooldownMinutes: 15,
    });

    // 90% normalized total VPS CPU
    await service.evaluateSnapshot(
      makeSnapshot({ cpuPercentTotal: 90, containers: [{ name: 'ocr', cpuPercent: 90 }] }),
      10_000,
    );
    expect(sentMessages).toHaveLength(0);

    // 20s later -> still < 30s
    await service.evaluateSnapshot(
      makeSnapshot({ cpuPercentTotal: 90, containers: [{ name: 'ocr', cpuPercent: 90 }] }),
      30_000,
    );
    expect(sentMessages).toHaveLength(0);

    // 35s later -> >= 30s sustained -> fires!
    await service.evaluateSnapshot(
      makeSnapshot({ cpuPercentTotal: 90, containers: [{ name: 'ocr', cpuPercent: 90 }] }),
      45_000,
    );
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('Uso elevado de CPU');

    // Cooldown prevents repeat 5s later
    await service.evaluateSnapshot(
      makeSnapshot({ cpuPercentTotal: 90, containers: [{ name: 'ocr', cpuPercent: 90 }] }),
      50_000,
    );
    expect(sentMessages).toHaveLength(1);
  });

  it('detects new 5xx errors, brute force, 4xx scan, unusual country, and API down/recovery', async () => {
    let pollStep = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        // Backend legacy (sin soporte de cursor): rechaza sinceId como haría ValidationPipe
        if (params?.sinceId !== undefined) {
          throw Object.assign(new Error('property sinceId should not exist'), { statusCode: 400 });
        }
        if (pollStep === 0) {
          if (remotePath === '/security/access-logs' && params.statusGroup === '5XX') {
            return { data: [{ id: 10, statusCode: 500, path: '/old' }] };
          }
          if (remotePath === '/security/access-logs') {
            return { data: [] };
          }
          return {
            data: [
              {
                ipAddress: '181.1.1.1',
                isPrivateIp: false,
                countryCode: 'AR',
                loginFailedCount: 1,
                clientErrorCount: 2,
              },
            ],
          };
        }

        if (pollStep === 1) {
          if (remotePath === '/security/access-logs' && params.statusGroup === '5XX') {
            return {
              data: [
                {
                  id: 11,
                  statusCode: 500,
                  method: 'POST',
                  path: '/api/orders',
                  ipAddress: '181.1.1.1',
                  countryName: 'Argentina',
                  details: JSON.stringify({ message: 'DB timeout' }),
                },
              ],
            };
          }
          if (remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
            return {
              data: Array.from({ length: 16 }, (_, idx) => ({
                id: 100 + idx,
                statusCode: 403,
                method: 'GET',
                path: '/wp-login.php',
                ipAddress: '45.99.1.2',
                isPrivateIp: false,
                countryCode: 'RU',
                countryName: 'Russia',
              })),
            };
          }
          if (remotePath === '/security/access-logs') {
            return { data: [] };
          }
          return {
            data: [
              {
                ipAddress: '45.99.1.2',
                isPrivateIp: false,
                countryCode: 'RU',
                countryName: 'Russia',
                city: 'Moscow',
                ispOrg: 'AS999 Host',
                totalEvents: 20,
                loginSuccessCount: 0,
                loginFailedCount: 6,
                clientErrorCount: 18,
                usernamesAttempted: 'admin,root',
              },
            ],
          };
        }

        throw new Error('ECONNREFUSED');
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    // Step 0: baseline only (no alerts on historical data)
    await service.pollSecurityTargets(1000);
    expect(sentMessages).toHaveLength(0);

    // Step 1: new 500 + brute force + 4xx scan + RU country
    pollStep = 1;
    await service.pollSecurityTargets(61_000);
    expect(sentMessages.some((m) => m.includes('Error 500 en Tienda Online'))).toBe(true);
    expect(sentMessages.some((m) => m.includes('Posible fuerza bruta'))).toBe(true);
    expect(sentMessages.some((m) => m.includes('Ráfaga sospechosa de errores'))).toBe(true);
    expect(sentMessages.some((m) => m.includes('país fuera de lista permitida'))).toBe(true);

    // Step 2 & 3: 2 consecutive API errors -> API down alert
    pollStep = 2;
    await service.pollSecurityTargets(121_000);
    expect(sentMessages.some((m) => m.includes('Sin conexión con backend'))).toBe(false);
    await service.pollSecurityTargets(181_000);
    expect(sentMessages.some((m) => m.includes('Sin conexión con backend'))).toBe(true);
  });

  it('alerts per project on PostgreSQL public connections, high connection count, and slow queries', async () => {
    const mockDbService = mockOf<DbMonitorService>({
      hasConfiguredTargets: () => true,
      pollAll: jest.fn().mockResolvedValue([
        {
          project: 'n8n Automatizaciones',
          configured: true,
          reachable: true,
          targetHost: 'postgresql-n8n:5432/n8n',
          latencyMs: 5,
          error: null,
          totalConnections: 38,
          activeConnections: 35,
          idleConnections: 3,
          waitingConnections: 2,
          maxConnections: 100,
          publicConnections: 1,
          publicClientIps: ['198.51.100.4'],
          longRunningQueries: [
            {
              pid: 99,
              database: 'n8n',
              username: 'postgres',
              clientAddr: '198.51.100.4',
              isPublicIp: true,
              applicationName: 'psql',
              state: 'active',
              waitEventType: 'Lock',
              durationSec: 22.5,
              queryPreview: 'SELECT pg_sleep(30)',
            },
          ],
          sessions: [],
          totalSizeMb: 120,
          commits: 500,
          rollbacks: 0,
          deadlocks: 0,
          checkedAt: new Date().toISOString(),
        },
      ]),
      getCombinedStatus: jest.fn(),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [],
      tmpDir,
      mockDbService,
    );

    await service.pollSecurityTargets(1000);

    expect(
      sentMessages.some(
        (m) =>
          m.includes('Conexión externa detectada en PostgreSQL (n8n Automatizaciones)') &&
          m.includes('198.51.100.4'),
      ),
    ).toBe(true);
    expect(
      sentMessages.some((m) =>
        m.includes('Uso elevado de conexiones en PostgreSQL (n8n Automatizaciones)'),
      ),
    ).toBe(true);
    expect(
      sentMessages.some(
        (m) =>
          m.includes('Consulta SQL prolongada en PostgreSQL (n8n Automatizaciones)') &&
          m.includes('22.5s'),
      ),
    ).toBe(true);
  });

  it('does NOT spam on cumulative 400 errors or single incremental 400s from existing IPs', async () => {
    let step = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        if (remotePath === '/security/ip-summary') {
          return {
            data: [
              {
                ipAddress: '181.50.10.1',
                isPrivateIp: false,
                countryCode: 'AR',
                loginFailedCount: step === 0 ? 12 : 13, // +1 solo, ya tenía 12 viejos
                clientErrorCount: step === 0 ? 400 : 420, // +20 errores 400 de validación
              },
            ],
          };
        }
        if (remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
          if (step === 0) {
            return { data: [{ id: 50, statusCode: 400, ipAddress: '181.50.10.1' }] };
          }
          return {
            data: Array.from({ length: 20 }, (_, i) => ({
              id: 51 + i,
              statusCode: 400,
              method: 'POST',
              path: '/api/form',
              ipAddress: '181.50.10.1',
              isPrivateIp: false,
            })),
          };
        }
        return { data: [] };
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    expect(sentMessages).toHaveLength(0);
  });

  describe('ráfagas 4xx: solo avisa por WhatsApp si hubo algo más que 404', () => {
    const runBurst = async (cycles: Array<Array<{ statusCode: number; path: string }>>) => {
      let step = 0;
      let nextId = 100;
      const batches = cycles.map((cycle) =>
        cycle.map((log) => ({
          ...log,
          id: nextId++,
          method: 'GET',
          ipAddress: '203.0.113.127',
          isPrivateIp: false,
          countryCode: 'KR',
        })),
      );
      const mockRemote = mockOf<SecurityDataSource>({
        isConfigured: () => true,
        proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
          if (params?.sinceId !== undefined) {
            throw Object.assign(new Error('property sinceId should not exist'), { statusCode: 400 });
          }
          if (step > 0 && remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
            return { data: batches[step - 1] };
          }
          return { data: [] };
        }),
      });
      const service = new AlertMonitorService(
        mockWhatsapp,
        [{ id: 'soporte', label: 'Soporte', service: mockRemote }],
        tmpDir,
      );
      await service.pollSecurityTargets(1000);
      for (step = 1; step <= batches.length; step += 1) {
        await service.pollSecurityTargets(1000 + step * 60_000);
      }
      return service.getStatus().history.find((h) => h.key === 'scan4xx:soporte:203.0.113.127');
    };
    it('una IP de confianza no avisa por WhatsApp, salvo por errores 500', async () => {
      const make = (statusCode: number, count: number, group: string) => {
        let step = 0;
        const remote = mockOf<SecurityDataSource>({
          isConfigured: () => true,
          proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
            if (params?.sinceId !== undefined) {
              throw Object.assign(new Error('property sinceId should not exist'), { statusCode: 400 });
            }
            if (step === 0 || remotePath !== '/security/access-logs' || params.statusGroup !== group) {
              return { data: [] };
            }
            return {
              data: Array.from({ length: count }, (_, i) => ({
                id: 50 + i, statusCode, method: 'GET', path: '/api/users', ipAddress: '190.10.20.30', countryCode: 'AR',
              })),
            };
          }),
        });
        const service = new AlertMonitorService(
          mockWhatsapp,
          [{ id: 'soporte', label: 'Soporte', service: remote }],
          tmpDir,
        );
        service.updateConfig({ trustedIps: [' ::ffff:190.10.20.30 ', 'no-es-ip'] });
        service.stop();
        return { service, advance: () => { step = 1; } };
      };

      const scan = make(403, 20, '4XX');
      expect(scan.service.getStatus().config.trustedIps).toEqual(['190.10.20.30']);
      await scan.service.pollSecurityTargets(1000);
      scan.advance();
      await scan.service.pollSecurityTargets(61_000);
      expect(sentMessages).toHaveLength(0);
      const logged = scan.service.getStatus().history.find((h) => h.key.startsWith('scan4xx:'));
      expect(logged?.severity).toBe('info');
      expect(logged?.whatsappSuppressedReason).toContain('confianza');

      for (let i = 0; i < 12; i += 1) {
        await scan.service.recordMonitorLogin({ ip: '190.10.20.30', username: 'x', success: false, nowMs: 70_000 + i });
      }
      expect(sentMessages).toHaveLength(0);

      const failure = make(500, 1, '5XX');
      await failure.service.pollSecurityTargets(1000);
      failure.advance();
      await failure.service.pollSecurityTargets(61_000);
      expect(sentMessages.some((m) => m.includes('Error 500 en Soporte'))).toBe(true);
    });

    const repeat = (count: number, statusCode: number, path: string) =>
      Array.from({ length: count }, () => ({ statusCode, path }));

    it('todo 404 (aunque busque .env): queda en el panel sin WhatsApp', async () => {
      const alert = await runBurst([repeat(20, 404, '/.env')]);
      expect(alert?.message).toContain('Ráfaga sospechosa de errores');
      expect(alert?.message).not.toContain('CUIDADO');
      expect(alert?.sentViaWhatsapp).toBe(false);
      expect(alert?.whatsappSuppressedReason).toContain('404');
      expect(sentMessages).toHaveLength(0);
    });

    it('con algún 403 en la ventana, aunque sea de un ciclo anterior, avisa', async () => {
      await runBurst([repeat(1, 403, '/api/users'), repeat(20, 404, '/.env')]);
      expect(sentMessages.some((m) => m.includes('Ráfaga sospechosa de errores'))).toBe(true);
    });

    it('404 con payload activo (path traversal) avisa', async () => {
      await runBurst([repeat(20, 404, '/files/../../etc/passwd')]);
      expect(sentMessages.some((m) => m.includes('Ráfaga sospechosa de errores'))).toBe(true);
    });
  });

  it('ignores 404 image/asset bursts in ignored4xxPaths while keeping real route scans', async () => {
    let step = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        if (remotePath === '/security/ip-summary') {
          return {
            data: [
              {
                ipAddress: '203.0.113.41',
                isPrivateIp: false,
                countryCode: 'AR',
                loginFailedCount: 0,
              },
            ],
          };
        }
        if (remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
          if (step === 0) {
            return { data: [{ id: 10, statusCode: 404, ipAddress: '203.0.113.41' }] };
          }
          return {
            data: Array.from({ length: 20 }, (_, i) => ({
              id: 11 + i,
              statusCode: 404,
              method: 'GET',
              path: `/api/images/models/${300 + i}%20-%20HP.png`,
              ipAddress: '203.0.113.41',
              isPrivateIp: false,
              countryCode: 'AR',
            })),
          };
        }
        return { data: [] };
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    expect(sentMessages).toHaveLength(0);
  });

  it('sends CUIDADO REVISAR ESTO on immediate attack probes and foreign login success', async () => {
    let step = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        // Backend legacy (sin soporte de cursor): rechaza sinceId como haría ValidationPipe
        if (params?.sinceId !== undefined) {
          throw Object.assign(new Error('property sinceId should not exist'), { statusCode: 400 });
        }
        if (step === 0) {
          return { data: [] };
        }
        if (remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
          return {
            data: [
              {
                id: 500,
                statusCode: 400,
                method: 'GET',
                path: '/api/orders?id=1%27%20UNION%20SELECT%20*',
                ipAddress: '185.10.20.30',
                isPrivateIp: false,
                countryCode: 'DE',
                countryName: 'Germany',
                ispOrg: 'Hetzner Online GmbH',
              },
            ],
          };
        }
        if (remotePath === '/security/ip-summary') {
          return {
            data: [
              {
                ipAddress: '91.200.12.5',
                isPrivateIp: false,
                countryCode: 'RU',
                countryName: 'Russia',
                totalEvents: 2,
                loginSuccessCount: 1,
                loginFailedCount: 0,
              },
              {
                ipAddress: '203.0.113.5',
                isPrivateIp: false,
                countryCode: 'CN',
                countryName: 'China',
                ispOrg: 'China Unicom',
                totalEvents: 1,
                loginSuccessCount: 0,
                loginFailedCount: 0,
              },
            ],
          };
        }
        return { data: [] };
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    expect(
      sentMessages.some(
        (m) =>
          m.includes('CUIDADO — REVISAR ESTO') &&
          m.includes('SQL Injection') &&
          m.includes('185.10.20.30'),
      ),
    ).toBe(true);
    expect(
      sentMessages.some(
        (m) =>
          m.includes('CUIDADO — REVISAR ESTO') &&
          m.includes('EXITOSO') &&
          m.includes('91.200.12.5'),
      ),
    ).toBe(true);
    // Riesgo bajo: queda en el panel pero NO se envía a WhatsApp
    expect(sentMessages.some((m) => m.includes('203.0.113.5'))).toBe(false);
    const lowRisk = service
      .getStatus()
      .history.find((h) => h.message.includes('203.0.113.5'));
    expect(lowRisk?.message).toContain('Riesgo bajo');
    expect(lowRisk?.sentViaWhatsapp).toBe(false);
    expect(lowRisk?.whatsappSuppressedReason).toBeTruthy();
  });

  it('filters scanner noise (.git 404, foreign crawlers) from WhatsApp but still sends real 5xx once per route', async () => {
    let step = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        // Backend legacy (sin cursor): rechaza sinceId como lo hace ValidationPipe
        if (params?.sinceId !== undefined) throw { statusCode: 400 };
        if (step === 0) return { data: [] };
        const probes = [
          {
            id: 700,
            statusCode: 404,
            method: 'GET',
            path: '/.git/HEAD',
            ipAddress: '172.70.0.140',
            isPrivateIp: false,
            countryCode: 'DE',
            countryName: 'Alemania',
            ispOrg: 'AS13335 Cloudflare, Inc.',
          },
          {
            id: 701,
            statusCode: 404,
            method: 'GET',
            path: '/.git/config',
            ipAddress: '172.68.0.249',
            isPrivateIp: false,
            countryCode: 'DE',
            countryName: 'Alemania',
            ispOrg: 'AS13335 Cloudflare, Inc.',
          },
        ];
        if (remotePath === '/security/access-logs' && params.statusGroup === '5XX') {
          return {
            data: [702, 703, 704].map((id, i) => ({
              id,
              statusCode: 500,
              method: 'GET',
              path: `/api/orders?status=paid&search=${'mesas'.slice(0, i + 1)}`,
              ipAddress: '203.0.113.41',
              countryName: 'Argentina',
              details: JSON.stringify({ message: 'column client.razon_social does not exist' }),
            })),
          };
        }
        if (remotePath === '/security/access-logs' && params.statusGroup === '4XX') {
          return { data: probes };
        }
        if (remotePath === '/security/ip-summary') {
          return {
            data: [
              { ipAddress: '172.70.0.140', isPrivateIp: false, countryCode: 'DE', ispOrg: 'AS13335 Cloudflare, Inc.', totalEvents: 1 },
              { ipAddress: '172.68.0.249', isPrivateIp: false, countryCode: 'DE', ispOrg: 'AS13335 Cloudflare, Inc.', totalEvents: 1 },
              { ipAddress: '203.0.113.89', isPrivateIp: false, countryCode: 'US', ispOrg: 'AS14618 Amazon.com, Inc.', totalEvents: 3 },
            ],
          };
        }
        return { data: [] };
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    // Solo el error 500 real llega a WhatsApp
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]).toContain('Error 500 en Tienda Online');

    const history = service.getStatus().history;
    expect(history.filter((h) => h.message.includes('/.git/'))).not.toHaveLength(0);
    expect(history.some((h) => h.message.includes('203.0.113.89'))).toBe(true);
    expect(history.filter((h) => !h.sentViaWhatsapp).every((h) => h.whatsappSuppressedReason)).toBe(true);
  });

  it('still sends a .git probe when the server answers 200', async () => {
    let step = 0;
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        if (step === 0) return { data: [] };
        if (remotePath === '/security/access-logs' && !params.statusGroup) {
          return {
            data: [
              {
                id: 800,
                statusCode: 200,
                method: 'GET',
                path: '/.env',
                ipAddress: '45.1.2.3',
                isPrivateIp: false,
                countryCode: 'AR',
              },
            ],
          };
        }
        return { data: [] };
      }),
    });

    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );
    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    expect(
      sentMessages.some((m) => m.includes('Posible intento de ataque') && m.includes('HTTP 200')),
    ).toBe(true);
  });
it('reads every new log via cursor and groups alerts from the same IP into one WhatsApp', async () => {
    let step = 0;
    const attacker = { ipAddress: '45.99.1.2', isPrivateIp: false, countryCode: 'RU', countryName: 'Russia' };
    const mockRemote = mockOf<SecurityDataSource>({
      isConfigured: () => true,
      proxyGet: jest.fn(async (remotePath: string, params: QueryParams) => {
        if (remotePath === '/security/ip-summary') {
          return step === 0
            ? { data: [] }
            : { data: [{ ...attacker, loginFailedCount: 6, usernamesAttempted: 'admin,root' }] };
        }
        if (step === 0) return { data: [{ id: 1, statusCode: 200 }] };
        if (params.sinceId === 1) {
          return {
            data: [
              ...Array.from({ length: 3 }, (_, i) => ({ id: 2 + i, eventType: 'LOGIN_FAILED', statusCode: 401, ...attacker })),
              { id: 5, eventType: 'LOGIN_SUCCESS', statusCode: 200, usernameAttempted: 'admin', ...attacker },
            ],
          };
        }
        return { data: [] };
      }),
    });
    const service = new AlertMonitorService(
      mockWhatsapp,
      [{ id: 'tienda', label: 'Tienda Online', service: mockRemote }],
      tmpDir,
    );

    await service.pollSecurityTargets(1000);
    step = 1;
    await service.pollSecurityTargets(61_000);

    const fromAttacker = sentMessages.filter((m) => m.includes('45.99.1.2'));
    expect(fromAttacker).toHaveLength(1);
    expect(fromAttacker[0]).toContain('Actividad sospechosa combinada');
    expect(fromAttacker[0]).toContain('Login exitoso tras 3 intentos fallidos');
    expect(fromAttacker[0]).toContain('país no permitido');
    const history = service.getStatus().history.filter((h) => h.ip === '45.99.1.2');
    expect(history.length).toBeGreaterThanOrEqual(3);
    expect(history.every((h) => h.sentViaWhatsapp)).toBe(true);
  });

  it('persists history and active incidents across monitor restarts', async () => {
    const first = new AlertMonitorService(mockWhatsapp, [], tmpDir);
    await first.evaluateSnapshot(makeSnapshot({ containers: [{ name: 'worker' }] }), 1000);
    await first.evaluateSnapshot(makeSnapshot({ containers: [{ name: 'worker', state: 'exited' }] }), 5000);
    first.stop();

    const restarted = new AlertMonitorService(mockWhatsapp, [], tmpDir);

    expect(restarted.getStatus().activeIncidents).toEqual(['container-down:worker']);
    expect(restarted.getStatus().history[0].title).toContain('Contenedor caído');
  });
});
