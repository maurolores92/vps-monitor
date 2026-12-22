import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MonitorSnapshotDto } from '../docker/docker-stats.util';
import type { DomainChecker } from '../domains/domain-check.service';
import { AlertMonitorService, parseDockerUptimeSec } from './alert-monitor.service';
import { mockOf } from '../testing/mock-of';
import type { DbMonitorService } from '../db/db-monitor.service';
import type { WhatsappService } from '../whatsapp/whatsapp.service';

type C = {
  id?: string;
  name: string;
  displayName?: string;
  project?: string;
  state?: string;
  status?: string;
  domains?: string[];
};

function snap(containers: C[]): MonitorSnapshotDto {
  return {
    timestamp: new Date().toISOString(),
    host: {
      hostname: 'vps',
      osName: 'Ubuntu',
      dockerVersion: '27',
      mode: 'docker',
      cpuCount: 2,
      cpuPercentTotal: 10,
      loadAvg1m: 0.1,
      ramTotalMb: 8192,
      ramUsedContainersMb: 1000,
      ramPercentContainers: 12,
      containersTotal: containers.length,
      containersRunning: containers.length,
      containersStopped: 0,
      uptimeSec: 100,
    },
    containers: containers.map((c) => ({
      id: c.id || `id-${c.name}`,
      shortId: 'x',
      name: c.name,
      displayName: c.displayName || c.name,
      domains: c.domains || [],
      image: 'node',
      project: c.project || 'Tienda Online',
      state: c.state || 'running',
      status: c.status || 'Up 3 hours',
      health: null,
      createdAt: 1,
      cpuPercent: 1,
      ramUsedMb: 100,
      ramLimitMb: 1000,
      ramPercent: 1,
      netRxMb: 0,
      netTxMb: 0,
      blockReadMb: 0,
      blockWriteMb: 0,
      pids: 1,
    })),
  } as MonitorSnapshotDto;
}

describe('AlertMonitorService – reglas adicionales', () => {
  let tmpDir: string;
  let sent: string[];
  let wa: WhatsappService;
  let waConnected: boolean;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-extra-'));
    sent = [];
    waConnected = true;
    wa = mockOf<WhatsappService>({
      getConfig: () => ({ alertsEnabled: true, selectedGroupId: 'g@g.us' }),
      getStatus: () => ({ status: waConnected ? 'connected' : 'disconnected' }),
      sendAlertMessage: jest.fn(async (m: string) => {
        if (!waConnected) throw new Error('WhatsApp no conectado');
        sent.push(m);
      }),
    });
  });

  afterEach(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const newService = (domainChecker?: DomainChecker, db?: DbMonitorService) => {
    const s = new AlertMonitorService(wa, [], tmpDir, db, domainChecker);
    s.diskUsageReader = () => null;
    return s;
  };

  it('parsea el uptime humanizado de Docker', () => {
    expect(parseDockerUptimeSec('Up 3 hours (healthy)')).toBe(10800);
    expect(parseDockerUptimeSec('Up About a minute')).toBe(60);
    expect(parseDockerUptimeSec('Up Less than a second')).toBe(0);
    expect(parseDockerUptimeSec('Up 2 days')).toBe(172800);
    expect(parseDockerUptimeSec('Exited (1) 2 minutes ago')).toBeNull();
  });

  it('detecta reinicio inesperado del mismo contenedor (mismo ID)', async () => {
    const s = newService();
    await s.evaluateSnapshot(snap([{ name: 'api', status: 'Up 3 hours' }]), 1000);
    await s.evaluateSnapshot(snap([{ name: 'api', status: 'Up 3 hours' }]), 4000);
    expect(sent).toHaveLength(0);
    await s.evaluateSnapshot(snap([{ name: 'api', status: 'Up 2 seconds' }]), 7000);
    expect(sent.some((m) => m.includes('reiniciado inesperadamente'))).toBe(true);
  });

  it('no alerta contenedor eliminado cuando es un redeploy, sí cuando desaparece sin reemplazo', async () => {
    const s = newService();
    await s.evaluateSnapshot(snap([{ name: 'tienda-old', displayName: 'Tienda Backend' }, { name: 'n8n' }]), 0);
    // redeploy: el viejo se va, aparece uno nuevo con el mismo servicio
    await s.evaluateSnapshot(
      snap([{ name: 'tienda-new', displayName: 'Tienda Backend', status: 'Up 1 second' }, { name: 'n8n' }]),
      3000,
    );
    // n8n desaparece sin reemplazo
    await s.evaluateSnapshot(snap([{ name: 'tienda-new', displayName: 'Tienda Backend' }]), 6000);
    await s.evaluateSnapshot(snap([{ name: 'tienda-new', displayName: 'Tienda Backend' }]), 60_000);
    expect(sent).toHaveLength(0);
    await s.evaluateSnapshot(snap([{ name: 'tienda-new', displayName: 'Tienda Backend' }]), 130_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Contenedor desaparecido');
    expect(sent[0]).toContain('n8n');
  });

  it('alerta disco casi lleno', async () => {
    const s = newService();
    s.diskUsageReader = () => ({ usedPercent: 92.5, usedGb: 74, totalGb: 80 });
    await s.evaluateSnapshot(snap([]), 1000);
    expect(sent.some((m) => m.includes('Disco del VPS casi lleno') && m.includes('92.5%'))).toBe(true);
  });

  it('alerta fallos de login al monitor e ingreso desde IP nueva (una sola vez)', async () => {
    const s = newService();
    for (let i = 0; i < 3; i++) {
      await s.recordMonitorLogin({ ip: '45.1.1.1', username: 'admin', success: false, nowMs: 1000 + i });
    }
    expect(sent.some((m) => m.includes('Intentos de acceso fallidos') && m.includes('45.1.1.1'))).toBe(true);

    await s.recordMonitorLogin({ ip: '190.1.1.1', username: 'superadmin', success: true, nowMs: 5000 });
    await s.recordMonitorLogin({ ip: '190.1.1.1', username: 'superadmin', success: true, nowMs: 6000 });
    expect(sent.filter((m) => m.includes('IP nueva'))).toHaveLength(1);

    // persiste entre reinicios
    const s2 = newService();
    await s2.recordMonitorLogin({ ip: '190.1.1.1', username: 'superadmin', success: true, nowMs: 7000 });
    expect(sent.filter((m) => m.includes('IP nueva'))).toHaveLength(1);
  });

  it('alerta sitio caído tras 2 fallos, recuperación y certificado por vencer', async () => {
    let httpOk = true;
    const checker: DomainChecker = {
      checkHttp: jest.fn(async (domain: string) => ({
        domain,
        ok: httpOk,
        statusCode: httpOk ? 200 : 502,
        latencyMs: 50,
        error: null,
      })),
      checkCert: jest.fn(async (domain: string) => ({
        domain,
        ok: true,
        validTo: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        daysLeft: 5,
        error: null,
      })),
    };
    const s = newService(checker);
    await s.evaluateSnapshot(snap([{ name: 'front', domains: ['tienda.example.com', 'localhost'] }]), 0);

    await s.pollSecurityTargets(1000);
    expect(sent.some((m) => m.includes('Certificado SSL próximo a vencer') && m.includes('tienda.example.com'))).toBe(true);
    expect((checker.checkHttp as jest.Mock).mock.calls.map((c) => c[0])).toEqual(['tienda.example.com']);

    httpOk = false;
    await s.pollSecurityTargets(61_000);
    expect(sent.some((m) => m.includes('Sitio web no responde'))).toBe(false);
    await s.pollSecurityTargets(121_000);
    expect(sent.some((m) => m.includes('Sitio web no responde') && m.includes('HTTP 502'))).toBe(true);

    httpOk = true;
    await s.pollSecurityTargets(181_000);
    expect(sent.some((m) => m.includes('Sitio web accesible nuevamente'))).toBe(true);
  });

  it('alerta rol nuevo / SUPERUSER en PostgreSQL y deadlocks', async () => {
    let roles = [{ name: 'app', superuser: false, canLogin: true }];
    let deadlocks = 2;
    const db = mockOf<DbMonitorService>({
      hasConfiguredTargets: () => true,
      getCombinedStatus: () => ({}),
      pollAll: jest.fn(async () => [
        {
          project: 'Tienda Online',
          configured: true,
          reachable: true,
          targetHost: 'pg',
          latencyMs: 1,
          error: null,
          totalConnections: 1,
          activeConnections: 1,
          idleConnections: 0,
          waitingConnections: 0,
          maxConnections: 100,
          publicConnections: 0,
          publicClientIps: [],
          longRunningQueries: [],
          sessions: [],
          totalSizeMb: 1,
          commits: 1,
          rollbacks: 0,
          deadlocks,
          roles,
          checkedAt: null,
        },
      ]),
    });
    const s = newService(undefined, db);
    await s.pollSecurityTargets(1000);
    expect(sent).toHaveLength(0);

    roles = [
      { name: 'app', superuser: true, canLogin: true },
      { name: 'backdoor', superuser: true, canLogin: true },
    ];
    deadlocks = 3;
    await s.pollSecurityTargets(61_000);
    const roleMsg = sent.find((m) => m.includes('Cambio de usuarios o privilegios'));
    expect(roleMsg).toContain('backdoor (SUPERUSER)');
    expect(roleMsg).toContain('Ahora con SUPERUSER:* app');
    expect(sent.some((m) => m.includes('Deadlock detectado'))).toBe(true);
  });

  it('no alerta contenedores efímeros de deploy de Coolify', async () => {
    const s = newService();
    await s.evaluateSnapshot(
      snap([{ name: 'abcd1234aa6698e62feed5ea', project: 'Servidor / Coolify', status: 'Up 4 minutes' }]),
      0,
    );
    await s.evaluateSnapshot(snap([]), 3000);
    await s.evaluateSnapshot(snap([]), 300_000);
    expect(sent).toHaveLength(0);
  });

  it('ignora sslip.io, no avisa por WhatsApp dominios que nunca funcionaron y no repite el aviso de certificado', async () => {
    const checker: DomainChecker = {
      checkHttp: jest.fn(async (domain: string) =>
        domain === 'www.app.example.com'
          ? { domain, ok: false, statusCode: null, latencyMs: 5, error: 'fetch failed [ENOTFOUND]' }
          : { domain, ok: true, statusCode: 200, latencyMs: 5, error: null },
      ),
      checkCert: jest.fn(async (domain: string) => ({
        domain,
        ok: true,
        validTo: new Date(Date.now() + 10 * 86_400_000).toISOString(),
        daysLeft: 10,
        error: null,
      })),
    };
    const s = newService(checker);
    await s.evaluateSnapshot(
      snap([
        {
          name: 'front',
          domains: ['tienda.example.com', 'www.app.example.com', 'abc123.203.0.113.58.sslip.io'],
        },
      ]),
      0,
    );
    const day = 86_400_000;
    await s.pollSecurityTargets(1000);
    await s.pollSecurityTargets(61_000);
    await s.pollSecurityTargets(day / 2);
    await s.pollSecurityTargets(day);

    const httpChecked = new Set((checker.checkHttp as jest.Mock).mock.calls.map((c) => c[0]));
    expect(httpChecked.has('abc123.203.0.113.58.sslip.io')).toBe(false);
    expect(sent.some((m) => m.includes('Sitio web no responde'))).toBe(false);
    expect(sent.filter((m) => m.includes('Certificado SSL próximo a vencer') && m.includes('tienda.example.com'))).toHaveLength(1);
  });

  it('no manda WhatsApp por certificado inválido de un dominio www.* que nunca respondió', async () => {
    const checker: DomainChecker = {
      checkHttp: jest.fn(async (domain: string) =>
        domain.startsWith('www.')
          ? { domain, ok: false, statusCode: null, latencyMs: 5, error: 'fetch failed [ERR_TLS_CERT_ALTNAME_INVALID]' }
          : { domain, ok: true, statusCode: 200, latencyMs: 5, error: null },
      ),
      checkCert: jest.fn(async (domain: string) =>
        domain.startsWith('www.')
          ? { domain, ok: false, validTo: '2027-01-01T00:00:00.000Z', daysLeft: 300, error: 'Hostname/IP does not match certificate' }
          : { domain, ok: false, validTo: '2026-01-01T00:00:00.000Z', daysLeft: -5, error: 'CERT_HAS_EXPIRED' },
      ),
    };
    const s = newService(checker);
    await s.evaluateSnapshot(snap([{ name: 'api', domains: ['api.example.com', 'www.api.example.com'] }]), 0);
    await s.pollSecurityTargets(1000);

    expect(sent.some((m) => m.includes('Certificado SSL inválido') && m.includes('www.api.example.com'))).toBe(false);
    expect(sent.some((m) => m.includes('Certificado SSL inválido') && m.includes('• *Dominio:* api.example.com'))).toBe(true);
  });

  it('envía resumen de alertas no entregadas cuando WhatsApp vuelve', async () => {
    const s = newService();
    s.diskUsageReader = () => ({ usedPercent: 97, usedGb: 97, totalGb: 100 });
    waConnected = false;
    await s.evaluateSnapshot(snap([]), 1000);
    expect(sent).toHaveLength(0);

    waConnected = true;
    await s.pollSecurityTargets(61_000);
    expect(sent.some((m) => m.includes('WhatsApp estuvo desconectado') && m.includes('Disco del VPS casi lleno'))).toBe(true);
    // no se reenvía
    await s.pollSecurityTargets(121_000);
    expect(sent.filter((m) => m.includes('WhatsApp estuvo desconectado'))).toHaveLength(1);
  });
});
