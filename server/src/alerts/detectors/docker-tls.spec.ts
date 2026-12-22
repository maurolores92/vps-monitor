import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ContainerMetricDto } from '../../docker/docker-stats.util';
import { DockerChangeDetector } from './docker-change-detector';

const container = (over: Partial<ContainerMetricDto>): ContainerMetricDto => ({
  id: 'id-1',
  shortId: 'id-1',
  name: 'api',
  image: 'node:24',
  project: 'Tienda',
  state: 'running',
  status: 'Up',
  health: null,
  createdAt: 1,
  cpuPercent: 0,
  ramUsedMb: 0,
  ramLimitMb: 0,
  ramPercent: 0,
  netRxMb: 0,
  netTxMb: 0,
  blockReadMb: 0,
  blockWriteMb: 0,
  pids: 1,
  managedByCoolify: true,
  publicPorts: [],
  privileged: false,
  ...over,
});

describe('DockerChangeDetector', () => {
  it('alerts on a new container not managed by Coolify, but not on the baseline', () => {
    const detector = new DockerChangeDetector(['443/tcp']);
    const baseline = detector.evaluate([container({ id: 'a', managedByCoolify: false })]);

    const alerts = detector.evaluate([
      container({ id: 'a', managedByCoolify: false }),
      container({ id: 'b', name: 'miner', managedByCoolify: false }),
      container({ id: 'c', name: 'front', managedByCoolify: true }),
    ]);

    expect(baseline).toHaveLength(0);
    expect(alerts.map((a) => a.key)).toEqual(['docker-unmanaged:miner']);
  });

  it('alerts once on privileged containers and non-allowed public ports, also after restart', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vps-monitor-docker-'));
    const stateFile = path.join(tmp, 'findings.json');
    const c = container({ id: 'p', name: 'pg', privileged: true, publicPorts: ['443/tcp', '5432/tcp'] });
    const detector = new DockerChangeDetector(['443/tcp'], stateFile);

    const first = detector.evaluate([c]);
    const again = detector.evaluate([c]);
    const afterRestart = new DockerChangeDetector(['443/tcp'], stateFile).evaluate([c]);

    expect(first.map((a) => a.severity)).toEqual(['critical', 'warning']);
    expect(first[1].message).toContain('5432/tcp');
    expect(again).toHaveLength(0);
    expect(afterRestart).toHaveLength(0);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('does not re-alert a public port when Coolify redeploys the service with a new container id', () => {
    let now = 0;
    const detector = new DockerChangeDetector([], null, () => now);
    const deploy = (id: string, stamp: string) =>
      container({ id, name: `front-abc123-${stamp}`, publicPorts: ['3000/tcp'] });

    const first = detector.evaluate([deploy('c1', '20261206T101000')]);
    now += 60 * 60 * 1000;
    const redeploy = detector.evaluate([deploy('c2', '20261206T113100')]);
    now += 25 * 60 * 60 * 1000;
    detector.evaluate([]);
    const muchLater = detector.evaluate([deploy('c3', '20261207T130000')]);

    expect(first).toHaveLength(1);
    expect(redeploy).toHaveLength(0);
    expect(muchLater).toHaveLength(1);
  });

  it('ignores buildx helper containers', () => {
    const detector = new DockerChangeDetector([]);
    detector.evaluate([]);

    const alerts = detector.evaluate([
      container({ id: 'x', name: 'buildx_buildkit_coolify-railpack0', managedByCoolify: false, privileged: true }),
    ]);

    expect(alerts).toHaveLength(0);
  });
});
