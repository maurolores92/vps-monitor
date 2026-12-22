import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MetricsStoreService } from './metrics-store.service';
import type { MonitorSnapshotDto } from '../docker/docker-stats.util';
import { mockOf } from '../testing/mock-of';
import type { DockerStatsService } from '../docker/docker-stats.service';

describe('MetricsStoreService', () => {
  const buildSnapshot = (
    isoTimestamp: string,
    cpuPercent: number,
    ramUsedMb: number,
  ): MonitorSnapshotDto => ({
    timestamp: isoTimestamp,
    host: {
      hostname: 'vps-prod',
      osName: 'Ubuntu',
      dockerVersion: '27.0',
      mode: 'docker',
      cpuCount: 4,
      cpuPercentTotal: cpuPercent,
      loadAvg1m: 0.5,
      ramTotalMb: 8192,
      ramUsedContainersMb: ramUsedMb,
      ramPercentContainers: 10,
      containersTotal: 1,
      containersRunning: 1,
      containersStopped: 0,
      uptimeSec: 120,
    },
    containers: [
      {
        id: 'abc123456789',
        shortId: 'abc123456789',
        name: 'tienda_api',
        image: 'node:24',
        project: 'Tienda Online',
        state: 'running',
        status: 'Up 1 hour',
        health: 'healthy',
        createdAt: 1000,
        cpuPercent,
        ramUsedMb,
        ramLimitMb: 4096,
        ramPercent: 10,
        netRxMb: 1,
        netTxMb: 1,
        blockReadMb: 0,
        blockWriteMb: 0,
        pids: 12,
      },
    ],
  });

  it('caps history length at maxPoints and returns requested window', () => {
    const dockerServiceMock = mockOf<DockerStatsService>({
      collectSnapshot: jest.fn(),
    });
    const store = new MetricsStoreService(dockerServiceMock, 3, 3000);

    const now = Date.now();
    store.recordSnapshot(
      buildSnapshot(new Date(now - 20 * 60 * 1000).toISOString(), 12, 200),
    );
    store.recordSnapshot(
      buildSnapshot(new Date(now - 10 * 60 * 1000).toISOString(), 18, 250),
    );
    store.recordSnapshot(
      buildSnapshot(new Date(now - 2 * 60 * 1000).toISOString(), 25, 300),
    );
    store.recordSnapshot(
      buildSnapshot(new Date(now - 10 * 1000).toISOString(), 32, 340),
    );

    const all30 = store.getHistory(30);
    expect(all30).toHaveLength(3);
    expect(all30[0].hostCpuPercent).toBe(18);
    expect(all30[2].hostCpuPercent).toBe(32);

    const recent5 = store.getHistory(5);
    expect(recent5).toHaveLength(2);
    expect(recent5[0].hostRamUsedMb).toBe(300);
    expect(store.getLatestSnapshot()?.host.cpuPercentTotal).toBe(32);
  });

  it('retains up to 24h in 1-minute buckets, persists to disk, and downsamples safely', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-metrics-24h-'));
    const historyFile = path.join(tmpDir, 'metrics-history-24h.json');
    try {
      const dockerServiceMock = mockOf<DockerStatsService>({
        collectSnapshot: jest.fn(),
      });
      const store = new MetricsStoreService(
        dockerServiceMock,
        1200,
        3000,
        historyFile,
        24,
      );

      const now = Date.now();
      // Simula puntos cada 1 minuto durante 20 horas (1200 minutos)
      for (let m = 20 * 60; m >= 0; m -= 1) {
        const ts = new Date(now - m * 60 * 1000).toISOString();
        store.recordSnapshot(buildSnapshot(ts, 20 + (m % 30), 250 + (m % 100)));
      }

      const points24h = store.getHistory(24 * 60);
      const points12h = store.getHistory(12 * 60);
      const points6h = store.getHistory(6 * 60);
      const points1h = store.getHistory(60);

      expect(points24h.length).toBeGreaterThan(100);
      expect(points24h.length).toBeLessThanOrEqual(240);
      expect(points12h.length).toBeLessThanOrEqual(240);
      expect(points6h.length).toBeLessThanOrEqual(240);
      expect(points1h.length).toBeGreaterThan(30);

      store.stop();
      expect(fs.existsSync(historyFile)).toBe(true);

      const reloaded = new MetricsStoreService(
        dockerServiceMock,
        1200,
        3000,
        historyFile,
        24,
      );
      expect(reloaded.getHistory(24 * 60).length).toBeGreaterThan(100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
