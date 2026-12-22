import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AlertMonitorService } from '../alerts/alert-monitor.service';
import { EdgeSecurityService, dockerTsKey, type DockerLogsFetcher } from './edge-security.service';
import { IpGeoResolver } from './ip-geo.util';
import {
  classifyEdgeEvent,
  demuxDockerLogs,
  hostsFromApiUrls,
  parseTraefikAccessLine,
  splitDockerLogLines,
} from './traefik-access-log.util';
import { readRows } from '../remote/security-records';
import type { IpSummary, SecurityLog } from '../remote/security-records';
import { mockOf } from '../testing/mock-of';
import type { WhatsappService } from '../whatsapp/whatsapp.service';

/** Bloque de `docker logs` multiplexado (stdout, sin TTY). */
const frame = (text: string) => {
  const payload = Buffer.from(text, 'utf8');
  const header = Buffer.alloc(8);
  header[0] = 1;
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
};

const accessLine = (ts: string, fields: Record<string, unknown> = {}) =>
  `${ts} ${JSON.stringify({
    ClientHost: '45.9.1.2',
    RequestHost: 'app.example.com',
    RequestMethod: 'GET',
    RequestPath: '/inexistente',
    DownstreamStatus: 404,
    OriginStatus: 404,
    RouterName: 'https-0-app@docker',
    'request_User-Agent': 'Mozilla/5.0 zgrab',
    Duration: 1_500_000,
    StartUTC: ts,
    ...fields,
  })}\n`;

const silentLogger = { log: () => undefined, warn: () => undefined, error: () => undefined };

const fakeGeo = () => {
  const fetchImpl = jest.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () =>
      url.includes('45.9.1.2')
        ? { country: 'RU', city: 'Moscow', org: 'AS12345 Hosting Ltd' }
        : { country: 'AR', city: 'La Plata', org: 'AS7303 Telecom Argentina' },
  }));
  return { fetchImpl, geo: new IpGeoResolver({ fetchImpl }) };
};

describe('Access log de Traefik (parser)', () => {
  it('separa el stream multiplexado de Docker y los timestamps', () => {
    // Arrange
    const buffer = Buffer.concat([
      frame('2026-12-05T10:00:00.1Z linea uno\n'),
      frame('2026-12-05T10:00:01.123456789Z {"a":1}\n'),
    ]);

    // Act
    const lines = splitDockerLogLines(demuxDockerLogs(buffer));

    // Assert
    expect(lines).toEqual([
      { dockerTs: '2026-12-05T10:00:00.1Z', raw: 'linea uno' },
      { dockerTs: '2026-12-05T10:00:01.123456789Z', raw: '{"a":1}' },
    ]);
    expect(dockerTsKey('2026-12-05T10:00:00.1Z')).toBe('2026-12-05T10:00:00.100000000Z');
  });

  it('descarta respuestas OK, hosts de APIs que ya reportan y 502 generados por Traefik', () => {
    // Arrange
    const excludedHosts = hostsFromApiUrls(['https://api.example.com/api', 'no-es-url']);
    const parse = (fields: Record<string, unknown>) =>
      parseTraefikAccessLine(splitDockerLogLines(accessLine('2026-12-05T10:00:00Z', fields))[0], {
        excludedHosts,
      });

    // Act / Assert
    expect(parse({ DownstreamStatus: 200 })).toBeNull();
    expect(parse({ RequestHost: 'api.example.com' })).toBeNull();
    expect(parse({ DownstreamStatus: 502, OriginStatus: 0 })).toBeNull();
    expect(parse({ DownstreamStatus: 500, OriginStatus: 500 })?.eventType).toBe('HTTP_5XX');
    expect(parse({})).toEqual(
      expect.objectContaining({
        ipAddress: '45.9.1.2',
        host: 'app.example.com',
        method: 'GET',
        path: '/inexistente',
        statusCode: 404,
        durationMs: 2,
        eventType: 'HTTP_4XX',
      }),
    );
  });

  it('clasifica escaneos, dominios inexistentes y rechazos', () => {
    expect(classifyEdgeEvent({ path: '/.env', statusCode: 404, router: 'r' })).toBe('SCAN_PROBE');
    expect(classifyEdgeEvent({ path: '/wp-login.php', statusCode: 404, router: null })).toBe('SCAN_PROBE');
    expect(classifyEdgeEvent({ path: '/', statusCode: 404, router: null })).toBe('UNKNOWN_HOST');
    expect(classifyEdgeEvent({ path: '/admin', statusCode: 403, router: 'r' })).toBe('API_REJECTED');
    expect(classifyEdgeEvent({ path: '/api/users', statusCode: 404, router: 'r' })).toBe('HTTP_4XX');
  });
});

describe('EdgeSecurityService', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-edge-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    jest.restoreAllMocks();
  });

  const createService = (fetchLogs: DockerLogsFetcher, extra: Partial<ConstructorParameters<typeof EdgeSecurityService>[0]> = {}) => {
    const { geo, fetchImpl } = fakeGeo();
    const service = new EdgeSecurityService({
      dataDir: tmpDir,
      containerName: 'coolify-proxy',
      dockerSocketPath: '/var/run/docker.sock',
      geo,
      getExcludedHosts: () => new Set(['api.example.com']),
      logger: silentLogger,
      fetchLogs,
      ...extra,
    });
    return { service, fetchImpl };
  };

  it('ingiere el log, geolocaliza y no duplica líneas al releer el mismo segundo', async () => {
    // Arrange
    const body = Buffer.concat([
      frame('2026-12-05T10:00:00.5Z time="..." level=info msg="Configuration loaded"\n'),
      frame(accessLine('2026-12-05T10:00:01.1Z', { RequestPath: '/.env' })),
      frame(accessLine('2026-12-05T10:00:01.2Z', { ClientHost: '181.1.2.3', DownstreamStatus: 401, OriginStatus: 401 })),
      frame(accessLine('2026-12-05T10:00:01.3Z', { 'request_User-Agent': 'VPS-Monitor/1.0 (uptime-check)' })),
      frame(accessLine('2026-12-05T10:00:01.4Z', { ClientHost: '200.0.0.9' })),
    ]);
    const fetchLogs = jest.fn(async () => ({ statusCode: 200, body }));
    const { service, fetchImpl } = createService(fetchLogs, { ignoredIps: ['200.0.0.9'] });
    const nowMs = Date.parse('2026-12-05T10:01:00Z');

    // Act
    await service.poll(nowMs);
    await service.poll(nowMs + 15_000);
    const logs = service.getAccessLogs({}, nowMs);

    // Assert
    expect(fetchLogs).toHaveBeenLastCalledWith('coolify-proxy', Date.parse('2026-12-05T10:00:01Z') / 1000, 5000);
    expect(logs.total).toBe(2);
    expect(logs.data.map((r) => r.ipAddress)).toEqual(['181.1.2.3', '45.9.1.2']);
    expect(logs.data[1]).toEqual(
      expect.objectContaining({
        eventType: 'SCAN_PROBE',
        path: '/.env',
        host: 'app.example.com',
        countryCode: 'RU',
        city: 'Moscow',
        ispOrg: 'AS12345 Hosting Ltd',
        source: 'TRAEFIK',
      }),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(logs.summary).toEqual(
      expect.objectContaining({ uniquePublicIps24h: 2, uniqueCountries24h: 2, apiRejected24h: 1, errors4xx24h: 2 }),
    );
    expect(service.getStatus().connection.status).toBe('connected');
  });

  it('cursor sinceId en orden ascendente y resúmenes por IP y país', async () => {
    // Arrange
    const body = Buffer.concat([
      frame(accessLine('2026-12-05T10:00:01Z', { RequestPath: '/.env' })),
      frame(accessLine('2026-12-05T10:00:02Z', { RequestPath: '/wp-admin' })),
      frame(accessLine('2026-12-05T10:00:03Z', { ClientHost: '181.1.2.3' })),
    ]);
    const { service } = createService(async () => ({ statusCode: 200, body }));
    const nowMs = Date.parse('2026-12-05T10:01:00Z');
    await service.poll(nowMs);

    // Act
    const cursor = await service.proxyGet('/security/access-logs', { sinceId: 1, skipSummary: 'true' });
    const ips = await service.proxyGet('/security/ip-summary', { onlyPublic: 'true' });
    const countries = await service.proxyGet('/security/country-summary', { onlyPublic: 'true' });

    // Assert
    expect(readRows<SecurityLog>(cursor).map((r) => r.id)).toEqual([2, 3]);
    expect(cursor.summary).toBeUndefined();
    expect(readRows<IpSummary>(ips)[0]).toEqual(expect.objectContaining({ ipAddress: '181.1.2.3', countryCode: 'AR' }));
    expect(readRows<IpSummary>(ips)[1]).toEqual(expect.objectContaining({ ipAddress: '45.9.1.2', totalEvents: 2, clientErrorCount: 2 }));
    expect(readRows(countries)[0]).toEqual(expect.objectContaining({ countryCode: 'RU', uniqueIps: 1, totalEvents: 2 }));
  });

  it('informa si el proxy no existe o si falta activar el access log, sin lanzar', async () => {
    // Arrange
    const missing = createService(async () => ({ statusCode: 404, body: Buffer.from('No such container') })).service;
    const noAccessLog = createService(async () => ({
      statusCode: 200,
      body: frame('2026-12-05T10:00:00Z level=info msg="Starting"\n'),
    })).service;

    // Act
    const missingCheck = await missing.checkConnection('manual');
    const noLogCheck = await noAccessLog.checkConnection('manual');

    // Assert
    expect(missingCheck).toEqual(expect.objectContaining({ ok: false, state: 'unconfigured' }));
    expect(missingCheck.message).toContain('TRAEFIK_CONTAINER');
    expect(noLogCheck).toEqual(expect.objectContaining({ ok: false, state: 'disconnected' }));
    expect(noLogCheck.message).toContain('--accesslog.format=json');
    await expect(missing.proxyMutate()).rejects.toEqual(expect.objectContaining({ statusCode: 501 }));
  });

  it('persiste los eventos y el cursor entre reinicios del monitor', async () => {
    // Arrange
    const body = frame(accessLine('2026-12-05T10:00:01Z', { RequestPath: '/.git/config' }));
    const first = createService(async () => ({ statusCode: 200, body })).service;
    await first.poll(Date.parse('2026-12-05T10:01:00Z'));
    first.stop();

    // Act: el monitor se reinicia y Docker devuelve otra vez la misma línea
    const second = createService(async () => ({ statusCode: 200, body })).service;
    await second.poll(Date.parse('2026-12-05T10:02:00Z'));

    // Assert
    const logs = second.getAccessLogs({}, Date.parse('2026-12-05T10:02:00Z'));
    expect(logs.total).toBe(1);
    expect(logs.data[0]).toEqual(expect.objectContaining({ id: 1, path: '/.git/config' }));
  });

  it('con Cloudflare toma la IP real de Cf-Connecting-Ip', async () => {
    // Arrange
    const body = frame(
      accessLine('2026-12-05T10:00:01Z', { ClientHost: '172.70.10.20', 'request_Cf-Connecting-Ip': '181.1.2.3' }),
    );
    const { service } = createService(async () => ({ statusCode: 200, body }));

    // Act
    await service.poll(Date.parse('2026-12-05T10:01:00Z'));

    // Assert
    expect(service.getAccessLogs({}).data[0].ipAddress).toBe('181.1.2.3');
  });

  it('las alertas usan el borde: un sondeo /.env rechazado queda en el panel sin WhatsApp', async () => {
    // Arrange
    jest.spyOn(fs, 'statfsSync').mockImplementation(() => {
      throw new Error('statfs deshabilitado en tests');
    });
    let body = frame(accessLine('2026-12-05T10:00:01Z', { ClientHost: '181.1.2.3' }));
    const { service: edge } = createService(async () => ({ statusCode: 200, body }));
    const sent: string[] = [];
    const whatsapp = mockOf<WhatsappService>({
      getConfig: () => ({ alertsEnabled: true, selectedGroupId: 'g@g.us', selectedGroupName: 'Alertas', updatedAt: null }),
      getStatus: () => ({ status: 'connected' }),
      sendAlertMessage: jest.fn(async (msg: string) => {
        sent.push(msg);
      }),
    });
    const alerts = new AlertMonitorService(whatsapp, [{ id: 'edge', label: 'Borde (Traefik)', service: edge }], tmpDir);
    const t0 = Date.parse('2026-12-05T10:01:00Z');
    await edge.poll(t0);
    await alerts.pollSecurityTargets(t0);

    // Act
    body = frame(accessLine('2026-12-05T10:01:30Z', { RequestPath: '/.env' }));
    await edge.poll(t0 + 60_000);
    await alerts.pollSecurityTargets(t0 + 61_000);

    // Assert
    const attack = alerts.getStatus().history.find((h) => h.title.includes('Posible intento de ataque en Borde'));
    expect(attack).toEqual(expect.objectContaining({ ip: '45.9.1.2', sentViaWhatsapp: false, targetId: 'edge' }));
    expect(sent.some((m) => m.includes('Acceso desde país'))).toBe(false);
  });
});
