import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import { envConfig } from '../config/env';
import {
  bytesToMb,
  calculateCpuPercent,
  calculateMemoryStats,
  ContainerMetricDto,
  type DockerContainer,
  type DockerStats,
  countEffectiveStoppedContainers,
  detectProjectGroup,
  extractPublicPorts,
  readDiskUsage,
  extractHealthFromStatus,
  extractTraefikDomains,
  MonitorSnapshotDto,
  resolveContainerDisplayName,
  round2,
  sumBlockIo,
  sumNetworkIo,
} from './docker-stats.util';

interface DockerContainerDetail {
  HostConfig?: { Privileged?: boolean };
}

interface DockerInfo {
  Name?: string;
  OperatingSystem?: string;
  ServerVersion?: string;
  NCPU?: number;
  MemTotal?: number;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;

  const runners = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (idx < items.length) {
        const current = idx++;
        results[current] = await worker(items[current]);
      }
    },
  );

  await Promise.all(runners);
  return results;
}

export class DockerStatsService {
  private cachedDockerInfo: {
    hostname: string;
    osName: string;
    dockerVersion: string | null;
    cpus: number;
    totalMemBytes: number;
    fetchedAt: number;
  } | null = null;

  private prevProcessCpu = process.cpuUsage();
  private prevHrTime = process.hrtime.bigint();
  private readonly processStartedAt = Date.now();
  private readonly privilegedById = new Map<string, boolean>();

  /**
   * Ejecuta únicamente peticiones GET de solo lectura contra /var/run/docker.sock.
   */
  private dockerGetJson<T>(apiPath: string, timeoutMs = 2500): Promise<T> {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          socketPath: envConfig.dockerSocketPath,
          path: apiPath,
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            if ((res.statusCode || 500) >= 400) {
              reject(
                new Error(
                  `Docker API ${apiPath} responded with HTTP ${res.statusCode}: ${raw.slice(0, 200)}`,
                ),
              );
              return;
            }
            try {
              resolve(JSON.parse(raw) as T);
            } catch (err) {
              reject(err);
            }
          });
        },
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Timeout calling Docker API ${apiPath}`));
      });
      req.on('error', reject);
      req.end();
    });
  }

  /**
   * Inspecciona solo los contenedores que no vimos antes para conocer
   * HostConfig.Privileged (no viene en /containers/json).
   */
  private async inspectNewContainers(rawContainers: DockerContainer[]) {
    const pending = rawContainers
      .map((c) => String(c?.Id || ''))
      .filter((id) => id && !this.privilegedById.has(id))
      .slice(0, 10);

    await mapWithConcurrency(pending, 3, async (id) => {
      try {
        const detail = await this.dockerGetJson<DockerContainerDetail>(`/containers/${id}/json`, 2500);
        this.privilegedById.set(id, Boolean(detail?.HostConfig?.Privileged));
      } catch {
        // se reintenta en el próximo ciclo
      }
    });
  }

  private pruneInspectCache(rawContainers: DockerContainer[]) {
    const alive = new Set(rawContainers.map((c) => String(c?.Id || '')));
    for (const id of this.privilegedById.keys()) {
      if (!alive.has(id)) this.privilegedById.delete(id);
    }
  }

  private async getDockerHostInfo() {
    const now = Date.now();
    if (this.cachedDockerInfo && now - this.cachedDockerInfo.fetchedAt < 60_000) {
      return this.cachedDockerInfo;
    }

    const info = await this.dockerGetJson<DockerInfo>('/info', 2000);
    this.cachedDockerInfo = {
      hostname: String(info?.Name || os.hostname()),
      osName: String(info?.OperatingSystem || os.type()),
      dockerVersion: info?.ServerVersion ? String(info.ServerVersion) : null,
      cpus: Number(info?.NCPU || os.cpus().length || 1),
      totalMemBytes: Number(info?.MemTotal || os.totalmem() || 0),
      fetchedAt: now,
    };
    return this.cachedDockerInfo;
  }

  private isDockerSocketAvailable(): boolean {
    if (process.platform === 'win32') {
      return envConfig.dockerSocketPath.startsWith('\\\\.\\pipe\\');
    }
    return fs.existsSync(envConfig.dockerSocketPath);
  }

  private collectHostFallbackSnapshot(): MonitorSnapshotDto {
    const currentCpu = process.cpuUsage(this.prevProcessCpu);
    const currentHr = process.hrtime.bigint();
    const elapsedUs = Number(currentHr - this.prevHrTime) / 1000;
    this.prevProcessCpu = process.cpuUsage();
    this.prevHrTime = currentHr;

    const cpuCount = os.cpus().length || 1;
    const processCpuPct =
      elapsedUs > 0
        ? Math.min(
            100,
            round2(((currentCpu.user + currentCpu.system) / (elapsedUs * cpuCount)) * 100),
          )
        : 0;

    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedHostBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const procMem = process.memoryUsage();
    const procRamMb = bytesToMb(procMem.rss);
    const hostTotalMb = bytesToMb(totalMemBytes);
    const hostUsedMb = bytesToMb(usedHostBytes);
    const load1m = round2(os.loadavg()?.[0] || 0);
    const hostCpuEstimate = round2(
      Math.min(100, Math.max(processCpuPct, (load1m / cpuCount) * 100)),
    );

    const selfContainer: ContainerMetricDto = {
      id: 'local-monitor-process',
      shortId: 'local-dev',
      name: 'monitor-local-dev (sin Docker socket)',
      image: `node:${process.version}`,
      project: 'Desarrollo Local',
      state: 'running',
      status: 'Up (modo fallback local)',
      health: 'healthy',
      createdAt: Math.floor(this.processStartedAt / 1000),
      cpuPercent: processCpuPct,
      ramUsedMb: procRamMb,
      ramLimitMb: hostTotalMb,
      ramPercent: hostTotalMb > 0 ? round2((procRamMb / hostTotalMb) * 100) : 0,
      netRxMb: 0,
      netTxMb: 0,
      blockReadMb: 0,
      blockWriteMb: 0,
      pids: 1,
    };

    return {
      timestamp: new Date().toISOString(),
      host: {
        hostname: os.hostname(),
        osName: `${os.type()} ${os.release()}`,
        dockerVersion: null,
        mode: 'host-fallback',
        cpuCount,
        cpuPercentTotal: hostCpuEstimate,
        loadAvg1m: load1m,
        ramTotalMb: hostTotalMb,
        ramUsedContainersMb: hostUsedMb,
        ramPercentContainers:
          hostTotalMb > 0 ? round2((hostUsedMb / hostTotalMb) * 100) : 0,
        containersTotal: 1,
        containersRunning: 1,
        containersStopped: 0,
        uptimeSec: Math.floor((Date.now() - this.processStartedAt) / 1000),
      },
      containers: [selfContainer],
    };
  }

  async collectSnapshot(): Promise<MonitorSnapshotDto> {
    if (!this.isDockerSocketAvailable()) {
      return this.collectHostFallbackSnapshot();
    }

    try {
      const [hostInfo, rawContainers] = await Promise.all([
        this.getDockerHostInfo(),
        this.dockerGetJson<DockerContainer[]>('/containers/json?all=1', 2500),
      ]);

      const running = rawContainers.filter(
        (c) => String(c?.State || '').toLowerCase() === 'running',
      );

      const statsById = new Map<string, DockerStats | null>();
      await mapWithConcurrency(running, 6, async (c) => {
        try {
          const stats = await this.dockerGetJson<DockerStats>(
            `/containers/${c.Id}/stats?stream=false`,
            3000,
          );
          statsById.set(c.Id, stats);
        } catch {
          statsById.set(c.Id, null);
        }
      });

      const containers: ContainerMetricDto[] = rawContainers.map((c) => {
        const cleanName = String(c?.Names?.[0] || c?.Id?.slice(0, 12) || 'container')
          .replace(/^\/+/, '')
          .trim();
        const labels = (c?.Labels || {}) as Record<string, string>;
        const state = String(c?.State || 'unknown').toLowerCase();
        const statusText = String(c?.Status || state);
        const rawStats = statsById.get(c.Id);

        const cpuPercent = rawStats ? calculateCpuPercent(rawStats) : 0;
        const mem = rawStats
          ? calculateMemoryStats(rawStats, hostInfo.totalMemBytes)
          : {
              ramUsedMb: 0,
              ramLimitMb: bytesToMb(hostInfo.totalMemBytes),
              ramPercent: 0,
            };
        const net = rawStats ? sumNetworkIo(rawStats) : { netRxMb: 0, netTxMb: 0 };
        const blk = rawStats
          ? sumBlockIo(rawStats)
          : { blockReadMb: 0, blockWriteMb: 0 };

        const image = String(c?.Image || '');
        const domains = extractTraefikDomains(labels);
        const composeProject =
          String(
            labels['coolify.projectName'] ||
              labels['com.docker.compose.project'] ||
              '',
          ).trim() || null;

        return {
          id: String(c.Id),
          shortId: String(c.Id).slice(0, 12),
          name: cleanName,
          displayName: resolveContainerDisplayName(
            cleanName,
            labels,
            envConfig.containerAliases,
            image,
          ),
          domains,
          composeProject,
          image,
          project: detectProjectGroup(cleanName, labels, {
            image,
            domains,
            customRules: envConfig.projectGroupRules,
          }),
          state,
          status: statusText,
          health: extractHealthFromStatus(statusText),
          createdAt: Number(c?.Created || 0),
          cpuPercent,
          ramUsedMb: mem.ramUsedMb,
          ramLimitMb: mem.ramLimitMb,
          ramPercent: mem.ramPercent,
          netRxMb: net.netRxMb,
          netTxMb: net.netTxMb,
          blockReadMb: blk.blockReadMb,
          blockWriteMb: blk.blockWriteMb,
          pids: Number(rawStats?.pids_stats?.current || 0),
          publicPorts: extractPublicPorts(c?.Ports),
          managedByCoolify: String(labels['coolify.managed'] || '') === 'true',
          privileged: this.privilegedById.get(String(c.Id)) ?? null,
        };
      });

      await this.inspectNewContainers(rawContainers);
      this.pruneInspectCache(rawContainers);

      containers.sort((a, b) => {
        if (a.state === 'running' && b.state !== 'running') return -1;
        if (a.state !== 'running' && b.state === 'running') return 1;
        return b.ramUsedMb - a.ramUsedMb;
      });

      const cpuPercentTotal = Math.min(
        100,
        round2(containers.reduce((acc, c) => acc + c.cpuPercent, 0)),
      );
      const ramUsedContainersMb = round2(
        containers.reduce((acc, c) => acc + c.ramUsedMb, 0),
      );
      const ramTotalMb = bytesToMb(hostInfo.totalMemBytes);

      return {
        timestamp: new Date().toISOString(),
        host: {
          hostname: hostInfo.hostname,
          osName: hostInfo.osName,
          dockerVersion: hostInfo.dockerVersion,
          mode: 'docker',
          cpuCount: hostInfo.cpus,
          cpuPercentTotal,
          loadAvg1m: round2(os.loadavg()?.[0] || 0),
          ramTotalMb,
          ramUsedContainersMb,
          ramPercentContainers:
            ramTotalMb > 0 ? round2((ramUsedContainersMb / ramTotalMb) * 100) : 0,
          containersTotal: containers.length,
          containersRunning: running.length,
          containersStopped: countEffectiveStoppedContainers(containers),
          uptimeSec: Math.floor((Date.now() - this.processStartedAt) / 1000),
          ...readDiskUsage(envConfig.diskPath),
        },
        containers,
      };
    } catch {
      return this.collectHostFallbackSnapshot();
    }
  }
}
