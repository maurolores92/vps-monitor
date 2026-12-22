import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketIOServer } from 'socket.io';
import { envConfig } from '../config/env';
import type { MonitorSnapshotDto } from '../docker/docker-stats.util';
import type { DockerStatsService } from '../docker/docker-stats.service';

export interface HistoryPointDto {
  timestamp: string;
  hostCpuPercent: number;
  hostRamUsedMb: number;
  hostRamTotalMb: number;
  containersRunning: number;
  perContainer: Record<
    string,
    {
      name: string;
      project: string;
      cpuPercent: number;
      ramUsedMb: number;
      ramPercent: number;
    }
  >;
}

const MAX_CHART_POINTS = 240;

function downsamplePoints(
  points: HistoryPointDto[],
  targetCount = MAX_CHART_POINTS,
): HistoryPointDto[] {
  if (points.length <= targetCount) return points;
  const result: HistoryPointDto[] = [];
  const step = (points.length - 1) / (targetCount - 1);
  for (let i = 0; i < targetCount; i += 1) {
    const idx = Math.min(points.length - 1, Math.round(i * step));
    result.push(points[idx]);
  }
  return result;
}

export class MetricsStoreService {
  private latestSnapshot: MonitorSnapshotDto | null = null;
  private history: HistoryPointDto[] = [];
  private longTermBuckets: HistoryPointDto[] = [];
  private lastBucketMinute = -1;
  private lastPersistedAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private io: SocketIOServer | null = null;
  private snapshotListener:
    | ((snapshot: MonitorSnapshotDto) => void | Promise<void>)
    | null = null;

  private readonly enableLongTerm: boolean;
  private readonly maxLongTermBuckets: number;

  constructor(
    private readonly dockerStatsService: DockerStatsService,
    private readonly maxPoints = envConfig.historyMaxPoints,
    private readonly pollIntervalMs = envConfig.pollIntervalMs,
    private readonly persistFilePath: string | null = envConfig.metricsHistoryFile,
    retentionHours = envConfig.historyRetentionHours,
  ) {
    this.enableLongTerm = this.maxPoints >= 60;
    this.maxLongTermBuckets = Math.max(60, retentionHours * 60);
    if (this.enableLongTerm && this.persistFilePath) {
      this.loadLongTermFromDisk();
    }
  }

  attachSocketServer(io: SocketIOServer) {
    this.io = io;
  }

  attachSnapshotListener(
    listener: (snapshot: MonitorSnapshotDto) => void | Promise<void>,
  ) {
    this.snapshotListener = listener;
  }

  async start() {
    this.stopped = false;
    await this.pollOnce();
    this.scheduleNext();
  }

  stop() {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.enableLongTerm && this.persistFilePath) {
      this.saveLongTermToDisk();
    }
  }

  private scheduleNext() {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      await this.pollOnce();
      this.scheduleNext();
    }, this.pollIntervalMs);
  }

  async pollOnce(): Promise<MonitorSnapshotDto> {
    const snapshot = await this.dockerStatsService.collectSnapshot();
    this.recordSnapshot(snapshot);

    if (this.io && this.io.sockets.sockets.size > 0) {
      this.io.emit('metrics:update', snapshot);
    }

    if (this.snapshotListener) {
      void Promise.resolve(this.snapshotListener(snapshot)).catch((err) => {
        console.error('[MetricsStore] Snapshot listener error:', err);
      });
    }

    return snapshot;
  }

  recordSnapshot(snapshot: MonitorSnapshotDto) {
    this.latestSnapshot = snapshot;

    const perContainer: HistoryPointDto['perContainer'] = {};
    for (const c of snapshot.containers) {
      if (c.state === 'running') {
        perContainer[c.shortId] = {
          name: c.displayName || c.name,
          project: c.project,
          cpuPercent: c.cpuPercent,
          ramUsedMb: c.ramUsedMb,
          ramPercent: c.ramPercent,
        };
      }
    }

    const point: HistoryPointDto = {
      timestamp: snapshot.timestamp,
      hostCpuPercent: snapshot.host.cpuPercentTotal,
      hostRamUsedMb: snapshot.host.ramUsedContainersMb,
      hostRamTotalMb: snapshot.host.ramTotalMb,
      containersRunning: snapshot.host.containersRunning,
      perContainer,
    };

    this.history.push(point);

    if (this.history.length > this.maxPoints) {
      this.history.splice(0, this.history.length - this.maxPoints);
    }

    if (this.enableLongTerm) {
      const tsMs = new Date(point.timestamp).getTime();
      if (Number.isFinite(tsMs)) {
        const minuteKey = Math.floor(tsMs / 60_000);
        if (minuteKey > this.lastBucketMinute) {
          this.longTermBuckets.push(point);
          this.lastBucketMinute = minuteKey;
          if (this.longTermBuckets.length > this.maxLongTermBuckets) {
            this.longTermBuckets.splice(
              0,
              this.longTermBuckets.length - this.maxLongTermBuckets,
            );
          }
          if (this.persistFilePath && tsMs - this.lastPersistedAt >= 60_000) {
            this.saveLongTermToDisk();
            this.lastPersistedAt = tsMs;
          }
        }
      }
    }
  }

  getLatestSnapshot(): MonitorSnapshotDto | null {
    return this.latestSnapshot;
  }

  getHistory(minutes = 15): HistoryPointDto[] {
    const safeMinutes = Math.max(1, Math.min(24 * 60, minutes));
    const cutoff = Date.now() - safeMinutes * 60 * 1000;

    if (!this.enableLongTerm || this.longTermBuckets.length === 0) {
      const filtered = this.history.filter(
        (point) => new Date(point.timestamp).getTime() >= cutoff,
      );
      return downsamplePoints(filtered);
    }

    if (safeMinutes > 60) {
      const buckets = this.longTermBuckets.filter(
        (point) => new Date(point.timestamp).getTime() >= cutoff,
      );
      const latest = this.history[this.history.length - 1];
      if (latest) {
        const latestTs = new Date(latest.timestamp).getTime();
        const lastBucketTs =
          buckets.length > 0
            ? new Date(buckets[buckets.length - 1].timestamp).getTime()
            : 0;
        if (latestTs > lastBucketTs && latestTs >= cutoff) {
          buckets.push(latest);
        }
      }
      return downsamplePoints(buckets);
    }

    const oldestHighResTs =
      this.history.length > 0
        ? new Date(this.history[0].timestamp).getTime()
        : Number.POSITIVE_INFINITY;

    const olderBuckets = this.longTermBuckets.filter((point) => {
      const ts = new Date(point.timestamp).getTime();
      return ts >= cutoff && ts < oldestHighResTs;
    });

    const recentHighRes = this.history.filter(
      (point) => new Date(point.timestamp).getTime() >= cutoff,
    );

    return downsamplePoints([...olderBuckets, ...recentHighRes]);
  }

  private loadLongTermFromDisk() {
    if (!this.persistFilePath) return;
    try {
      if (!fs.existsSync(this.persistFilePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.persistFilePath, 'utf8'));
      if (!Array.isArray(parsed)) return;

      const cutoff =
        Date.now() - this.maxLongTermBuckets * 60 * 1000;
      this.longTermBuckets = parsed.filter(
        (p) =>
          p &&
          typeof p.timestamp === 'string' &&
          new Date(p.timestamp).getTime() >= cutoff,
      );

      if (this.longTermBuckets.length > 0) {
        const lastTs = new Date(
          this.longTermBuckets[this.longTermBuckets.length - 1].timestamp,
        ).getTime();
        if (Number.isFinite(lastTs)) {
          this.lastBucketMinute = Math.floor(lastTs / 60_000);
        }
      }
    } catch {
      this.longTermBuckets = [];
    }
  }

  private saveLongTermToDisk() {
    if (!this.persistFilePath) return;
    try {
      fs.mkdirSync(path.dirname(this.persistFilePath), { recursive: true });
      fs.writeFileSync(
        this.persistFilePath,
        JSON.stringify(this.longTermBuckets),
        'utf8',
      );
    } catch (err) {
      console.warn('[MetricsStore] No se pudo guardar historial 24h:', err);
    }
  }
}
