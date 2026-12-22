import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketIOServer } from 'socket.io';
import { envConfig } from '../config/env';
import {
  getContainerServiceKey,
  isBuildHelperContainer,
  type MonitorSnapshotDto,
} from '../docker/docker-stats.util';
import type {
  DbMonitorService,
  DbTargetMetricsDto,
} from '../db/db-monitor.service';
import type { SecurityDataSource } from '../remote/remote-security.service';
import { isIgnoredSecurityLog } from '../remote/security-filter.util';
import {
  createCursorState,
  fetchSecurityLogBatch,
  type SecurityLogCursorState,
} from '../remote/security-log-cursor';
import {
  buildDefaultAlertConfig,
  normalizeAlertConfig,
  normalizeIp,
  type AlertRulesConfigDto,
} from './alert-config';
import { AlertDispatchBatcher } from './alert-dispatch-batcher';
import { AlertStateStore } from './alert-state-store';
import { DockerChangeDetector } from './detectors/docker-change-detector';
import { RemoteAuthDetector, type DetectedAlert } from './detectors/remote-auth-detector';
import {
  assess4xxBurstThreat,
  assessCountryAlertThreat,
  classifySecurityHit,
  isCloudOrHostingIsp,
  isCriticalAppPath,
  isNotifiableSecurityHit,
} from '../remote/security-threat.util';
import type { WhatsappService } from '../whatsapp/whatsapp.service';
import {
  isCheckableDomain,
  type DomainChecker,
} from '../domains/domain-check.service';
import { errorMessage } from '../shared/errors';
import { readRows } from '../remote/security-records';
import type { IpSummary, SecurityLog } from '../remote/security-records';

export type AlertSeverity = 'critical' | 'warning' | 'info' | 'resolved';

export type { AlertRulesConfigDto } from './alert-config';

export interface AlertEventDto {
  id: string;
  key: string;
  severity: AlertSeverity;
  category: 'security' | 'infrastructure';
  source: string;
  title: string;
  message: string;
  sentViaWhatsapp: boolean;
  whatsappError: string | null;
  /** Motivo por el que la alerta quedó solo en el panel y no se envió a WhatsApp. */
  whatsappSuppressedReason?: string | null;
  createdAt: string;
  /** IP de origen cuando la alerta es de seguridad (permite bloquearla desde el panel). */
  ip?: string | null;
  /** Backend remoto al que pertenece la alerta (id definido en MONITORED_PROJECTS). */
  targetId?: string | null;
}

export interface RaiseAlertParams {
  key: string;
  severity: AlertSeverity;
  category: 'security' | 'infrastructure';
  source: string;
  title: string;
  message: string;
  nowMs?: number;
  bypassCooldown?: boolean;
  /** true = solo panel, sin WhatsApp. */
  skipWhatsapp?: boolean;
  ip?: string | null;
  targetId?: string | null;
}

/** Estado del último chequeo de certificado por dominio (para el panel). */
export interface TlsCertStatus {
  domain: string;
  validTo: string | null;
  daysLeft: number | null;
  issuer: string | null;
  error: string | null;
  checkedAt: string;
}

export interface AlertsStatusDto {
  config: AlertRulesConfigDto;
  activeIncidents: string[];
  history: AlertEventDto[];
}

interface SlidingWindowEntry {
  at: number;
  count: number;
}

interface SecurityTargetBaseline {
  initialized: boolean;
  lastMax5xxId: number;
  lastMax4xxId: number;
  lastMaxDangerLogId: number;
  lastFailedByIp: Map<string, number>;
  windowFailedByIp: Map<string, SlidingWindowEntry[]>;
  window4xxByIp: Map<string, SlidingWindowEntry[]>;
  /** Parte de `window4xxByIp` que obliga a avisar: códigos distintos de 404 o payloads activos. */
  windowNotifiable4xxByIp: Map<string, SlidingWindowEntry[]>;
  seenCountryIps: Set<string>;
  consecutiveFailures: number;
  apiMarkedDown: boolean;
  cursor: SecurityLogCursorState;
}

const SECURITY_BURST_WINDOW_MS = 5 * 60 * 1000;

function recordWindowDelta(
  windowMap: Map<string, SlidingWindowEntry[]>,
  key: string,
  delta: number,
  nowMs: number,
  windowMs = SECURITY_BURST_WINDOW_MS,
): number {
  const cutoff = nowMs - windowMs;
  const existing = (windowMap.get(key) || []).filter((e) => e.at >= cutoff);
  if (delta > 0) {
    existing.push({ at: nowMs, count: delta });
  }
  if (existing.length > 0) {
    windowMap.set(key, existing);
  } else {
    windowMap.delete(key);
  }
  return existing.reduce((sum, e) => sum + e.count, 0);
}


const CONTAINER_MISSING_GRACE_MS = 2 * 60 * 1000;
const CONTAINER_RESTART_TOLERANCE_SEC = 30;
/** Contenedores que vivieron menos que esto son tareas efímeras (deploy/build de Coolify, jobs): no se alerta su borrado. */
const CONTAINER_MISSING_MIN_UPTIME_SEC = 10 * 60;
const DISK_CHECK_INTERVAL_MS = 60 * 1000;
const CERT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_CHECKED_DOMAINS = 25;
const MONITOR_LOGIN_FAIL_PER_IP = 3;
const MONITOR_LOGIN_FAIL_GLOBAL = 10;
const MAX_UNDELIVERED = 50;

/**
 * Convierte el "Status" humanizado de Docker ("Up 3 hours (healthy)", "Up About a minute",
 * "Up Less than a second") a segundos. null si no está corriendo o no se reconoce.
 */
export function parseDockerUptimeSec(status?: string | null): number | null {
  const text = String(status || '').trim().toLowerCase();
  if (!text.startsWith('up ')) return null;
  const body = text.slice(3).replace(/\(.*\)/g, '').trim();
  if (body.startsWith('less than a second')) return 0;
  if (body.startsWith('about a minute')) return 60;
  if (body.startsWith('about an hour')) return 3600;
  const m = body.match(/^(\d+)\s+(second|minute|hour|day|week|month|year)s?/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit: Record<string, number> = {
    second: 1,
    minute: 60,
    hour: 3600,
    day: 86400,
    week: 604800,
    month: 2592000,
    year: 31536000,
  };
  return n * unit[m[2]];
}

export interface DiskUsageInfo {
  usedPercent: number;
  usedGb: number;
  totalGb: number;
}

function readRootDiskUsage(): DiskUsageInfo | null {
  try {
    // Dentro del contenedor "/" es overlayfs: statfs devuelve el disco real del host donde vive Docker.
    const st = fs.statfsSync('/');
    const total = Number(st.blocks) * Number(st.bsize);
    const free = Number(st.bavail) * Number(st.bsize);
    if (!Number.isFinite(total) || total <= 0) return null;
    const used = total - free;
    return {
      usedPercent: Math.round((used / total) * 1000) / 10,
      usedGb: Math.round((used / 1024 ** 3) * 10) / 10,
      totalGb: Math.round((total / 1024 ** 3) * 10) / 10,
    };
  } catch {
    return null;
  }
}

const MAX_HISTORY_ITEMS = 300;


const isIgnoredBuildContainer = isBuildHelperContainer;

/**
 * Coolify levanta contenedores temporales para cada deploy (coolify-helper, nombre = UUID del deploy)
 * que se borran solos al terminar. Si el contenedor vivió poco o es un helper, su desaparición es normal.
 */
function isEphemeralContainer(prev: { status: string; image?: string }): boolean {
  if (String(prev.image || '').toLowerCase().includes('coolify-helper')) return true;
  const uptime = parseDockerUptimeSec(prev.status);
  return uptime !== null && uptime < CONTAINER_MISSING_MIN_UPTIME_SEC;
}

function formatDetailsMessage(raw?: string | null): string {
  if (!raw) return '';
  try {
    const parsed = JSON.parse(raw);
    const msg =
      typeof parsed?.message === 'string'
        ? parsed.message
        : JSON.stringify(parsed?.message ?? parsed);
    return String(msg || '').slice(0, 160);
  } catch {
    return String(raw).slice(0, 160);
  }
}

export class AlertMonitorService {
  private io: SocketIOServer | null = null;
  private config: AlertRulesConfigDto;
  private readonly configFilePath: string;
  private securityTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  private lastCooldownAt = new Map<string, number>();
  private activeIncidents = new Set<string>();
  private history: AlertEventDto[] = [];

  private dockerBaselineReady = false;
  private prevContainerStates = new Map<
    string,
    {
      id: string;
      state: string;
      status: string;
      health: string | null;
      project: string;
      label: string;
      image?: string;
    }
  >();
  private missingContainers = new Map<
    string,
    { since: number; project: string; label: string; groupKey: string }
  >();
  private lastDiskCheckAt = Number.NEGATIVE_INFINITY;
  /** Reemplazable en tests. */
  diskUsageReader: () => DiskUsageInfo | null = readRootDiskUsage;

  private loginFailWindowByIp = new Map<string, SlidingWindowEntry[]>();
  private loginFailWindowGlobal = new Map<string, SlidingWindowEntry[]>();
  private knownLoginIps = new Set<string>();
  private readonly knownLoginIpsFile: string;

  private domainHttpFailures = new Map<string, number>();
  private domainsDown = new Set<string>();
  /** Dominios que respondieron bien al menos una vez: solo esos pueden "caerse". */
  private domainsSeenOk = new Set<string>();
  /** Último problema de certificado avisado por dominio: se avisa una vez por problema, no en cada chequeo. */
  private certAlertState = new Map<string, string>();
  private lastCertCheckAt = 0;

  private dbRoleBaseline = new Map<string, Map<string, { superuser: boolean; canLogin: boolean }>>();
  private dbDeadlocksBaseline = new Map<string, number>();

  /** Alertas importantes que no pudieron salir por WhatsApp (desconectado / error). */
  private undelivered: Array<{ title: string; createdAt: number }> = [];
  private highCpuSince = new Map<string, number>();
  private highRamSince = new Map<string, number>();

  private securityBaselines = new Map<string, SecurityTargetBaseline>();
  private dbConsecutiveFailures = new Map<string, number>();
  private dbMarkedDown = new Set<string>();
  private latestSnapshot: MonitorSnapshotDto | null = null;

  private readonly stateStore: AlertStateStore<AlertEventDto>;
  private meta: Record<string, string> = {};
  private readonly remoteAuthDetector: RemoteAuthDetector;
  private readonly dockerChangeDetector: DockerChangeDetector;
  private certStatuses = new Map<string, TlsCertStatus>();
  /** Lote activo durante un ciclo de polling remoto (agrupa WhatsApp por IP). */
  private dispatchBatch: AlertDispatchBatcher | null = null;
  private batchedEvents = new Map<string, AlertEventDto[]>();

  constructor(
    private readonly whatsappService: WhatsappService,
    private readonly remoteTargets: Array<{
      id: string;
      label: string;
      service: SecurityDataSource;
    }> = [],
    dataDir = envConfig.whatsappDataDir,
    private readonly dbMonitorService?: DbMonitorService,
    private readonly domainChecker?: DomainChecker,
  ) {
    this.configFilePath = path.join(dataDir, 'alerts-config.json');
    this.knownLoginIpsFile = path.join(dataDir, 'monitor-known-login-ips.json');
    this.config = this.loadConfigFromDisk();
    this.knownLoginIps = this.loadKnownLoginIps();

    this.stateStore = new AlertStateStore<AlertEventDto>(dataDir);
    const persisted = this.stateStore.load();
    this.history = persisted.history.slice(0, MAX_HISTORY_ITEMS);
    this.activeIncidents = new Set(persisted.activeIncidents);
    this.meta = persisted.meta;

    this.remoteAuthDetector = new RemoteAuthDetector(dataDir);
    this.dockerChangeDetector = new DockerChangeDetector(
      envConfig.allowedPublicPorts,
      path.join(dataDir, 'docker-findings.json'),
    );
  }

  /** Permite que otros módulos (rutas de administración, resumen diario) disparen alertas. */
  async raiseAlert(params: RaiseAlertParams): Promise<void> {
    const { skipWhatsapp, ...rest } = params;
    await this.triggerAlert({
      ...rest,
      nowMs: params.nowMs ?? Date.now(),
      notify: !skipWhatsapp,
      suppressedReason: skipWhatsapp ? 'Acción del operador: solo registro en el panel' : null,
    });
  }

  getMeta(key: string): string | null {
    return this.meta[key] ?? null;
  }

  setMeta(key: string, value: string) {
    this.meta[key] = value;
    this.persistState();
  }

  getTlsStatuses(): TlsCertStatus[] {
    return Array.from(this.certStatuses.values()).sort((a, b) =>
      a.domain.localeCompare(b.domain),
    );
  }

  getLatestSnapshot(): MonitorSnapshotDto | null {
    return this.latestSnapshot;
  }

  /** Fuerza el chequeo de dominios y certificados (botón del panel). */
  async runTlsCheck(nowMs = Date.now()): Promise<TlsCertStatus[]> {
    this.lastCertCheckAt = 0;
    await this.checkDomains(nowMs);
    return this.getTlsStatuses();
  }

  private async raiseDetected(
    alerts: DetectedAlert[],
    category: 'security' | 'infrastructure',
    source: string,
    nowMs: number,
    targetId: string | null = null,
  ) {
    for (const alert of alerts) {
      await this.triggerAlert({
        ...alert,
        category,
        source,
        nowMs,
        ip: alert.ip ?? null,
        targetId,
      });
    }
  }

  attachSocketServer(io: SocketIOServer) {
    this.io = io;
  }

  start() {
    this.stopped = false;
    this.scheduleSecurityPoll(true);
  }

  stop() {
    this.stopped = true;
    if (this.securityTimer) {
      clearTimeout(this.securityTimer);
      this.securityTimer = null;
    }
    this.stateStore.flush();
  }

  getStatus(): AlertsStatusDto {
    return {
      config: {
        ...this.config,
        allowedCountries: [...this.config.allowedCountries],
        ignored4xxPaths: [...this.config.ignored4xxPaths],
        trustedIps: [...this.config.trustedIps],
      },
      activeIncidents: Array.from(this.activeIncidents),
      history: [...this.history],
    };
  }

  isTrustedIp(ip: unknown): boolean {
    return this.config.trustedIps.includes(normalizeIp(ip));
  }

  updateConfig(patch: Partial<AlertRulesConfigDto>): AlertRulesConfigDto {
    const prevPollSec = this.config.securityPollIntervalSeconds;
    this.config = normalizeAlertConfig(patch, this.config, new Date().toISOString());

    this.saveConfigToDisk(this.config);

    if (
      !this.stopped &&
      prevPollSec !== this.config.securityPollIntervalSeconds
    ) {
      this.scheduleSecurityPoll(false);
    }

    this.emitStatus();
    return this.getStatus().config;
  }

  async evaluateSnapshot(
    snapshot: MonitorSnapshotDto,
    nowMs = Date.now(),
  ): Promise<void> {
    this.latestSnapshot = snapshot;
    if (!this.config.enabled || snapshot.host.mode === 'host-fallback') {
      return;
    }

    await this.checkContainersHealth(snapshot, nowMs);
    await this.checkResourceUsage(snapshot, nowMs);
    await this.checkDiskUsage(nowMs);

    const dockerAlerts = this.dockerChangeDetector.evaluate(snapshot.containers);
    if (this.config.dockerChangesEnabled) {
      await this.raiseDetected(dockerAlerts, 'security', 'Docker', nowMs);
    }
  }

  async pollSecurityTargets(nowMs = Date.now()): Promise<void> {
    if (!this.config.enabled) return;

    await this.flushUndeliveredAlerts(nowMs);

    for (const target of this.remoteTargets) {
      if (!target.service.isConfigured()) continue;
      this.dispatchBatch = this.config.groupAlertsByIp ? new AlertDispatchBatcher() : null;
      try {
        await this.evaluateRemoteTarget(target.id, target.label, target.service, nowMs);
      } finally {
        await this.flushDispatchBatch(nowMs);
      }
    }

    if (this.dbMonitorService && this.dbMonitorService.hasConfiguredTargets()) {
      const dbMetrics = await this.dbMonitorService.pollAll();
      for (const db of dbMetrics) {
        await this.evaluateDatabaseTarget(db, nowMs);
      }
      if (this.io && this.io.sockets.sockets.size > 0) {
        this.io.emit(
          'databases:update',
          this.dbMonitorService.getCombinedStatus(this.latestSnapshot),
        );
      }
    }

    await this.checkDomains(nowMs);
  }

  private async checkContainersHealth(
    snapshot: MonitorSnapshotDto,
    nowMs: number,
  ) {
    const currentMap = new Map<
      string,
      {
        id: string;
        state: string;
        status: string;
        health: string | null;
        project: string;
        label: string;
        image?: string;
      }
    >();

    // Agrupa por servicio estable (sin sufijo de deploy de Coolify). Si hay
    // varios contenedores del mismo servicio (redeploy), prevalece el que
    // está corriendo: el viejo detenido no es una caída.
    const byService = new Map<string, (typeof snapshot.containers)[number]>();
    for (const c of snapshot.containers) {
      if (isIgnoredBuildContainer(c.name)) continue;
      const serviceKey = getContainerServiceKey(c.name);
      const existing = byService.get(serviceKey);
      if (
        !existing ||
        (existing.state !== 'running' && c.state === 'running') ||
        (existing.state === c.state && c.createdAt > existing.createdAt)
      ) {
        byService.set(serviceKey, c);
      }
    }

    for (const [serviceKey, c] of byService.entries()) {
      const label = c.displayName || c.name;
      currentMap.set(serviceKey, {
        id: c.id,
        status: c.status,
        state: c.state,
        health: c.health,
        project: c.project,
        label,
        image: c.image,
      });

      const prev = this.prevContainerStates.get(serviceKey);
      const downKey = `container-down:${serviceKey}`;
      const unhealthyKey = `container-unhealthy:${serviceKey}`;

      if (!this.dockerBaselineReady) {
        if (c.health === 'unhealthy') {
          this.activeIncidents.add(unhealthyKey);
        }
        continue;
      }

      // Reinicio inesperado: mismo contenedor (mismo ID, no es un redeploy) cuyo uptime volvió a cero
      // entre dos lecturas. Típico de crash del proceso, OOM-kill o restart policy en bucle.
      if (
        this.config.containerRestartEnabled &&
        prev &&
        prev.id === c.id &&
        prev.state === 'running' &&
        c.state === 'running'
      ) {
        const prevUp = parseDockerUptimeSec(prev.status);
        const curUp = parseDockerUptimeSec(c.status);
        if (
          prevUp !== null &&
          curUp !== null &&
          curUp + CONTAINER_RESTART_TOLERANCE_SEC < prevUp
        ) {
          await this.triggerAlert({
            key: `container-restart:${serviceKey}`,
            severity: 'warning',
            category: 'infrastructure',
            source: c.project,
            title: `Contenedor reiniciado (${c.project})`,
            message: [
              `🔁 *Contenedor reiniciado inesperadamente*`,
              `• *Proyecto:* ${c.project}`,
              `• *Servicio:* ${label}`,
              `• *Uptime previo:* ${prev.status} → ahora: ${c.status}`,
              `• *Posibles causas:* crash del proceso, falta de memoria (OOM) o healthcheck fallido. Revisar logs del contenedor.`,
            ].join('\n'),
            nowMs,
          });
        }
      }

      if (!this.config.containerDownEnabled) continue;

      if (prev && prev.state === 'running' && c.state !== 'running') {
        this.activeIncidents.add(downKey);
        await this.triggerAlert({
          key: downKey,
          severity: 'critical',
          category: 'infrastructure',
          source: c.project,
          title: `Contenedor caído (${c.project})`,
          message: `🔴 *Contenedor detenido*\n• *Proyecto:* ${c.project}\n• *Servicio:* ${label}\n• *Estado:* ${c.state} (${c.status})`,
          nowMs,
        });
      } else if (c.state === 'running' && this.activeIncidents.has(downKey)) {
        this.activeIncidents.delete(downKey);
        await this.triggerAlert({
          key: `${downKey}:resolved`,
          severity: 'resolved',
          category: 'infrastructure',
          source: c.project,
          title: `Contenedor recuperado (${c.project})`,
          message: `✅ *Contenedor recuperado*\n• *Proyecto:* ${c.project}\n• *Servicio:* ${label}\n• *Estado:* ${c.state} (${c.status})`,
          nowMs,
          bypassCooldown: true,
        });
      }

      if (c.state === 'running' && c.health === 'unhealthy' && prev?.health !== 'unhealthy') {
        this.activeIncidents.add(unhealthyKey);
        await this.triggerAlert({
          key: unhealthyKey,
          severity: 'warning',
          category: 'infrastructure',
          source: c.project,
          title: `Contenedor Unhealthy (${c.project})`,
          message: `⚠️ *Contenedor con healthcheck fallando*\n• *Proyecto:* ${c.project}\n• *Servicio:* ${label}\n• *Estado:* ${c.status}`,
          nowMs,
        });
      } else if (
        c.state === 'running' &&
        c.health === 'healthy' &&
        this.activeIncidents.has(unhealthyKey)
      ) {
        this.activeIncidents.delete(unhealthyKey);
        await this.triggerAlert({
          key: `${unhealthyKey}:resolved`,
          severity: 'resolved',
          category: 'infrastructure',
          source: c.project,
          title: `Healthcheck recuperado (${c.project})`,
          message: `✅ *Healthcheck normalizado*\n• *Proyecto:* ${c.project}\n• *Servicio:* ${label}`,
          nowMs,
          bypassCooldown: true,
        });
      }
    }

    await this.closeOrphanContainerIncidents(currentMap, nowMs);

    if (this.dockerBaselineReady && this.config.containerRestartEnabled) {
      await this.checkMissingContainers(snapshot, currentMap, nowMs);
    }

    this.prevContainerStates = currentMap;
    this.dockerBaselineReady = true;
  }

  /**
   * Incidentes de contenedores que ya no existen (eliminados por un redeploy o
   * borrados a mano) no pueden "recuperarse" nunca, así que se cierran. Las
   * claves viejas con timestamp de deploy migran a la clave estable si el
   * servicio sigue con el problema.
   */
  private async closeOrphanContainerIncidents(
    currentMap: Map<string, { state: string; health: string | null; project: string; label: string }>,
    nowMs: number,
  ) {
    for (const key of Array.from(this.activeIncidents)) {
      const match = /^container-(down|unhealthy):(.+)$/.exec(key);
      if (!match) continue;
      const kind = match[1];
      const serviceKey = getContainerServiceKey(match[2]);
      const current = currentMap.get(serviceKey);
      const isStableKey = serviceKey === match[2];

      // Clave estable y el servicio existe: lo maneja el loop principal.
      if (current && isStableKey) continue;

      const stillFailing =
        current &&
        (kind === 'down' ? current.state !== 'running' : current.health === 'unhealthy');
      this.activeIncidents.delete(key);
      if (stillFailing) {
        this.activeIncidents.add(`container-${kind}:${serviceKey}`);
        continue;
      }

      const prev = current ?? this.prevContainerStates.get(serviceKey);
      await this.triggerAlert({
        key: `${key}:resolved`,
        severity: 'resolved',
        category: 'infrastructure',
        source: prev?.project || 'Docker',
        title: `Incidente cerrado (${prev?.project || 'Docker'})`,
        message: current
          ? `✅ *Servicio reemplazado por un nuevo deploy y operativo*\n• *Servicio:* ${current.label}`
          : `✅ *Contenedor eliminado, incidente cerrado*\n• *Servicio:* ${prev?.label || serviceKey}`,
        nowMs,
        bypassCooldown: true,
      });
    }
  }

  /**
   * Marca un incidente activo como normalizado manualmente (acknowledge).
   * Si el problema persiste, el motor lo volverá a detectar en la próxima
   * transición/umbral.
   */
  async acknowledgeIncident(key: string, nowMs = Date.now()): Promise<boolean> {
    if (!this.activeIncidents.has(key)) return false;
    this.activeIncidents.delete(key);

    if (key.startsWith('api-down:')) {
      const baseline = this.securityBaselines.get(key.slice('api-down:'.length));
      if (baseline) {
        baseline.apiMarkedDown = false;
        baseline.consecutiveFailures = 0;
      }
    } else if (key.startsWith('db-down:')) {
      const project = key.slice('db-down:'.length);
      this.dbMarkedDown.delete(project);
      this.dbConsecutiveFailures.set(project, 0);
    } else if (key.startsWith('domain-down:')) {
      const domain = key.slice('domain-down:'.length);
      this.domainsDown.delete(domain);
      this.domainHttpFailures.set(domain, 0);
    } else if (key === 'vps-cpu-high') {
      this.highCpuSince.delete(key);
    } else if (key === 'vps-ram-high') {
      this.highRamSince.delete(key);
    }

    await this.triggerAlert({
      key: `${key}:ack`,
      severity: 'resolved',
      category: 'infrastructure',
      source: 'Operador',
      title: 'Incidente marcado como normalizado',
      message: `✅ *Incidente normalizado manualmente*\n• *Clave:* ${key}`,
      nowMs,
      bypassCooldown: true,
      notify: false,
      suppressedReason: 'Normalizado manualmente por el operador',
    });
    return true;
  }

  async acknowledgeAllIncidents(nowMs = Date.now()): Promise<number> {
    const keys = Array.from(this.activeIncidents);
    for (const key of keys) {
      await this.acknowledgeIncident(key, nowMs);
    }
    return keys.length;
  }

  /**
   * Un contenedor que estaba corriendo y desaparece de `docker ps -a` (fue borrado).
   * Coolify borra el contenedor viejo en cada deploy, así que esperamos un margen y solo
   * alertamos si no apareció un reemplazo corriendo del mismo proyecto/servicio.
   */
  private async checkMissingContainers(
    snapshot: MonitorSnapshotDto,
    currentMap: Map<string, { state: string; project: string; label: string; image?: string }>,
    nowMs: number,
  ) {
    for (const [name, prev] of this.prevContainerStates.entries()) {
      if (currentMap.has(name) || prev.state !== 'running') continue;
      if (isEphemeralContainer(prev)) continue;
      if (!this.missingContainers.has(name)) {
        this.missingContainers.set(name, {
          since: nowMs,
          project: prev.project,
          label: prev.label,
          groupKey: `${prev.project}::${prev.label}`,
        });
      }
    }

    const runningGroups = new Set(
      snapshot.containers
        .filter((c) => c.state === 'running')
        .map((c) => `${c.project}::${c.displayName || c.name}`),
    );

    for (const [name, miss] of Array.from(this.missingContainers.entries())) {
      if (currentMap.has(name) || runningGroups.has(miss.groupKey)) {
        this.missingContainers.delete(name);
        continue;
      }
      if (nowMs - miss.since < CONTAINER_MISSING_GRACE_MS) continue;
      this.missingContainers.delete(name);
      await this.triggerAlert({
        key: `container-missing:${name}`,
        severity: 'critical',
        category: 'infrastructure',
        source: miss.project,
        title: `Contenedor eliminado sin reemplazo (${miss.project})`,
        message: [
          `🔴 *Contenedor desaparecido del VPS*`,
          `• *Proyecto:* ${miss.project}`,
          `• *Servicio:* ${miss.label} (${name})`,
          `• *Detalle:* Estaba corriendo y fue eliminado hace más de ${Math.round(CONTAINER_MISSING_GRACE_MS / 60000)} min sin que aparezca un reemplazo.`,
          `🚨 *CUIDADO — REVISAR ESTO:* Si no fue un borrado manual o un deploy fallido, verificar quién tiene acceso a Docker/Coolify.`,
        ].join('\n'),
        nowMs,
      });
    }
  }

  private async checkDiskUsage(nowMs: number) {
    if (!this.config.diskUsageEnabled) return;
    if (nowMs - this.lastDiskCheckAt < DISK_CHECK_INTERVAL_MS) return;
    this.lastDiskCheckAt = nowMs;

    const disk = this.diskUsageReader();
    if (!disk) return;

    await this.evaluateSustainedMetric({
      key: 'vps-disk-high',
      value: disk.usedPercent,
      threshold: this.config.diskThresholdPercent,
      sinceMap: new Map(),
      sustainedMs: 0,
      nowMs,
      source: 'Servidor VPS',
      title: 'Disco del VPS casi lleno',
      alertMessage: () =>
        [
          `💾 *Disco del VPS casi lleno*`,
          `• *Uso:* ${disk.usedGb} / ${disk.totalGb} GB (${disk.usedPercent}%, umbral ${this.config.diskThresholdPercent}%)`,
          `• *Riesgo:* con el disco lleno PostgreSQL deja de escribir y los contenedores fallan.`,
          `• *Acción sugerida:* \`docker system prune\`, limpiar imágenes viejas de Coolify, rotar logs y backups.`,
        ].join('\n'),
      resolvedMessage: () =>
        `✅ *Disco del VPS normalizado*\n• *Uso actual:* ${disk.usedPercent}%`,
    });
  }

  /**
   * Login al propio panel de monitoreo. El monitor tiene acceso al socket de Docker,
   * a las BDs y a la sesión de WhatsApp: un acceso no autorizado acá es crítico.
   */
  async recordMonitorLogin(params: {
    ip: string;
    username: string;
    success: boolean;
    userAgent?: string | null;
    nowMs?: number;
  }): Promise<void> {
    if (!this.config.enabled || !this.config.monitorLoginAlertsEnabled) return;
    const nowMs = params.nowMs ?? Date.now();
    const ip = String(params.ip || 'desconocida').trim();
    const ua = String(params.userAgent || '').slice(0, 120);

    if (!params.success) {
      const perIp = recordWindowDelta(this.loginFailWindowByIp, ip, 1, nowMs);
      const global = recordWindowDelta(
        this.loginFailWindowGlobal,
        'all',
        this.isTrustedIp(ip) ? 0 : 1,
        nowMs,
      );

      if (perIp >= MONITOR_LOGIN_FAIL_PER_IP) {
        this.loginFailWindowByIp.delete(ip);
        await this.triggerAlert({
          key: `monitor-login-fail:${ip}`,
          ip,
          severity: 'critical',
          category: 'security',
          source: 'Monitor',
          title: 'Intentos de login fallidos en el Monitor',
          message: [
            `🛡️ *Intentos de acceso fallidos al panel de Monitoreo*`,
            `• *IP:* ${ip}`,
            `• *Fallidos (últimos 5m):* ${perIp}`,
            `• *Usuario probado:* ${String(params.username || '—').slice(0, 60)}`,
            ua ? `• *Navegador:* ${ua}` : null,
            `🚨 *CUIDADO — REVISAR ESTO:* Si no fuiste vos, alguien intenta entrar al monitor (tiene acceso a Docker y BDs). Bloquear la IP.`,
          ]
            .filter(Boolean)
            .join('\n'),
          nowMs,
        });
      } else if (global >= MONITOR_LOGIN_FAIL_GLOBAL) {
        this.loginFailWindowGlobal.delete('all');
        await this.triggerAlert({
          key: 'monitor-login-fail:global',
          severity: 'critical',
          category: 'security',
          source: 'Monitor',
          title: 'Fuerza bruta distribuida contra el Monitor',
          message: `🛡️ *Fuerza bruta distribuida contra el panel de Monitoreo*\n• *Logins fallidos (últimos 5m, varias IPs):* ${global}\n🚨 *CUIDADO — REVISAR ESTO:* Considerar restringir el acceso al monitor (Cloudflare Access / allowlist de IPs).`,
          nowMs,
        });
      }
      return;
    }

    if (this.knownLoginIps.has(ip)) return;
    this.knownLoginIps.add(ip);
    this.saveKnownLoginIps();
    await this.triggerAlert({
      key: `monitor-login-new-ip:${ip}`,
      ip,
      severity: 'warning',
      category: 'security',
      source: 'Monitor',
      title: 'Ingreso al Monitor desde IP nueva',
      message: [
        `🔐 *Ingreso exitoso al panel de Monitoreo desde una IP nueva*`,
        `• *IP:* ${ip}`,
        `• *Usuario:* ${String(params.username || '—').slice(0, 60)}`,
        ua ? `• *Navegador:* ${ua}` : null,
        `ℹ️ Si fuiste vos, ignorá este mensaje. Si no, cambiá MONITOR_ADMIN_PASSWORD y MONITOR_JWT_SECRET de inmediato.`,
      ]
        .filter(Boolean)
        .join('\n'),
      nowMs,
    });
  }

  private async checkDomains(nowMs: number) {
    if (!this.config.domainChecksEnabled || !this.domainChecker) return;
    const snapshot = this.latestSnapshot;
    if (!snapshot || snapshot.host.mode === 'host-fallback') return;

    const domains = Array.from(
      new Set(
        snapshot.containers
          .filter((c) => c.state === 'running')
          .flatMap((c) => c.domains || [])
          .map((d) => d.trim().toLowerCase())
          .filter(isCheckableDomain),
      ),
    ).slice(0, MAX_CHECKED_DOMAINS);
    if (domains.length === 0) return;

    const httpResults = await Promise.all(
      domains.map((d) => this.domainChecker!.checkHttp(d)),
    );
    for (const r of httpResults) {
      const downKey = `domain-down:${r.domain}`;
      if (!r.ok) {
        const fails = (this.domainHttpFailures.get(r.domain) ?? 0) + 1;
        this.domainHttpFailures.set(r.domain, fails);
        if (!this.domainsSeenOk.has(r.domain)) {
          // Nunca funcionó desde que arrancó el monitor (dominio sin DNS, cert autofirmado, etc.):
          // es un problema de configuración, no una caída. Se registra en el panel sin WhatsApp.
          if (fails === 2) {
            await this.triggerAlert({
              key: `domain-never-ok:${r.domain}`,
              severity: 'warning',
              category: 'infrastructure',
              source: r.domain,
              title: `Dominio configurado que no responde: ${r.domain}`,
              message: [
                `⚠️ *Dominio configurado en un contenedor que nunca respondió*`,
                `• *Dominio:* https://${r.domain}`,
                `• *Resultado:* ${r.statusCode ? `HTTP ${r.statusCode}` : r.error || 'Sin respuesta'}`,
                `• *Acción sugerida:* Si el dominio no se usa, quitarlo del servicio en Coolify; si se usa, revisar el DNS/certificado.`,
              ].join('\n'),
              nowMs,
              notify: false,
              suppressedReason: 'El dominio nunca respondió desde que arrancó el monitor (configuración, no caída).',
            });
          }
          continue;
        }
        if (fails >= 2 && !this.domainsDown.has(r.domain)) {
          this.domainsDown.add(r.domain);
          this.activeIncidents.add(downKey);
          await this.triggerAlert({
            key: downKey,
            severity: 'critical',
            category: 'infrastructure',
            source: r.domain,
            title: `Sitio caído: ${r.domain}`,
            message: [
              `🔴 *Sitio web no responde*`,
              `• *Dominio:* https://${r.domain}`,
              `• *Resultado:* ${r.statusCode ? `HTTP ${r.statusCode}` : r.error || 'Sin respuesta'}`,
              `• *Fallos consecutivos:* ${fails}`,
            ].join('\n'),
            nowMs,
          });
        }
      } else {
        this.domainHttpFailures.set(r.domain, 0);
        this.domainsSeenOk.add(r.domain);
        if (this.domainsDown.has(r.domain)) {
          this.domainsDown.delete(r.domain);
          this.activeIncidents.delete(downKey);
          await this.triggerAlert({
            key: `${downKey}:resolved`,
            severity: 'resolved',
            category: 'infrastructure',
            source: r.domain,
            title: `Sitio recuperado: ${r.domain}`,
            message: `✅ *Sitio web accesible nuevamente*\n• *Dominio:* https://${r.domain} (HTTP ${r.statusCode}, ${r.latencyMs}ms)`,
            nowMs,
            bypassCooldown: true,
          });
        }
      }
    }

    if (this.lastCertCheckAt && nowMs - this.lastCertCheckAt < CERT_CHECK_INTERVAL_MS) {
      return;
    }
    this.lastCertCheckAt = nowMs;
    const certResults = await Promise.all(
      domains.map((d) => this.domainChecker!.checkCert(d)),
    );
    for (const r of certResults) {
      this.certStatuses.set(r.domain, {
        domain: r.domain,
        validTo: r.validTo ?? null,
        daysLeft: r.daysLeft ?? null,
        issuer: null,
        error: r.error ?? null,
        checkedAt: new Date(nowMs).toISOString(),
      });
      const expiringSoon =
        r.daysLeft !== null && r.daysLeft <= this.config.certExpiryDays;
      if (r.ok && !expiringSoon) {
        this.certAlertState.delete(r.domain);
        continue;
      }
      // Si el sitio no responde ya hay alerta de caída: no duplicar por error de red TLS
      if (!r.validTo && this.domainsDown.has(r.domain)) continue;
      const critical = !r.ok || (r.daysLeft !== null && r.daysLeft <= 3);
      // Una vez por problema: se repite solo si cambia (ej. pasa de "vence en 14 días" a "vence en 3").
      const state = !r.ok
        ? `invalid:${r.error || 'expired'}`
        : critical
          ? 'expiring-critical'
          : 'expiring';
      if (this.certAlertState.get(r.domain) === state) continue;
      this.certAlertState.set(r.domain, state);
      // Dominio que nunca respondió desde que arrancó el monitor (ej. variantes www.* que Coolify
      // agrega al router pero sin DNS/certificado): es configuración, no una urgencia → solo panel.
      const neverOk = !this.domainsSeenOk.has(r.domain);
      await this.triggerAlert({
        ...(neverOk
          ? {
              notify: false,
              suppressedReason:
                'El dominio nunca respondió desde que arrancó el monitor (configuración, no caída).',
            }
          : {}),
        key: `cert:${r.domain}`,
        severity: critical ? 'critical' : 'warning',
        category: 'security',
        source: r.domain,
        title: `Certificado SSL ${r.ok ? 'por vencer' : 'inválido'}: ${r.domain}`,
        message: [
          `🔒 *Certificado SSL ${r.ok ? 'próximo a vencer' : 'inválido o vencido'}*`,
          `• *Dominio:* ${r.domain}`,
          r.validTo
            ? `• *Vence:* ${new Date(r.validTo).toLocaleDateString('es-AR')} (${r.daysLeft} días)`
            : null,
          r.error ? `• *Error:* ${r.error}` : null,
          `• *Acción sugerida:* Revisar la renovación automática de Let's Encrypt en Traefik/Coolify (o el modo SSL de Cloudflare).`,
        ]
          .filter(Boolean)
          .join('\n'),
        nowMs,
      });
    }
  }

  private async flushUndeliveredAlerts(nowMs: number) {
    if (this.undelivered.length === 0) return;
    const waConfig = this.whatsappService.getConfig();
    const waStatus = this.whatsappService.getStatus();
    if (
      !waConfig.alertsEnabled ||
      !waConfig.selectedGroupId ||
      waStatus.status !== 'connected'
    ) {
      return;
    }
    const pending = [...this.undelivered];
    const lines = pending
      .slice(-10)
      .map(
        (p) =>
          `• ${new Date(p.createdAt).toLocaleString('es-AR', { hour12: false })} — ${p.title}`,
      );
    const extra = pending.length > 10 ? `\n(+${pending.length - 10} más, ver panel de Incidentes)` : '';
    try {
      await this.whatsappService.sendAlertMessage(
        `⚠️ *WhatsApp estuvo desconectado del Monitor*\nNo se pudieron enviar ${pending.length} alerta(s) importante(s):\n${lines.join('\n')}${extra}`,
      );
      this.undelivered = [];
      console.log(`[Alerts] Resumen de ${pending.length} alertas no entregadas enviado (${new Date(nowMs).toISOString()})`);
    } catch {
      /* se reintenta en el próximo ciclo */
    }
  }

  private loadKnownLoginIps(): Set<string> {
    try {
      if (!fs.existsSync(this.knownLoginIpsFile)) return new Set();
      const parsed = JSON.parse(fs.readFileSync(this.knownLoginIpsFile, 'utf8'));
      return new Set(Array.isArray(parsed) ? parsed.map(String).slice(-200) : []);
    } catch {
      return new Set();
    }
  }

  private saveKnownLoginIps() {
    try {
      fs.mkdirSync(path.dirname(this.knownLoginIpsFile), { recursive: true });
      fs.writeFileSync(
        this.knownLoginIpsFile,
        JSON.stringify(Array.from(this.knownLoginIps).slice(-200)),
        'utf8',
      );
    } catch {
      /* no crítico */
    }
  }

  private async checkResourceUsage(
    snapshot: MonitorSnapshotDto,
    nowMs: number,
  ) {
    if (!this.config.resourceUsageEnabled) return;

    const sustainedMs = this.config.sustainedSeconds * 1000;
    const hostCpuNormalized = Math.min(100, snapshot.host.cpuPercentTotal);

    await this.evaluateSustainedMetric({
      key: 'vps-cpu-high',
      value: hostCpuNormalized,
      threshold: this.config.cpuThresholdPercent,
      sinceMap: this.highCpuSince,
      sustainedMs,
      nowMs,
      source: 'Servidor VPS',
      title: 'CPU del VPS alta sostenida',
      alertMessage: () => {
        const top = [...snapshot.containers]
          .sort((a, b) => b.cpuPercent - a.cpuPercent)
          .slice(0, 3)
          .map((c) => `${c.displayName || c.name} (${c.cpuPercent.toFixed(1)}%)`)
          .join(', ');
        return `🔥 *Uso elevado de CPU en el VPS*\n• *Uso actual:* ${hostCpuNormalized.toFixed(1)}% de ${snapshot.host.cpuCount} vCPU (umbral ${this.config.cpuThresholdPercent}%)\n• *Sostenido por:* ${this.config.sustainedSeconds}s\n• *Mayor consumo:* ${top || 'N/A'}`;
      },
      resolvedMessage: () =>
        `✅ *CPU del VPS normalizada*\n• *Uso actual:* ${hostCpuNormalized.toFixed(1)}%`,
    });

    await this.evaluateSustainedMetric({
      key: 'vps-ram-high',
      value: snapshot.host.ramPercentContainers,
      threshold: this.config.ramThresholdPercent,
      sinceMap: this.highRamSince,
      sustainedMs,
      nowMs,
      source: 'Servidor VPS',
      title: 'RAM del VPS alta sostenida',
      alertMessage: () => {
        const top = [...snapshot.containers]
          .sort((a, b) => b.ramUsedMb - a.ramUsedMb)
          .slice(0, 3)
          .map((c) => `${c.displayName || c.name} (${c.ramUsedMb.toFixed(0)} MB)`)
          .join(', ');
        return `🔥 *Uso elevado de RAM en el VPS*\n• *Uso actual:* ${snapshot.host.ramUsedContainersMb.toFixed(0)} / ${snapshot.host.ramTotalMb.toFixed(0)} MB (${snapshot.host.ramPercentContainers.toFixed(1)}%, umbral ${this.config.ramThresholdPercent}%)\n• *Sostenido por:* ${this.config.sustainedSeconds}s\n• *Mayor consumo:* ${top || 'N/A'}`;
      },
      resolvedMessage: () =>
        `✅ *RAM del VPS normalizada*\n• *Uso actual:* ${snapshot.host.ramPercentContainers.toFixed(1)}%`,
    });
  }

  private async evaluateSustainedMetric(params: {
    key: string;
    value: number;
    threshold: number;
    sinceMap: Map<string, number>;
    sustainedMs: number;
    nowMs: number;
    source: string;
    title: string;
    alertMessage: () => string;
    resolvedMessage: () => string;
  }) {
    const { key, value, threshold, sinceMap, sustainedMs, nowMs } = params;

    if (value >= threshold) {
      const startedAt = sinceMap.get(key) ?? nowMs;
      sinceMap.set(key, startedAt);

      if (nowMs - startedAt >= sustainedMs) {
        this.activeIncidents.add(key);
        await this.triggerAlert({
          key,
          severity: 'warning',
          category: 'infrastructure',
          source: params.source,
          title: params.title,
          message: params.alertMessage(),
          nowMs,
        });
      }
    } else {
      sinceMap.delete(key);
      if (this.activeIncidents.has(key)) {
        this.activeIncidents.delete(key);
        await this.triggerAlert({
          key: `${key}:resolved`,
          severity: 'resolved',
          category: 'infrastructure',
          source: params.source,
          title: `${params.title} (normalizada)`,
          message: params.resolvedMessage(),
          nowMs,
          bypassCooldown: true,
        });
      }
    }
  }

  private async evaluateRemoteTarget(
    targetId: string,
    label: string,
    service: SecurityDataSource,
    nowMs: number,
  ) {
    const baseline = this.getOrCreateSecurityBaseline(targetId);
    const apiDownKey = `api-down:${targetId}`;

    try {
      const [batch, ipResp] = await Promise.all([
        fetchSecurityLogBatch(
          (query) => service.proxyGet('/security/access-logs', query),
          baseline.cursor,
        ),
        service.proxyGet('/security/ip-summary', {
          onlyPublic: 'true',
        }),
      ]);

      baseline.consecutiveFailures = 0;
      if (baseline.apiMarkedDown) {
        baseline.apiMarkedDown = false;
        this.activeIncidents.delete(apiDownKey);
        if (this.config.apiDownEnabled) {
          await this.triggerAlert({
            key: `${apiDownKey}:resolved`,
            severity: 'resolved',
            category: 'infrastructure',
            source: label,
            title: `Conexión restablecida con ${label}`,
            message: `✅ *Backend de ${label} accesible nuevamente*`,
            nowMs,
            bypassCooldown: true,
          });
        }
      }

      const { errorLogs, clientErrorLogs, recentLogs } = batch;
      const ipItems = readRows<IpSummary>(ipResp);
      if (batch.truncated) {
        console.warn(`[Alerts] ${label}: ráfaga de eventos superior a 1000 por ciclo, se procesa el resto en el próximo.`);
      }

      // Logins sospechosos y permisos denegados (en la inicialización solo aprende)
      const authAlerts = this.remoteAuthDetector.evaluate(
        targetId,
        label,
        [...recentLogs, ...clientErrorLogs, ...errorLogs],
        {
          allowedCountries: this.config.allowedCountries,
          permissionDenyThreshold: this.config.permissionDenyThreshold,
        },
        nowMs,
      );
      if (baseline.initialized && this.config.remoteLoginWatchEnabled) {
        await this.raiseDetected(authAlerts, 'security', label, nowMs, targetId);
      }

      // 0. Métricas de base de datos reportadas por el backend remoto (summary)
      const remoteSummary = batch.summary;
      if (remoteSummary) {
        const publicDbConns = Number(remoteSummary.publicDbConnections || 0);
        if (this.config.dbPublicConnEnabled && publicDbConns > 0) {
          await this.triggerAlert({
            key: `db-public-remote:${targetId}`,
            severity: 'critical',
            category: 'security',
            source: `${label} DB`,
            title: `Conexión pública a Base de Datos (${label})`,
            message: [
              `🚨 *Conexión externa detectada en PostgreSQL (${label})*`,
              `• *Conexiones desde IP pública:* ${publicDbConns}`,
              `• *Conexiones activas totales:* ${remoteSummary.activeDbConnections ?? '?'}`,
              `🚨 *CUIDADO — REVISAR ESTO:* Hay sesiones conectadas directo desde Internet a PostgreSQL. Revisar firewall y pg_hba inmediatamente.`,
            ].join('\n'),
            nowMs,
          });
        }

        const activeDbConns = Number(remoteSummary.activeDbConnections || 0);
        if (
          this.config.dbHighConnectionsEnabled &&
          activeDbConns >= this.config.dbConnectionsThreshold
        ) {
          await this.triggerAlert({
            key: `db-high-conn-remote:${targetId}`,
            severity: 'warning',
            category: 'infrastructure',
            source: `${label} DB`,
            title: `Conexiones altas en Base de Datos (${label})`,
            message: `⚠️ *Saturación de conexiones en PostgreSQL (${label})*\n• *Conexiones activas:* ${activeDbConns} (umbral ${this.config.dbConnectionsThreshold})`,
            nowMs,
          });
        }
      }

      if (!baseline.initialized) {
        baseline.lastMax5xxId = errorLogs.reduce(
          (max, item) => Math.max(max, Number(item?.id || 0)),
          0,
        );
        baseline.lastMax4xxId = clientErrorLogs.reduce(
          (max, item) => Math.max(max, Number(item?.id || 0)),
          0,
        );
        baseline.lastMaxDangerLogId = [
          ...errorLogs,
          ...clientErrorLogs,
          ...recentLogs,
        ].reduce((max, item) => Math.max(max, Number(item?.id || 0)), 0);
        for (const ip of ipItems) {
          const addr = String(ip?.ipAddress || '');
          if (!addr) continue;
          baseline.lastFailedByIp.set(addr, Number(ip?.loginFailedCount || 0));
          if (ip?.countryCode) {
            baseline.seenCountryIps.add(addr);
          }
        }
        for (const log of recentLogs) {
          if (log?.ipAddress && log?.countryCode) {
            baseline.seenCountryIps.add(String(log.ipAddress));
          }
        }
        baseline.initialized = true;
        return;
      }

      // 1. Errores 500 nuevos
      if (this.config.errors5xxEnabled && errorLogs.length > 0) {
        const new5xx = errorLogs
          .filter((item) => Number(item?.id || 0) > baseline.lastMax5xxId)
          .sort((a, b) => Number(a?.id || 0) - Number(b?.id || 0));

        if (new5xx.length > 0) {
          baseline.lastMax5xxId = Math.max(
            baseline.lastMax5xxId,
            ...new5xx.map((x) => Number(x?.id || 0)),
          );
          const latest = new5xx[new5xx.length - 1];
          const detailMsg = formatDetailsMessage(latest?.details);
          const extra =
            new5xx.length > 1 ? ` (+${new5xx.length - 1} error/es más)` : '';
          const hit5xx = classifySecurityHit({
            path: latest?.path,
            details: latest?.details,
            statusCode: latest?.statusCode || 500,
          });
          const criticalRoute = isCriticalAppPath(latest?.path);
          const dangerReasons5xx = [
            ...hit5xx.reasons,
            criticalRoute ? 'Fallo en endpoint crítico (auth/pagos/órdenes)' : null,
            new5xx.length >= 3 ? `${new5xx.length} errores 5xx seguidos en este ciclo` : null,
          ].filter(Boolean) as string[];

          // Clave sin query string: el mismo bug en la misma ruta (ej. cada tecla del buscador)
          // respeta el cooldown en vez de generar un WhatsApp por cada variante de ?search=...
          const routeKey = String(latest?.path || 'unknown').split('?')[0];
          await this.triggerAlert({
            key: `5xx:${targetId}:${routeKey}`,
            // Un error 500 es una falla del sistema: importa aunque lo dispare una IP propia.
            alertEvenIfTrusted: true,
            ip: latest?.ipAddress || null,
            targetId,
            severity: 'critical',
            category: 'security',
            source: label,
            title: `Error ${latest?.statusCode || 500} en ${label}`,
            message: [
              `🚨 *Error ${latest?.statusCode || 500} en ${label}*${extra}`,
              `• *Ruta:* ${latest?.method || 'HTTP'} ${latest?.path || '—'}`,
              `• *IP:* ${latest?.ipAddress || '—'}${latest?.countryName ? ` (${latest.countryName})` : ''}`,
              latest?.usernameAttempted
                ? `• *Usuario:* ${latest.usernameAttempted}`
                : null,
              detailMsg ? `• *Detalle:* ${detailMsg}` : null,
              dangerReasons5xx.length > 0
                ? `🚨 *CUIDADO — REVISAR ESTO:* ${dangerReasons5xx.join(' · ')}.`
                : null,
            ]
              .filter(Boolean)
              .join('\n'),
            nowMs,
          });
        }
      }

      // 1b. Sondas de ataque / payloads peligrosos inmediatos (SQLi, Traversal, RCE, .env/.git, exploits 200/500)
      const combinedLogs = [...errorLogs, ...clientErrorLogs, ...recentLogs];
      const maxSeenLogId = combinedLogs.reduce(
        (max, item) => Math.max(max, Number(item?.id || 0)),
        baseline.lastMaxDangerLogId,
      );
      const dangerByIp = new Map<
        string,
        { sample: SecurityLog; reasons: Set<string>; count: number; notify: boolean }
      >();
      const seenDangerIds = new Set<number>();
      for (const item of combinedLogs) {
        const logId = Number(item?.id || 0);
        if (logId <= baseline.lastMaxDangerLogId || seenDangerIds.has(logId)) {
          continue;
        }
        seenDangerIds.add(logId);
        const addr = String(item?.ipAddress || '').trim();
        if (!addr || item?.isPrivateIp) continue;
        const hit = classifySecurityHit({
          path: item?.path,
          details: item?.details,
          statusCode: item?.statusCode,
        });
        if (!hit.immediateAlert) continue;

        const notifiable = isNotifiableSecurityHit({
          path: item?.path,
          details: item?.details,
          statusCode: item?.statusCode,
        });
        const entry = dangerByIp.get(addr) || {
          sample: item,
          reasons: new Set<string>(),
          count: 0,
          notify: false,
        };
        entry.count += 1;
        if (notifiable && !entry.notify) {
          // Mostrar como muestra el hit que realmente importa (respondió 200/500 o payload activo)
          entry.sample = item;
          entry.notify = true;
        }
        hit.reasons.forEach((r) => entry.reasons.add(r));
        dangerByIp.set(addr, entry);
      }
      baseline.lastMaxDangerLogId = maxSeenLogId;

      for (const [addr, danger] of dangerByIp.entries()) {
        const s = danger.sample;
        await this.triggerAlert({
          key: `danger:${targetId}:${addr}`,
          ip: addr,
          targetId,
          severity: 'critical',
          category: 'security',
          source: label,
          title: `Posible intento de ataque en ${label}`,
          message: [
            `🚨 *CUIDADO — REVISAR ESTO: Posible intento de ataque en ${label}*`,
            `• *Detectado:* ${Array.from(danger.reasons).join(' · ')}`,
            `• *Endpoint:* ${s?.method || 'HTTP'} ${s?.path || '—'} (HTTP ${s?.statusCode || '—'})${danger.count > 1 ? ` (+${danger.count - 1} más)` : ''}`,
            `• *IP:* ${addr}`,
            `• *Ubicación:* ${[s?.city, s?.countryName].filter(Boolean).join(', ') || s?.countryCode || 'Desconocida'}${s?.ispOrg ? ` · ${s.ispOrg}` : ''}`,
            `• *Acción sugerida:* Verificar si respondió 200/500 y bloquear la IP en firewall/proxy si persiste.`,
          ].join('\n'),
          nowMs,
          notify: danger.notify,
          suppressedReason: danger.notify
            ? null
            : 'Sondeo de scanner rechazado por el servidor (4xx): no expuso nada',
        });
      }

      // 2. Fuerza bruta y países inusuales por IP (ventana móvil de 5 min)
      const ipMetaMap = new Map<string, IpSummary>();
      const allowedSet = new Set(this.config.allowedCountries);
      for (const ip of ipItems) {
        const addr = String(ip?.ipAddress || '').trim();
        if (!addr || ip?.isPrivateIp) continue;
        ipMetaMap.set(addr, ip);

        const countryCode = String(ip?.countryCode || '')
          .trim()
          .toUpperCase();
        const isForeign =
          /^[A-Z]{2}$/.test(countryCode) && !allowedSet.has(countryCode);
        const isCloud = isCloudOrHostingIsp(ip?.ispOrg);

        const failedCount = Number(ip?.loginFailedCount || 0);
        const prevFailed = baseline.lastFailedByIp.get(addr) ?? 0;
        baseline.lastFailedByIp.set(addr, failedCount);
        const deltaFailed = Math.max(0, failedCount - prevFailed);
        const recentFailed = recordWindowDelta(
          baseline.windowFailedByIp,
          addr,
          deltaFailed,
          nowMs,
        );

        if (
          this.config.bruteForceEnabled &&
          recentFailed >= this.config.bruteForceThreshold
        ) {
          baseline.windowFailedByIp.delete(addr);
          const multiUser = String(ip?.usernamesAttempted || '').includes(',');
          const highRiskBrute = isForeign || isCloud || multiUser;
          await this.triggerAlert({
            key: `bruteforce:${targetId}:${addr}`,
            ip: addr,
            targetId,
            severity: 'critical',
            category: 'security',
            source: label,
            title: `Posible fuerza bruta en ${label}`,
            message: [
              `🛡️ *Posible fuerza bruta en ${label}*`,
              `• *IP:* ${addr}`,
              `• *Ubicación:* ${[ip?.city, ip?.countryName].filter(Boolean).join(', ') || ip?.countryCode || 'Desconocida'}${ip?.ispOrg ? ` · ${ip.ispOrg}` : ''}`,
              `• *Logins fallidos (últimos 5m):* ${recentFailed} (acumulado: ${failedCount})`,
              ip?.usernamesAttempted
                ? `• *Usuarios probados:* ${ip.usernamesAttempted}`
                : null,
              highRiskBrute
                ? `🚨 *CUIDADO — REVISAR ESTO:* Ataque activo sobre credenciales desde origen externo/nube o probando múltiples cuentas. Verificar bloqueos.`
                : `⚠️ *CUIDADO — REVISAR ESTO:* Revisar si corresponde a un usuario bloqueado o intento no autorizado.`,
            ]
              .filter(Boolean)
              .join('\n'),
            nowMs,
          });
        }

        if (
          this.config.unusualCountryEnabled &&
          // El borde (Traefik) no tiene logins: los bots extranjeros se ven en el mapa y en
          // las alertas de escaneo; una alerta por cada IP extranjera solo llenaría el panel.
          targetId !== 'edge' &&
          isForeign &&
          !baseline.seenCountryIps.has(addr)
        ) {
          baseline.seenCountryIps.add(addr);
          const recentHitsForIp = combinedLogs
            .filter((log) => String(log?.ipAddress || '').trim() === addr && log?.path)
            .map((log) => ({ path: String(log.path), statusCode: log?.statusCode }));
          const countryThreat = assessCountryAlertThreat({
            loginSuccessCount: ip?.loginSuccessCount,
            loginFailedCount: failedCount,
            serverErrorCount: ip?.serverErrorCount,
            apiRejectedCount: ip?.apiRejectedCount,
            clientErrorCount: ip?.clientErrorCount,
            ispOrg: ip?.ispOrg,
            recentHits: recentHitsForIp,
          });
          // Solo a WhatsApp si hubo login (OK/fallido), errores 5xx, rechazos de permisos
          // o un ataque que no fue rechazado. Visitas/crawlers/sondeos 404 quedan en el panel.
          const notifyCountry = countryThreat.level === 'critical';

          await this.triggerAlert({
            key: `country:${targetId}:${countryCode}:${addr}`,
            ip: addr,
            targetId,
            severity: countryThreat.level === 'critical' ? 'critical' : 'warning',
            category: 'security',
            source: label,
            title: `Acceso desde país inusual (${countryCode}) en ${label}`,
            message: [
              `🌍 *Acceso desde país fuera de lista permitida (${label})*`,
              `• *País:* ${ip?.countryName || countryCode} (${countryCode})`,
              `• *IP:* ${addr}`,
              ip?.city || ip?.ispOrg
                ? `• *Ciudad / ISP:* ${[ip?.city, ip?.ispOrg].filter(Boolean).join(' · ')}`
                : null,
              `• *Eventos:* ${ip?.totalEvents ?? 1} (Logins OK: ${ip?.loginSuccessCount ?? 0}, Fallidos: ${failedCount})`,
              countryThreat.dangerous
                ? `🚨 *CUIDADO — REVISAR ESTO:* ${countryThreat.reasons.join(' · ')}.`
                : `ℹ️ *Evaluación:* ${countryThreat.reasons.join(' · ')}.`,
            ]
              .filter(Boolean)
              .join('\n'),
            nowMs,
            notify: notifyCountry,
            suppressedReason: notifyCountry
              ? null
              : 'Acceso extranjero de bajo riesgo (sin logins, sin 5xx, sin ataques efectivos)',
          });
        }
      }

      // 3. Escaneo / ráfagas 4xx en ventana móvil de 5 minutos (por defecto ignora HTTP 400 de validación)
      if (clientErrorLogs.length > 0) {
        const new4xx = clientErrorLogs.filter(
          (item) => Number(item?.id || 0) > baseline.lastMax4xxId,
        );
        baseline.lastMax4xxId = Math.max(
          baseline.lastMax4xxId,
          ...clientErrorLogs.map((x) => Number(x?.id || 0)),
        );

        const batchByIp = new Map<
          string,
          {
            count: number;
            notifiable: number;
            codes: Set<number>;
            paths: Set<string>;
            sample: SecurityLog;
          }
        >();

        for (const item of new4xx) {
          const addr = String(item?.ipAddress || '').trim();
          const status = Number(item?.statusCode || 0);
          if (!addr || item?.isPrivateIp) continue;
          if (this.config.scan4xxIgnore400 && status === 400) continue;
          if (
            isIgnoredSecurityLog(
              { path: item?.path, statusCode: status },
              this.config.ignored4xxPaths,
            )
          ) {
            continue;
          }

          const entry = batchByIp.get(addr) || {
            count: 0,
            notifiable: 0,
            codes: new Set<number>(),
            paths: new Set<string>(),
            sample: item,
          };
          entry.count += 1;
          if (
            status !== 404 ||
            classifySecurityHit({ path: item?.path, details: item?.details }).activeInjection
          ) {
            entry.notifiable += 1;
          }
          if (status > 0) entry.codes.add(status);
          if (item?.path) entry.paths.add(String(item.path));
          batchByIp.set(addr, entry);
        }

        if (this.config.scan4xxEnabled) {
          for (const [addr, batch] of batchByIp.entries()) {
            const recent4xx = recordWindowDelta(
              baseline.window4xxByIp,
              addr,
              batch.count,
              nowMs,
            );
            const recentNotifiable = recordWindowDelta(
              baseline.windowNotifiable4xxByIp,
              addr,
              batch.notifiable,
              nowMs,
            );
            if (recent4xx >= this.config.scan4xxThreshold) {
              baseline.window4xxByIp.delete(addr);
              baseline.windowNotifiable4xxByIp.delete(addr);
              const meta = ipMetaMap.get(addr) || batch.sample;
              const codesArr = Array.from(batch.codes).sort();
              const pathsArr = Array.from(batch.paths);
              const codesText = codesArr.join(', ') || '4xx';
              const pathsText = pathsArr.slice(0, 3).join(', ');
              const burstThreat = assess4xxBurstThreat({
                paths: pathsArr,
                codes: codesArr,
                countryCode: meta?.countryCode,
                allowedCountries: this.config.allowedCountries,
                ispOrg: meta?.ispOrg,
              });

              // Todo 404 y sin payload activo: el scanner no encontró nada → solo panel.
              const only404 = recentNotifiable === 0;
              const notifyBurst = burstThreat.dangerous && !only404;

              await this.triggerAlert({
                key: `scan4xx:${targetId}:${addr}`,
                ip: addr,
                targetId,
                severity: notifyBurst ? 'critical' : 'warning',
                category: 'security',
                source: label,
                title: `Escaneo / picos 4xx en ${label}`,
                message: [
                  `⚠️ *Ráfaga sospechosa de errores ${codesText} en ${label}*`,
                  `• *IP:* ${addr}`,
                  `• *Ubicación:* ${[meta?.city, meta?.countryName].filter(Boolean).join(', ') || meta?.countryCode || 'Desconocida'}${meta?.ispOrg ? ` · ${meta.ispOrg}` : ''}`,
                  `• *Errores en últimos 5 min:* ${recent4xx}`,
                  pathsText ? `• *Rutas:* ${pathsText}` : null,
                  notifyBurst
                    ? `🚨 *CUIDADO — REVISAR ESTO:* ${burstThreat.reasons.join(' · ')}.`
                    : `ℹ️ *Evaluación:* ${burstThreat.reasons.join(' · ')}.`,
                ]
                  .filter(Boolean)
                  .join('\n'),
                nowMs,
                notify: notifyBurst,
                suppressedReason: notifyBurst
                  ? null
                  : only404
                    ? 'Escaneo con todas las respuestas en 404: no encontró ni expuso nada'
                    : 'Ráfaga 4xx de bajo riesgo sin rutas de explotación',
              });
            }
          }
        }
      }
    } catch (err) {
      baseline.consecutiveFailures += 1;
      if (
        this.config.apiDownEnabled &&
        baseline.consecutiveFailures >= 2 &&
        !baseline.apiMarkedDown
      ) {
        baseline.apiMarkedDown = true;
        this.activeIncidents.add(apiDownKey);
        await this.triggerAlert({
          key: apiDownKey,
          severity: 'critical',
          category: 'infrastructure',
          source: label,
          title: `Backend ${label} inaccesible`,
          message: `🔴 *Sin conexión con backend de ${label}*\n• *Motivo:* ${errorMessage(err, 'Error consultando API')}\n• *Fallos consecutivos:* ${baseline.consecutiveFailures}`,
          nowMs,
        });
      }
    }
  }

  private async evaluateDatabaseTarget(
    db: DbTargetMetricsDto,
    nowMs: number,
  ) {
    const dbDownKey = `db-down:${db.project}`;

    if (!db.reachable) {
      const fails = (this.dbConsecutiveFailures.get(db.project) ?? 0) + 1;
      this.dbConsecutiveFailures.set(db.project, fails);
      if (fails >= 2 && !this.dbMarkedDown.has(db.project)) {
        this.dbMarkedDown.add(db.project);
        this.activeIncidents.add(dbDownKey);
        await this.triggerAlert({
          key: dbDownKey,
          severity: 'critical',
          category: 'infrastructure',
          source: `${db.project} DB`,
          title: `PostgreSQL inaccesible (${db.project})`,
          message: `🔴 *Sin conexión con PostgreSQL de ${db.project}*\n• *Destino:* ${db.targetHost || 'N/A'}\n• *Error:* ${db.error || 'Error de conexión'}`,
          nowMs,
        });
      }
      return;
    }

    this.dbConsecutiveFailures.set(db.project, 0);
    if (this.dbMarkedDown.has(db.project)) {
      this.dbMarkedDown.delete(db.project);
      this.activeIncidents.delete(dbDownKey);
      await this.triggerAlert({
        key: `${dbDownKey}:resolved`,
        severity: 'resolved',
        category: 'infrastructure',
        source: `${db.project} DB`,
        title: `PostgreSQL recuperado (${db.project})`,
        message: `✅ *PostgreSQL de ${db.project} accesible nuevamente* (${db.targetHost || ''})`,
        nowMs,
        bypassCooldown: true,
      });
    }

    if (this.config.dbIntegrityEnabled) {
      await this.checkDatabaseIntegrity(db, nowMs);
    }

    if (this.config.dbPublicConnEnabled && db.publicConnections > 0) {
      await this.triggerAlert({
        key: `db-public:${db.project}`,
        severity: 'critical',
        category: 'security',
        source: `${db.project} DB`,
        title: `Acceso público a PostgreSQL (${db.project})`,
        message: [
          `🚨 *Conexión externa detectada en PostgreSQL (${db.project})*`,
          `• *Conexiones desde IP pública:* ${db.publicConnections}`,
          db.publicClientIps.length > 0
            ? `• *IPs detectadas:* ${db.publicClientIps.join(', ')}`
            : null,
          `• *Sesiones activas totales:* ${db.activeConnections}/${db.maxConnections}`,
          `🚨 *CUIDADO — REVISAR ESTO:* Base de datos recibiendo conexiones desde una IP pública externa. Cerrar acceso externo / verificar firewall y pg_hba.`,
        ]
          .filter(Boolean)
          .join('\n'),
        nowMs,
      });
    }

    if (
      this.config.dbHighConnectionsEnabled &&
      db.activeConnections >= this.config.dbConnectionsThreshold
    ) {
      await this.triggerAlert({
        key: `db-high-conn:${db.project}`,
        severity: 'warning',
        category: 'infrastructure',
        source: `${db.project} DB`,
        title: `Conexiones altas en PostgreSQL (${db.project})`,
        message: `⚠️ *Uso elevado de conexiones en PostgreSQL (${db.project})*\n• *Activas:* ${db.activeConnections} (total abiertas: ${db.totalConnections}/${db.maxConnections})\n• *En espera/bloqueo:* ${db.waitingConnections}`,
        nowMs,
      });
    }

    if (this.config.dbSlowQueryEnabled) {
      const slow = db.longRunningQueries.filter(
        (q) => q.durationSec >= this.config.dbSlowQuerySeconds,
      );
      if (slow.length > 0) {
        const top = slow[0];
        await this.triggerAlert({
          key: `db-slow:${db.project}`,
          severity: 'warning',
          category: 'security',
          source: `${db.project} DB`,
          title: `Query lenta o bloqueada en ${db.project}`,
          message: [
            `🐢 *Consulta SQL prolongada en PostgreSQL (${db.project})*`,
            `• *Duración:* ${top.durationSec}s (umbral ${this.config.dbSlowQuerySeconds}s)${slow.length > 1 ? ` (+${slow.length - 1} más)` : ''}`,
            `• *Usuario / IP:* ${top.username} @ ${top.clientAddr || 'local'}`,
            top.waitEventType ? `• *Espera/Lock:* ${top.waitEventType}` : null,
            top.queryPreview ? `• *Query:* ${top.queryPreview}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
          nowMs,
        });
      }
    }
  }

  private async checkDatabaseIntegrity(db: DbTargetMetricsDto, nowMs: number) {
    if (db.roles) {
      const current = new Map(
        db.roles.map((r) => [r.name, { superuser: r.superuser, canLogin: r.canLogin }]),
      );
      const prev = this.dbRoleBaseline.get(db.project);
      if (prev) {
        const created = db.roles.filter((r) => !prev.has(r.name));
        const escalated = db.roles.filter(
          (r) => prev.has(r.name) && r.superuser && !prev.get(r.name)!.superuser,
        );
        if (created.length > 0 || escalated.length > 0) {
          await this.triggerAlert({
            key: `db-roles:${db.project}:${[...created, ...escalated].map((r) => r.name).join(',')}`,
            severity: 'critical',
            category: 'security',
            source: `${db.project} DB`,
            title: `Cambio de usuarios/privilegios en PostgreSQL (${db.project})`,
            message: [
              `🚨 *Cambio de usuarios o privilegios en PostgreSQL (${db.project})*`,
              created.length > 0
                ? `• *Usuarios/roles nuevos:* ${created.map((r) => `${r.name}${r.superuser ? ' (SUPERUSER)' : ''}${r.canLogin ? ' [login]' : ''}`).join(', ')}`
                : null,
              escalated.length > 0
                ? `• *Ahora con SUPERUSER:* ${escalated.map((r) => r.name).join(', ')}`
                : null,
              `🚨 *CUIDADO — REVISAR ESTO:* Si no fue una migración tuya, es una señal típica de intrusión (persistencia en la BD).`,
            ]
              .filter(Boolean)
              .join('\n'),
            nowMs,
          });
        }
      }
      this.dbRoleBaseline.set(db.project, current);
    }

    const prevDeadlocks = this.dbDeadlocksBaseline.get(db.project);
    this.dbDeadlocksBaseline.set(db.project, db.deadlocks);
    if (prevDeadlocks !== undefined && db.deadlocks > prevDeadlocks) {
      await this.triggerAlert({
        key: `db-deadlock:${db.project}`,
        severity: 'warning',
        category: 'infrastructure',
        source: `${db.project} DB`,
        title: `Deadlock en PostgreSQL (${db.project})`,
        message: `🔒 *Deadlock detectado en PostgreSQL (${db.project})*\n• *Nuevos deadlocks:* ${db.deadlocks - prevDeadlocks} (total histórico: ${db.deadlocks})\n• *Acción sugerida:* Revisar transacciones concurrentes en los logs de PostgreSQL (operaciones que fallaron para el usuario).`,
        nowMs,
      });
    }
  }

  private getOrCreateSecurityBaseline(targetId: string): SecurityTargetBaseline {
    let existing = this.securityBaselines.get(targetId);
    if (!existing) {
      existing = {
        initialized: false,
        lastMax5xxId: 0,
        lastMax4xxId: 0,
        lastMaxDangerLogId: 0,
        lastFailedByIp: new Map(),
        windowFailedByIp: new Map(),
        window4xxByIp: new Map(),
        windowNotifiable4xxByIp: new Map(),
        seenCountryIps: new Set(),
        consecutiveFailures: 0,
        apiMarkedDown: false,
        cursor: createCursorState(),
      };
      this.securityBaselines.set(targetId, existing);
    }
    return existing;
  }

  private async triggerAlert(params: {
    key: string;
    severity: AlertSeverity;
    category: 'security' | 'infrastructure';
    source: string;
    title: string;
    message: string;
    nowMs: number;
    bypassCooldown?: boolean;
    /** false = se guarda en el historial del panel pero NO se envía a WhatsApp. Default true. */
    notify?: boolean;
    suppressedReason?: string | null;
    ip?: string | null;
    targetId?: string | null;
    /** La alerta no trata sobre quién es la IP: se envía aunque sea de confianza. */
    alertEvenIfTrusted?: boolean;
  }) {
    const fromTrustedIp = !params.alertEvenIfTrusted && this.isTrustedIp(params.ip);
    const notify = params.notify !== false && !fromTrustedIp;
    const cooldownMs = this.config.cooldownMinutes * 60 * 1000;
    // Las filtradas usan su propio cooldown: una alerta de bajo riesgo no debe silenciar
    // una alerta importante posterior con la misma clave (ej. misma IP que luego obtiene 200).
    const cooldownKey = notify ? params.key : `${params.key}:silent`;
    const prevSentAt = this.lastCooldownAt.get(cooldownKey);

    if (
      !params.bypassCooldown &&
      prevSentAt !== undefined &&
      params.nowMs - prevSentAt < cooldownMs
    ) {
      return;
    }

    this.lastCooldownAt.set(cooldownKey, params.nowMs);

    let sentViaWhatsapp = false;
    let whatsappError: string | null = null;

    const waConfig = this.whatsappService.getConfig();
    const waStatus = this.whatsappService.getStatus();

    const canSendWhatsapp =
      notify &&
      Boolean(waConfig.alertsEnabled && waConfig.selectedGroupId) &&
      waStatus.status === 'connected';
    const groupKey =
      this.dispatchBatch && params.ip ? `${params.source}|${params.ip}` : null;

    if (canSendWhatsapp && groupKey && this.dispatchBatch) {
      // Se envía al final del ciclo, combinado con las demás alertas de la misma IP.
      this.dispatchBatch.add({
        groupKey,
        source: params.source,
        ip: String(params.ip),
        title: params.title,
        message: params.message,
        severity: params.severity,
      });
    } else if (canSendWhatsapp) {
      try {
        await this.whatsappService.sendAlertMessage(params.message);
        sentViaWhatsapp = true;
      } catch (err) {
        whatsappError = errorMessage(err, 'Error enviando mensaje por WhatsApp');
      }
    }

    if (
      notify &&
      !sentViaWhatsapp &&
      !groupKey &&
      waConfig.alertsEnabled &&
      waConfig.selectedGroupId &&
      params.severity !== 'resolved'
    ) {
      this.undelivered.push({ title: params.title, createdAt: params.nowMs });
      if (this.undelivered.length > MAX_UNDELIVERED) {
        this.undelivered.splice(0, this.undelivered.length - MAX_UNDELIVERED);
      }
    }

    const event: AlertEventDto = {
      id: `${params.nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      key: params.key,
      severity: fromTrustedIp ? 'info' : params.severity,
      category: params.category,
      source: params.source,
      title: params.title,
      message: params.message,
      sentViaWhatsapp,
      whatsappError,
      whatsappSuppressedReason: notify
        ? null
        : fromTrustedIp
          ? 'IP de confianza: solo registro en el panel'
          : params.suppressedReason || 'Baja relevancia: solo registro en el panel',
      createdAt: new Date(params.nowMs).toISOString(),
      ip: params.ip ?? null,
      targetId: params.targetId ?? null,
    };

    if (canSendWhatsapp && groupKey) {
      this.batchedEvents.set(groupKey, [...(this.batchedEvents.get(groupKey) || []), event]);
    }

    this.history.unshift(event);
    if (this.history.length > MAX_HISTORY_ITEMS) {
      this.history.length = MAX_HISTORY_ITEMS;
    }

    console.log(
      `[Alerts] ${params.severity.toUpperCase()} (${params.source}): ${params.title} [whatsapp=${notify ? sentViaWhatsapp : 'filtrada'}]`,
    );
    this.emitStatus();
  }

  private scheduleSecurityPoll(immediate = false) {
    if (this.securityTimer) {
      clearTimeout(this.securityTimer);
      this.securityTimer = null;
    }
    if (this.stopped) return;

    const delayMs = immediate
      ? 5000
      : this.config.securityPollIntervalSeconds * 1000;

    this.securityTimer = setTimeout(async () => {
      await this.pollSecurityTargets();
      this.scheduleSecurityPoll(false);
    }, delayMs);
  }

  /** Envía un WhatsApp por IP con todas las detecciones agrupadas del ciclo. */
  private async flushDispatchBatch(nowMs: number) {
    const batch = this.dispatchBatch;
    this.dispatchBatch = null;
    if (!batch || batch.size === 0) return;

    for (const dispatch of batch.drain()) {
      const groupKey = dispatch.items[0].groupKey;
      const events = this.batchedEvents.get(groupKey) || [];
      this.batchedEvents.delete(groupKey);
      try {
        await this.whatsappService.sendAlertMessage(dispatch.message);
        events.forEach((e) => (e.sentViaWhatsapp = true));
      } catch (err) {
        const msg = errorMessage(err, 'Error enviando mensaje por WhatsApp');
        events.forEach((e) => (e.whatsappError = msg));
        if (dispatch.items.some((i) => i.severity !== 'resolved')) {
          this.undelivered.push({ title: dispatch.items[0].title, createdAt: nowMs });
          if (this.undelivered.length > MAX_UNDELIVERED) {
            this.undelivered.splice(0, this.undelivered.length - MAX_UNDELIVERED);
          }
        }
      }
    }
    this.batchedEvents.clear();
    this.emitStatus();
  }

  private persistState() {
    this.stateStore.scheduleSave({
      history: this.history,
      activeIncidents: Array.from(this.activeIncidents),
      meta: this.meta,
    });
  }

  private emitStatus() {
    this.persistState();
    if (this.io && this.io.sockets.sockets.size > 0) {
      this.io.emit('alerts:update', this.getStatus());
    }
  }

  private loadConfigFromDisk(): AlertRulesConfigDto {
    try {
      if (!fs.existsSync(this.configFilePath)) {
        return buildDefaultAlertConfig();
      }
      const parsed = JSON.parse(fs.readFileSync(this.configFilePath, 'utf8'));
      return normalizeAlertConfig(
        parsed || {},
        null,
        parsed?.updatedAt ? String(parsed.updatedAt) : null,
      );
    } catch {
      return buildDefaultAlertConfig();
    }
  }

  private saveConfigToDisk(config: AlertRulesConfigDto) {
    fs.mkdirSync(path.dirname(this.configFilePath), { recursive: true });
    fs.writeFileSync(
      this.configFilePath,
      JSON.stringify(config, null, 2),
      'utf8',
    );
  }
}
