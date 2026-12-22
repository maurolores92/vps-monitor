import {
  calculateCpuPercent,
  calculateMemoryStats,
  detectProjectGroup,
  extractHealthFromStatus,
  extractTraefikDomains,
  parseContainerAliases,
  parseProjectGroupRules,
  resolveContainerDisplayName,
  sumBlockIo,
  sumNetworkIo,
} from './docker-stats.util';

describe('docker-stats.util', () => {
  it('calculates container CPU percent normalized to 0-100% of total VPS capacity', () => {
    const pct = calculateCpuPercent({
      cpu_stats: {
        cpu_usage: { total_usage: 2_500_000_000 },
        system_cpu_usage: 20_000_000_000,
        online_cpus: 2,
      },
      precpu_stats: {
        cpu_usage: { total_usage: 2_000_000_000 },
        system_cpu_usage: 10_000_000_000,
      },
    });

    // (0.5 / 10) * 100 = 5% of total 2-vCPU capacity (never > 100%)
    expect(pct).toBe(5);

    const capped = calculateCpuPercent({
      cpu_stats: {
        cpu_usage: { total_usage: 25_000_000_000 },
        system_cpu_usage: 20_000_000_000,
        online_cpus: 2,
      },
      precpu_stats: {
        cpu_usage: { total_usage: 10_000_000_000 },
        system_cpu_usage: 10_000_000_000,
      },
    });
    expect(capped).toBe(100);
  });

  it('calculates active memory subtracting cgroup v2 inactive_file or v1 cache', () => {
    const cgroupV2 = calculateMemoryStats({
      memory_stats: {
        usage: 300 * 1024 * 1024,
        limit: 1000 * 1024 * 1024,
        stats: { inactive_file: 50 * 1024 * 1024 },
      },
    });
    expect(cgroupV2).toEqual({
      ramUsedMb: 250,
      ramLimitMb: 1000,
      ramPercent: 25,
    });

    const cgroupV1 = calculateMemoryStats({
      memory_stats: {
        usage: 200 * 1024 * 1024,
        limit: 500 * 1024 * 1024,
        stats: { cache: 100 * 1024 * 1024 },
      },
    });
    expect(cgroupV1).toEqual({
      ramUsedMb: 100,
      ramLimitMb: 500,
      ramPercent: 20,
    });
  });

  it('detects project groups from Traefik domains, Coolify/Compose labels, custom rules, or names', () => {
    expect(
      detectProjectGroup('/tienda-backend-123', {
        'coolify.projectName': 'Tienda Online',
      }),
    ).toBe('Tienda Online');
    expect(detectProjectGroup('/tienda_api')).toBe('tienda');
    expect(detectProjectGroup('/vps_monitor')).toBe('VPS Monitor');
    expect(
      detectProjectGroup('/monitor-abcd12344237a5b0eac11512-20261126', {
        'coolify.projectName': 'tienda',
      }),
    ).toBe('VPS Monitor');
    expect(
      detectProjectGroup(
        '/front-abcd1234fde9b54f59fca134',
        {
          'coolify.projectName': 'produccion',
          'traefik.http.routers.http-0.rule': 'Host(`turnos.example.com`)',
        },
        { customRules: parseProjectGroupRules('Turnos=turnos.example.com') },
      ),
    ).toBe('Turnos');
    expect(
      resolveContainerDisplayName('/api-abcd123487617e37a9971563', {
        'coolify.name': 'api-abcd123487617e37a9971563',
        'coolify.serviceName': 'tienda-tienda-backend',
      }),
    ).toBe('tienda-tienda-backend');
    expect(
      detectProjectGroup('/coolify-db', {
        'com.docker.compose.project': 'source',
      }),
    ).toBe('Servidor / Coolify');
    expect(
      detectProjectGroup('/tienda_prometheus', {
        'com.docker.compose.project': 'monitoring',
      }),
    ).toBe('Monitoring Legacy');
    expect(detectProjectGroup('/facturacion-worker')).toBe('facturacion');
    expect(
      detectProjectGroup('/otro-backend', {
        'com.docker.compose.project': 'abcd1234f54c4710099a54ad',
      }),
    ).toBe('otro');

    const rules = parseProjectGroupRules(
      'Tienda Online=tienda-api,tienda_db;Otro Proyecto=otro,miapp',
    );
    expect(
      detectProjectGroup('/tienda_db', {}, { customRules: rules }),
    ).toBe('Tienda Online');
    expect(
      detectProjectGroup('/postgres-prod', {}, { image: 'miapp/api:latest', customRules: rules }),
    ).toBe('Otro Proyecto');

    expect(
      extractTraefikDomains({
        'traefik.http.routers.r1.rule': 'Host(`api.example.com`) && PathPrefix(`/api`)',
      }),
    ).toEqual(['api.example.com']);

    const aliases = parseContainerAliases('abcd1234f419b81024fa1bee=Tienda Web');
    expect(
      resolveContainerDisplayName('abcd1234f419b81024fa1bee-20261125', {}, aliases),
    ).toBe('Tienda Web');
  });

  it('extracts network, block IO, and health status', () => {
    expect(
      sumNetworkIo({
        networks: {
          eth0: { rx_bytes: 5 * 1024 * 1024, tx_bytes: 2 * 1024 * 1024 },
        },
      }),
    ).toEqual({ netRxMb: 5, netTxMb: 2 });

    expect(
      sumBlockIo({
        blkio_stats: {
          io_service_bytes_recursive: [
            { op: 'Read', value: 4 * 1024 * 1024 },
            { op: 'Write', value: 1 * 1024 * 1024 },
          ],
        },
      }),
    ).toEqual({ blockReadMb: 4, blockWriteMb: 1 });

    expect(extractHealthFromStatus('Up 3 hours (healthy)')).toBe('healthy');
    expect(extractHealthFromStatus('Up 10 seconds (health: starting)')).toBe('starting');
    expect(extractHealthFromStatus('Up 2 days')).toBeNull();
  });
});
