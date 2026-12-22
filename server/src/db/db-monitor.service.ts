import net from 'node:net';
import { Pool } from 'pg';
import { DbMonitorTargetConfig, envConfig } from '../config/env';
import type { ContainerMetricDto, MonitorSnapshotDto } from '../docker/docker-stats.util';
import { errorMessage } from '../shared/errors';

export interface DbSessionDto {
  pid: number;
  database: string;
  username: string;
  clientAddr: string | null;
  isPublicIp: boolean;
  applicationName: string | null;
  state: string;
  waitEventType: string | null;
  durationSec: number;
  queryPreview: string;
}

export interface DbTargetMetricsDto {
  project: string;
  configured: boolean;
  reachable: boolean;
  targetHost: string | null;
  latencyMs: number | null;
  error: string | null;
  totalConnections: number;
  activeConnections: number;
  idleConnections: number;
  waitingConnections: number;
  maxConnections: number;
  publicConnections: number;
  publicClientIps: string[];
  longRunningQueries: DbSessionDto[];
  sessions: DbSessionDto[];
  totalSizeMb: number;
  commits: number;
  rollbacks: number;
  deadlocks: number;
  /** Roles de PostgreSQL (sin los internos pg_*). null = no se pudo leer. */
  roles?: DbRoleDto[] | null;
  checkedAt: string | null;
}

export interface DbRoleDto {
  name: string;
  superuser: boolean;
  canLogin: boolean;
}

export interface ProjectDatabaseOverviewDto {
  project: string;
  container: {
    shortId: string;
    name: string;
    image: string;
    state: string;
    status: string;
    health: string | null;
    cpuPercent: number;
    ramUsedMb: number;
    ramLimitMb: number;
    ramPercent: number;
    netRxMb: number;
    netTxMb: number;
    pids: number;
  } | null;
  sqlMetrics: DbTargetMetricsDto | null;
}

export interface DatabasesStatusResponseDto {
  checkedAt: string;
  projects: ProjectDatabaseOverviewDto[];
}

type DbRow = Record<string, unknown>;

export interface PoolLike {
  query: (text: string) => Promise<{ rows: DbRow[] }>;
  end: () => Promise<void>;
}

const DEFAULT_POOL_FACTORY = (connectionString: string): PoolLike => {
  const pool = new Pool({
    connectionString,
    max: 3,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 15000,
    statement_timeout: 5000,
  });
  pool.on('error', (err) => {
    console.warn(`[DB Monitor] Pool idle client error: ${errorMessage(err)}`);
  });
  return pool;
};

export function isPrivateOrLocalIp(rawIp?: string | null): boolean {
  if (!rawIp) return true;
  const ip = String(rawIp).trim().split('/')[0].replace(/^::ffff:/i, '');
  if (!ip) return true;
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;

  const ipType = net.isIP(ip);
  if (ipType === 4) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }

  if (ipType === 6) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    );
  }

  return true;
}

function maskConnectionHost(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    return `${parsed.hostname}:${parsed.port || '5432'}/${parsed.pathname.replace(/^\/+/, '') || 'postgres'}`;
  } catch {
    return 'postgres://***';
  }
}

function isPostgresContainer(c: ContainerMetricDto): boolean {
  const name = `${c.name} ${c.displayName || ''}`.toLowerCase();
  const image = (c.image || '').toLowerCase();
  if (image.includes('postgres-exporter') || image.includes('pgadmin')) {
    return false;
  }
  return image.includes('postgres') || name.includes('postgres');
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export class DbMonitorService {
  private pools = new Map<string, PoolLike>();
  private latestByProject = new Map<string, DbTargetMetricsDto>();

  constructor(
    private readonly targetsProvider: () => DbMonitorTargetConfig[] = () =>
      envConfig.dbMonitors,
    private readonly poolFactory: (conn: string) => PoolLike = DEFAULT_POOL_FACTORY,
  ) {}

  getTargets(): DbMonitorTargetConfig[] {
    return this.targetsProvider();
  }

  hasConfiguredTargets(): boolean {
    return this.getTargets().length > 0;
  }

  async checkAllOnStartup(): Promise<void> {
    const targets = this.getTargets();
    if (targets.length === 0) {
      console.log(
        '[DB Monitor] Sin URLs SQL configuradas (DB_MONITORS o <PROYECTO>_DB_URL). Se muestran métricas Docker de cada Postgres.',
      );
      return;
    }

    const results = await this.pollAll();
    for (const r of results) {
      if (r.reachable) {
        console.log(
          `[DB Monitor] [${r.project}] CONEXION EXITOSA (${r.targetHost}) -> activas=${r.activeConnections}/${r.maxConnections}, publicas=${r.publicConnections}, tamaño=${r.totalSizeMb} MB (${r.latencyMs}ms)`,
        );
      } else {
        console.error(
          `[DB Monitor] [${r.project}] ERROR DE CONEXION (${r.targetHost}): ${r.error}`,
        );
      }
    }
  }

  async pollAll(): Promise<DbTargetMetricsDto[]> {
    const targets = this.getTargets();
    if (targets.length === 0) {
      return [];
    }

    const results = await Promise.all(
      targets.map((target) => this.pollSingleTarget(target)),
    );
    return results;
  }

  getLatestSqlMetrics(): DbTargetMetricsDto[] {
    return Array.from(this.latestByProject.values());
  }

  getCombinedStatus(snapshot: MonitorSnapshotDto | null): DatabasesStatusResponseDto {
    const containers = snapshot?.containers || [];
    const pgContainers = containers.filter(isPostgresContainer);
    const sqlMap = new Map<string, DbTargetMetricsDto>();

    for (const target of this.getTargets()) {
      const existing = this.latestByProject.get(target.project);
      if (existing) {
        sqlMap.set(target.project, existing);
      }
    }

    const projectOrder = new Set<string>();
    for (const c of pgContainers) projectOrder.add(c.project);
    for (const key of sqlMap.keys()) projectOrder.add(key);

    const projects: ProjectDatabaseOverviewDto[] = [];
    for (const project of projectOrder) {
      const container = pgContainers.find((c) => c.project === project) || null;
      const sqlMetrics = sqlMap.get(project) || null;

      projects.push({
        project,
        container: container
          ? {
              shortId: container.shortId,
              name: container.displayName || container.name,
              image: container.image,
              state: container.state,
              status: container.status,
              health: container.health,
              cpuPercent: container.cpuPercent,
              ramUsedMb: container.ramUsedMb,
              ramLimitMb: container.ramLimitMb,
              ramPercent: container.ramPercent,
              netRxMb: container.netRxMb,
              netTxMb: container.netTxMb,
              pids: container.pids,
            }
          : null,
        sqlMetrics,
      });
    }

    return {
      checkedAt: new Date().toISOString(),
      projects,
    };
  }

  async shutdown(): Promise<void> {
    const closing = Array.from(this.pools.values()).map((pool) =>
      pool.end().catch(() => undefined),
    );
    this.pools.clear();
    await Promise.all(closing);
  }

  private getOrCreatePool(target: DbMonitorTargetConfig): PoolLike {
    const existing = this.pools.get(target.project);
    if (existing) return existing;
    const pool = this.poolFactory(target.connectionString);
    this.pools.set(target.project, pool);
    return pool;
  }

  private async readRoles(pool: PoolLike): Promise<DbRoleDto[] | null> {
    try {
      const res = await pool.query(`
        SELECT rolname, rolsuper, rolcanlogin
        FROM pg_roles
        WHERE left(rolname, 3) <> 'pg_';
      `);
      return (res.rows || [])
        .filter((r) => typeof r?.rolname === 'string' && r.rolname)
        .map((r) => ({
          name: String(r.rolname),
          superuser: r.rolsuper === true || r.rolsuper === 't',
          canLogin: r.rolcanlogin === true || r.rolcanlogin === 't',
        }));
    } catch {
      return null;
    }
  }

  private async pollSingleTarget(
    target: DbMonitorTargetConfig,
  ): Promise<DbTargetMetricsDto> {
    const targetHost = maskConnectionHost(target.connectionString);
    const startedAt = Date.now();
    const checkedAt = new Date().toISOString();

    try {
      const pool = this.getOrCreatePool(target);

      const [maxConnRes, activityRes, dbStatsRes] = await Promise.all([
        pool.query('SHOW max_connections;'),
        pool.query(`
          SELECT
            pid,
            COALESCE(usename, '') AS usename,
            COALESCE(datname, '') AS datname,
            client_addr::text AS client_addr,
            COALESCE(application_name, '') AS application_name,
            COALESCE(state, 'unknown') AS state,
            wait_event_type,
            GREATEST(0, COALESCE(EXTRACT(EPOCH FROM (now() - query_start))::float, 0)) AS duration_sec,
            LEFT(REGEXP_REPLACE(COALESCE(query, ''), '\\s+', ' ', 'g'), 160) AS query_preview
          FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND datname IS NOT NULL
          ORDER BY duration_sec DESC NULLS LAST
          LIMIT 50;
        `),
        pool.query(`
          SELECT
            COALESCE(SUM(pg_database_size(s.datname)), 0)::bigint AS total_bytes,
            COALESCE(SUM(s.xact_commit), 0)::bigint AS commits,
            COALESCE(SUM(s.xact_rollback), 0)::bigint AS rollbacks,
            COALESCE(SUM(s.deadlocks), 0)::bigint AS deadlocks
          FROM pg_stat_database s
          INNER JOIN pg_database d ON d.oid = s.datid
          WHERE d.datistemplate = false AND d.datallowconn = true;
        `),
      ]);

      const roles = await this.readRoles(pool);
      const latencyMs = Date.now() - startedAt;
      const maxConnections = Number(maxConnRes.rows?.[0]?.max_connections || 100);

      let activeConnections = 0;
      let idleConnections = 0;
      let waitingConnections = 0;
      const publicIpsSet = new Set<string>();
      let publicConnections = 0;

      const sessions: DbSessionDto[] = (activityRes.rows || []).map((row) => {
        const clientAddr = row.client_addr
          ? String(row.client_addr).split('/')[0]
          : null;
        const isPublic = clientAddr ? !isPrivateOrLocalIp(clientAddr) : false;
        const state = String(row.state || 'unknown');
        const durationSec = round2(Number(row.duration_sec || 0));

        if (state === 'active') activeConnections += 1;
        else if (state.startsWith('idle')) idleConnections += 1;
        if (row.wait_event_type) waitingConnections += 1;

        if (isPublic && clientAddr) {
          publicConnections += 1;
          publicIpsSet.add(clientAddr);
        }

        return {
          pid: Number(row.pid || 0),
          database: String(row.datname || ''),
          username: String(row.usename || ''),
          clientAddr,
          isPublicIp: isPublic,
          applicationName: row.application_name ? String(row.application_name) : null,
          state,
          waitEventType: row.wait_event_type ? String(row.wait_event_type) : null,
          durationSec,
          queryPreview: String(row.query_preview || ''),
        };
      });

      const longRunningQueries = sessions.filter(
        (s) => s.state === 'active' && s.durationSec >= 5,
      );

      const statsRow: DbRow = dbStatsRes.rows?.[0] || {};
      const totalSizeMb = round2(Number(statsRow.total_bytes || 0) / (1024 * 1024));

      const dto: DbTargetMetricsDto = {
        project: target.project,
        configured: true,
        reachable: true,
        targetHost,
        latencyMs,
        error: null,
        totalConnections: sessions.length,
        activeConnections,
        idleConnections,
        waitingConnections,
        maxConnections,
        publicConnections,
        publicClientIps: Array.from(publicIpsSet),
        longRunningQueries,
        sessions: sessions.slice(0, 20),
        totalSizeMb,
        commits: Number(statsRow.commits || 0),
        rollbacks: Number(statsRow.rollbacks || 0),
        deadlocks: Number(statsRow.deadlocks || 0),
        roles,
        checkedAt,
      };

      this.latestByProject.set(target.project, dto);
      return dto;
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const dto: DbTargetMetricsDto = {
        project: target.project,
        configured: true,
        reachable: false,
        targetHost,
        latencyMs,
        error: errorMessage(err, 'Error consultando PostgreSQL'),
        totalConnections: 0,
        activeConnections: 0,
        idleConnections: 0,
        waitingConnections: 0,
        maxConnections: 0,
        publicConnections: 0,
        publicClientIps: [],
        longRunningQueries: [],
        sessions: [],
        totalSizeMb: 0,
        commits: 0,
        rollbacks: 0,
        deadlocks: 0,
        checkedAt,
      };
      this.latestByProject.set(target.project, dto);
      return dto;
    }
  }
}
