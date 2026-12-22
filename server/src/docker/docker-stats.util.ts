import fs from 'node:fs';

/** Subconjunto de `GET /containers/json` que usamos. */
export interface DockerContainer {
  Id: string;
  Names?: string[];
  Image?: string;
  Labels?: Record<string, string>;
  State?: string;
  Status?: string;
  Created?: number;
  Ports?: DockerPort[];
}

export interface DockerPort {
  IP?: string;
  PublicPort?: number;
  Type?: string;
}

interface DockerCpuStats {
  cpu_usage?: { total_usage?: number };
  system_cpu_usage?: number;
  online_cpus?: number;
}

/** Subconjunto de `GET /containers/{id}/stats` que usamos (cgroup v1 y v2). */
export interface DockerStats {
  cpu_stats?: DockerCpuStats;
  precpu_stats?: DockerCpuStats;
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: { inactive_file?: number; cache?: number };
  };
  networks?: Record<string, { rx_bytes?: number; tx_bytes?: number }>;
  blkio_stats?: { io_service_bytes_recursive?: Array<{ op?: string; value?: number }> | null };
  pids_stats?: { current?: number };
}

export interface ContainerMetricDto {
  id: string;
  shortId: string;
  name: string;
  displayName?: string;
  domains?: string[];
  composeProject?: string | null;
  image: string;
  project: string;
  state: string;
  status: string;
  health: string | null;
  createdAt: number;
  cpuPercent: number;
  ramUsedMb: number;
  ramLimitMb: number;
  ramPercent: number;
  netRxMb: number;
  netTxMb: number;
  blockReadMb: number;
  blockWriteMb: number;
  pids: number;
  /** Puertos publicados en todas las interfaces (0.0.0.0 / ::), ej. "5432/tcp". */
  publicPorts?: string[];
  /** true si lo creó Coolify (label coolify.managed=true). */
  managedByCoolify?: boolean;
  /** HostConfig.Privileged (se inspecciona una sola vez por contenedor). */
  privileged?: boolean | null;
}

export interface HostSummaryDto {
  hostname: string;
  osName: string;
  dockerVersion: string | null;
  mode: 'docker' | 'host-fallback';
  cpuCount: number;
  cpuPercentTotal: number;
  loadAvg1m: number;
  ramTotalMb: number;
  ramUsedContainersMb: number;
  ramPercentContainers: number;
  containersTotal: number;
  containersRunning: number;
  containersStopped: number;
  uptimeSec: number;
  diskTotalGb?: number | null;
  diskUsedGb?: number | null;
  diskPercent?: number | null;
}

export interface MonitorSnapshotDto {
  timestamp: string;
  host: HostSummaryDto;
  containers: ContainerMetricDto[];
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function bytesToMb(bytes?: number | null): number {
  if (!bytes || !Number.isFinite(bytes) || bytes < 0) return 0;
  return round2(bytes / (1024 * 1024));
}

/**
 * Calcula el porcentaje de CPU del contenedor normalizado al total de capacidad del VPS (0% - 100%).
 * En Docker, system_cpu_usage acumula el tiempo de todos los núcleos, por lo que
 * (cpuDelta / systemDelta) * 100 ya representa el % sobre el total de vCPUs del servidor.
 */
export function calculateCpuPercent(rawStats: DockerStats): number {
  const cpuTotal = Number(rawStats?.cpu_stats?.cpu_usage?.total_usage || 0);
  const preCpuTotal = Number(
    rawStats?.precpu_stats?.cpu_usage?.total_usage || 0,
  );
  const systemUsage = Number(rawStats?.cpu_stats?.system_cpu_usage || 0);
  const preSystemUsage = Number(rawStats?.precpu_stats?.system_cpu_usage || 0);

  const cpuDelta = cpuTotal - preCpuTotal;
  const systemDelta = systemUsage - preSystemUsage;

  if (cpuDelta <= 0 || systemDelta <= 0) {
    return 0;
  }

  return Math.min(100, round2((cpuDelta / systemDelta) * 100));
}

/**
 * Calcula RAM activa utilizada descontando page cache (compatible con cgroup v1 y cgroup v2).
 */
export function calculateMemoryStats(
  rawStats: DockerStats,
  hostTotalMemBytes = 0,
): { ramUsedMb: number; ramLimitMb: number; ramPercent: number } {
  const usage = Number(rawStats?.memory_stats?.usage || 0);
  const cache = Number(
    rawStats?.memory_stats?.stats?.inactive_file ??
      rawStats?.memory_stats?.stats?.cache ??
      0,
  );
  const usedBytes = Math.max(0, usage - cache);
  const limitBytes = Number(rawStats?.memory_stats?.limit || hostTotalMemBytes || 0);

  const ramUsedMb = bytesToMb(usedBytes);
  const ramLimitMb = bytesToMb(limitBytes);
  const ramPercent =
    limitBytes > 0 ? round2((usedBytes / limitBytes) * 100) : 0;

  return { ramUsedMb, ramLimitMb, ramPercent };
}

export function sumNetworkIo(rawStats: DockerStats): { netRxMb: number; netTxMb: number } {
  const networks = rawStats?.networks || {};
  let rxBytes = 0;
  let txBytes = 0;

  for (const iface of Object.values(networks)) {
    rxBytes += Number(iface?.rx_bytes || 0);
    txBytes += Number(iface?.tx_bytes || 0);
  }

  return {
    netRxMb: bytesToMb(rxBytes),
    netTxMb: bytesToMb(txBytes),
  };
}

export function sumBlockIo(rawStats: DockerStats): {
  blockReadMb: number;
  blockWriteMb: number;
} {
  const entries = rawStats?.blkio_stats?.io_service_bytes_recursive;
  if (!Array.isArray(entries)) {
    return { blockReadMb: 0, blockWriteMb: 0 };
  }

  let readBytes = 0;
  let writeBytes = 0;
  for (const item of entries) {
    const op = String(item?.op || '').toLowerCase();
    if (op === 'read') readBytes += Number(item?.value || 0);
    if (op === 'write') writeBytes += Number(item?.value || 0);
  }

  return {
    blockReadMb: bytesToMb(readBytes),
    blockWriteMb: bytesToMb(writeBytes),
  };
}

export interface ProjectGroupRule {
  projectName: string;
  patterns: string[];
}

export interface ContainerAliasRule {
  pattern: string;
  alias: string;
}

export function parseProjectGroupRules(raw = ''): ProjectGroupRule[] {
  const entries = raw
    .split(/[;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const rules: ProjectGroupRule[] = [];
  for (const entry of entries) {
    const sepIdx = entry.search(/[=:]/);
    if (sepIdx <= 0) continue;

    const projectName = entry.slice(0, sepIdx).trim();
    const patterns = entry
      .slice(sepIdx + 1)
      .split(',')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);

    if (projectName && patterns.length > 0) {
      rules.push({ projectName, patterns });
    }
  }
  return rules;
}

export function parseContainerAliases(raw = ''): ContainerAliasRule[] {
  const entries = raw
    .split(/[;\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const aliases: ContainerAliasRule[] = [];
  for (const entry of entries) {
    const sepIdx = entry.search(/[=:]/);
    if (sepIdx <= 0) continue;

    const pattern = entry.slice(0, sepIdx).trim().toLowerCase();
    const alias = entry.slice(sepIdx + 1).trim();
    if (pattern && alias) {
      aliases.push({ pattern, alias });
    }
  }
  return aliases;
}

export function resolveContainerDisplayName(
  containerName: string,
  labels: Record<string, string> = {},
  aliases: ContainerAliasRule[] = [],
  image = '',
): string {
  const clean = containerName.replace(/^\/+/, '').trim();
  const searchable = [
    clean.toLowerCase(),
    image.toLowerCase(),
    String(labels['coolify.serviceName'] || '').toLowerCase(),
    String(labels['coolify.name'] || '').toLowerCase(),
  ].filter(Boolean);

  for (const item of aliases) {
    if (searchable.some((text) => text.includes(item.pattern))) {
      return item.alias;
    }
  }

  const serviceLabel = String(labels['coolify.serviceName'] || '').trim();
  if (serviceLabel && !isLikelyOpaqueHash(serviceLabel)) {
    return serviceLabel;
  }

  const coolifyName = String(labels['coolify.name'] || '').trim();
  if (coolifyName && !isLikelyOpaqueHash(coolifyName)) {
    return coolifyName;
  }

  return clean;
}

export function extractTraefikDomains(
  labels: Record<string, string> = {},
): string[] {
  const domains = new Set<string>();
  for (const [key, value] of Object.entries(labels)) {
    if (!key.startsWith('traefik.http.routers.') || !key.endsWith('.rule')) {
      continue;
    }
    const ruleText = String(value || '');
    const hostCalls = ruleText.matchAll(/Host\(([^)]+)\)/gi);
    for (const match of hostCalls) {
      const inner = match[1] || '';
      const quotedHosts = inner.matchAll(/[`'"]([^`'"]+)[`'"]/g);
      for (const h of quotedHosts) {
        const host = String(h[1] || '').trim().toLowerCase();
        if (host) domains.add(host);
      }
    }
  }
  return Array.from(domains);
}

function isLikelyOpaqueHash(value: string): boolean {
  return /^[a-z0-9]{20,}$/i.test(value.trim());
}

/**
 * Detecta a qué proyecto pertenece un contenedor a partir de reglas personalizadas,
 * dominios Traefik, labels Docker/Coolify o su nombre.
 */
export function detectProjectGroup(
  containerName: string,
  labels: Record<string, string> = {},
  options: {
    image?: string;
    domains?: string[];
    customRules?: ProjectGroupRule[];
  } = {},
): string {
  const clean = containerName.replace(/^\/+/, '').trim();
  const lower = clean.toLowerCase();
  const imageLower = String(options.image || '').toLowerCase();
  const domains = options.domains || extractTraefikDomains(labels);
  const domainsLower = domains.map((d) => d.toLowerCase());
  const composeProject = String(labels['com.docker.compose.project'] || '').trim();
  const coolifyProject = String(labels['coolify.projectName'] || '').trim();
  const coolifyService = String(labels['coolify.serviceName'] || '').trim();
  const coolifyResource = String(
    labels['coolify.resourceName'] || labels['coolify.name'] || '',
  ).trim();

  const searchable = [
    lower,
    imageLower,
    ...domainsLower,
    composeProject.toLowerCase(),
    coolifyProject.toLowerCase(),
    coolifyService.toLowerCase(),
    coolifyResource.toLowerCase(),
  ].filter(Boolean);

  if (options.customRules && options.customRules.length > 0) {
    for (const rule of options.customRules) {
      if (
        rule.patterns.some((pattern) =>
          searchable.some((text) => text.includes(pattern)),
        )
      ) {
        return rule.projectName;
      }
    }
  }

  if (
    lower.includes('vps_monitor') ||
    lower.includes('vps-monitor') ||
    /^monitor[-_]/.test(lower) ||
    coolifyService.toLowerCase() === 'monitor-vps' ||
    imageLower.includes('_monitor:') ||
    domainsLower.some((d) => d.startsWith('monitor.') || d.startsWith('monitoreo.') || d.startsWith('www.monitor.'))
  ) {
    return 'VPS Monitor';
  }

  if (
    composeProject === 'source' ||
    composeProject === 'coolify-proxy' ||
    lower.startsWith('coolify') ||
    lower.startsWith('buildx_buildkit') ||
    imageLower.includes('coollabsio/coolify') ||
    imageLower.includes('coollabsio/sentinel') ||
    imageLower.includes('traefik:')
  ) {
    return 'Servidor / Coolify';
  }

  if (
    composeProject === 'monitoring' ||
    imageLower.includes('prom/prometheus') ||
    imageLower.includes('cadvisor') ||
    imageLower.includes('grafana/') ||
    imageLower.includes('node-exporter') ||
    imageLower.includes('postgres-exporter')
  ) {
    return 'Monitoring Legacy';
  }

  if (coolifyProject) {
    return coolifyProject;
  }

  if (coolifyService) {
    return coolifyService;
  }

  if (composeProject && !isLikelyOpaqueHash(composeProject)) {
    return composeProject;
  }

  const prefix = clean.split(/[-_]/)[0];
  return prefix || 'General';
}

/**
 * Contenedores efímeros que solo existen durante un build (Coolify / BuildKit).
 * No representan un servicio, así que nunca deben contar como "caídos".
 */
export function isBuildHelperContainer(name: string): boolean {
  const lower = String(name || '').replace(/^\//, '').toLowerCase();
  return lower.startsWith('buildx_buildkit');
}

/**
 * Identidad estable de un servicio a través de redeploys.
 * Coolify nombra cada despliegue como `<servicio>-<uuid>-<timestamp>`
 * (ej. `front-t1p8...-20261204T123322`). Al redeployar se crea un contenedor
 * nuevo y el viejo queda detenido/eliminado, por lo que hay que quitar el
 * sufijo de deploy para no confundir un redeploy con una caída.
 */
export function getContainerServiceKey(name: string): string {
  return String(name || '')
    .replace(/^\//, '')
    .replace(/[-_]\d{8}T\d{6}$/i, '')
    .replace(/[-_]\d{12,14}$/, '');
}

/**
 * Cuenta servicios realmente detenidos: ignora contenedores de build y
 * contenedores viejos de un redeploy cuyo reemplazo ya está corriendo.
 */
export function countEffectiveStoppedContainers(
  containers: Array<{ name: string; state: string }>,
): number {
  return getEffectiveStoppedContainers(containers).length;
}

export function getEffectiveStoppedContainers<
  T extends { name: string; state: string },
>(containers: T[]): T[] {
  const runningKeys = new Set(
    containers
      .filter((c) => c.state === 'running')
      .map((c) => getContainerServiceKey(c.name)),
  );
  return containers.filter(
    (c) =>
      c.state !== 'running' &&
      !isBuildHelperContainer(c.name) &&
      !runningKeys.has(getContainerServiceKey(c.name)),
  );
}

const PUBLIC_BIND_ADDRESSES = new Set(['0.0.0.0', '::', '']);

/** Puertos publicados en todas las interfaces del host (expuestos a Internet). */
export function extractPublicPorts(rawPorts: unknown): string[] {
  if (!Array.isArray(rawPorts)) return [];
  const ports = rawPorts
    .filter((p: DockerPort) => p?.PublicPort && PUBLIC_BIND_ADDRESSES.has(String(p?.IP ?? '')))
    .map((p: DockerPort) => `${p.PublicPort}/${String(p?.Type || 'tcp')}`);
  return Array.from(new Set(ports));
}

/** Uso del filesystem (por defecto "/": overlay de Docker = partición del host). */
export function readDiskUsage(diskPath: string): {
  diskTotalGb: number | null;
  diskUsedGb: number | null;
  diskPercent: number | null;
} {
  try {
    const stats = fs.statfsSync(diskPath);
    const totalBytes = stats.blocks * stats.bsize;
    const freeBytes = stats.bavail * stats.bsize;
    if (totalBytes <= 0) throw new Error('statfs vacío');
    const usedBytes = totalBytes - freeBytes;
    const gb = 1024 ** 3;
    return {
      diskTotalGb: round2(totalBytes / gb),
      diskUsedGb: round2(usedBytes / gb),
      diskPercent: round2((usedBytes / totalBytes) * 100),
    };
  } catch {
    return { diskTotalGb: null, diskUsedGb: null, diskPercent: null };
  }
}

export function extractHealthFromStatus(statusText: string): string | null {
  const match = statusText.match(/\((healthy|unhealthy|health:\s*starting)\)/i);
  if (!match) return null;
  const val = match[1].toLowerCase();
  if (val.includes('starting')) return 'starting';
  return val;
}
