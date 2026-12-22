import type { MonitorSnapshotDto } from '../docker/docker-stats.util';
import { DbMonitorService, isPrivateOrLocalIp } from './db-monitor.service';

describe('DbMonitorService', () => {
  it('identifies private Docker/LAN IPs vs public IPs accurately', () => {
    expect(isPrivateOrLocalIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrLocalIp('10.0.1.5')).toBe(true);
    expect(isPrivateOrLocalIp('172.18.0.4/32')).toBe(true);
    expect(isPrivateOrLocalIp('192.168.1.50')).toBe(true);
    expect(isPrivateOrLocalIp('::ffff:172.20.0.2')).toBe(true);
    expect(isPrivateOrLocalIp(null)).toBe(true);

    expect(isPrivateOrLocalIp('203.0.113.10')).toBe(false);
    expect(isPrivateOrLocalIp('45.99.10.2/32')).toBe(false);
  });

  it('polls pg_stat_activity per project and detects public IPs and slow queries', async () => {
    const mockPool = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('SHOW max_connections')) {
          return { rows: [{ max_connections: '100' }] };
        }
        if (sql.includes('pg_stat_activity')) {
          return {
            rows: [
              {
                pid: 101,
                usename: 'postgres',
                datname: 'tienda',
                client_addr: '172.18.0.5/32',
                application_name: 'node-api',
                state: 'active',
                wait_event_type: null,
                duration_sec: 0.2,
                query_preview: 'SELECT 1',
              },
              {
                pid: 202,
                usename: 'attacker',
                datname: 'tienda',
                client_addr: '45.99.10.2/32',
                application_name: 'psql',
                state: 'active',
                wait_event_type: 'Lock',
                duration_sec: 18.4,
                query_preview: 'SELECT * FROM users',
              },
            ],
          };
        }
        return {
          rows: [
            {
              total_bytes: 52428800,
              commits: 1000,
              rollbacks: 3,
              deadlocks: 1,
            },
          ],
        };
      }),
      end: jest.fn(async () => undefined),
    };

    const service = new DbMonitorService(
      () => [
        {
          project: 'Tienda Online',
          connectionString: 'postgres://user:secret@postgres:5432/tienda',
        },
      ],
      () => mockPool,
    );

    const results = await service.pollAll();
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      project: 'Tienda Online',
      reachable: true,
      targetHost: 'postgres:5432/tienda',
      totalConnections: 2,
      activeConnections: 2,
      waitingConnections: 1,
      maxConnections: 100,
      publicConnections: 1,
      publicClientIps: ['45.99.10.2'],
      totalSizeMb: 50,
      rollbacks: 3,
      deadlocks: 1,
    });
    expect(results[0].longRunningQueries).toHaveLength(1);
    expect(results[0].longRunningQueries[0].pid).toBe(202);
    expect(mockPool.query).toHaveBeenCalledWith(
      expect.stringContaining('INNER JOIN pg_database d ON d.oid = s.datid'),
    );

    const snapshot: MonitorSnapshotDto = {
      timestamp: new Date().toISOString(),
      host: {
        hostname: 'vps',
        osName: 'Linux',
        dockerVersion: '27',
        mode: 'docker',
        cpuCount: 4,
        cpuPercentTotal: 10,
        loadAvg1m: 0.2,
        ramTotalMb: 8000,
        ramUsedContainersMb: 1000,
        ramPercentContainers: 12,
        containersTotal: 2,
        containersRunning: 2,
        containersStopped: 0,
        uptimeSec: 100,
      },
      containers: [
        {
          id: '1',
          shortId: '1',
          name: 'abcd1234adbd0a3d1a5880c8',
          displayName: 'Tienda Online Postgres',
          image: 'postgres:16',
          project: 'Tienda Online',
          state: 'running',
          status: 'Up 2 weeks',
          health: 'healthy',
          createdAt: 100,
          cpuPercent: 1.2,
          ramUsedMb: 172,
          ramLimitMb: 8000,
          ramPercent: 2,
          netRxMb: 10,
          netTxMb: 20,
          blockReadMb: 0,
          blockWriteMb: 0,
          pids: 15,
        },
        {
          id: '2',
          shortId: '2',
          name: 'postgresql-n8nv8rtfp9p9mecyapyktvj',
          displayName: 'n8n Postgres',
          image: 'postgres:16',
          project: 'n8n Automatizaciones',
          state: 'running',
          status: 'Up 3 weeks',
          health: 'healthy',
          createdAt: 100,
          cpuPercent: 0.3,
          ramUsedMb: 31,
          ramLimitMb: 8000,
          ramPercent: 0.4,
          netRxMb: 5,
          netTxMb: 6,
          blockReadMb: 0,
          blockWriteMb: 0,
          pids: 7,
        },
      ],
    };

    const combined = service.getCombinedStatus(snapshot);
    expect(combined.projects).toHaveLength(2);
    expect(combined.projects[0].project).toBe('Tienda Online');
    expect(combined.projects[0].sqlMetrics?.publicConnections).toBe(1);
    expect(combined.projects[1].project).toBe('n8n Automatizaciones');
    expect(combined.projects[1].container?.name).toBe('n8n Postgres');
    expect(combined.projects[1].sqlMetrics).toBeNull();

    await service.shutdown();
  });
});
