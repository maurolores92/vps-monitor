export interface ContainerMetric {
  id: string
  shortId: string
  name: string
  displayName?: string
  domains?: string[]
  composeProject?: string | null
  image: string
  project: string
  state: string
  status: string
  health: string | null
  createdAt: number
  cpuPercent: number
  ramUsedMb: number
  ramLimitMb: number
  ramPercent: number
  netRxMb: number
  netTxMb: number
  blockReadMb: number
  blockWriteMb: number
  pids: number
}

export interface HostSummary {
  hostname: string
  osName: string
  dockerVersion: string | null
  mode: 'docker' | 'host-fallback'
  cpuCount: number
  cpuPercentTotal: number
  loadAvg1m: number
  ramTotalMb: number
  ramUsedContainersMb: number
  ramPercentContainers: number
  containersTotal: number
  containersRunning: number
  containersStopped: number
  uptimeSec: number
  diskTotalGb?: number | null
  diskUsedGb?: number | null
  diskPercent?: number | null
}

export interface MonitorSnapshot {
  timestamp: string
  host: HostSummary
  containers: ContainerMetric[]
}

export interface HistoryPoint {
  timestamp: string
  hostCpuPercent: number
  hostRamUsedMb: number
  hostRamTotalMb: number
  containersRunning: number
  perContainer: Record<
    string,
    {
      name: string
      project: string
      cpuPercent: number
      ramUsedMb: number
      ramPercent: number
    }
  >
}

export interface HealthInfo {
  ok: boolean
  mode: string
  uptimeSec: number
  otpRequired: boolean
}

export interface MonitorUser {
  username: string
  role: 'superadmin'
}

/** Id de un proyecto de MONITORED_PROJECTS, o `edge` para Traefik. */
export type RemoteSecurityTarget = string

export interface MonitoredProject {
  id: RemoteSecurityTarget
  label: string
  canBlockIps: boolean
  apiUrlEnvVar: string
  monitorKeyEnvVar: string
}

export interface RemoteSecurityStatus {
  targetId?: string
  targetLabel?: string
  configured: boolean
  apiUrlConfigured: boolean
  keyConfigured: boolean
  targetHost: string | null
  connection?: {
    status: 'unconfigured' | 'checking' | 'connected' | 'disconnected'
    lastError: string | null
    lastSuccessAt?: string | null
  }
  /** Solo para el borde (Traefik). */
  edge?: {
    containerName: string
    accessLinesSeen: number
    lastAccessLineAt: string | null
    storedEvents: number
    excludedHosts: string[]
  }
}

export interface RemoteSecurityLogItem {
  id: number
  source: string
  eventType: string
  ipAddress: string
  isPrivateIp: boolean
  countryCode: string | null
  countryName: string | null
  region: string | null
  city: string | null
  ispOrg: string | null
  userAgent: string | null
  method: string | null
  path: string | null
  /** Solo en el borde (Traefik): dominio al que apuntó el pedido. */
  host?: string | null
  statusCode: number | null
  usernameAttempted: string | null
  details: string | null
  createdAt: string
}

export interface RemoteSecurityLogsResponse {
  data: RemoteSecurityLogItem[]
  total: number
  hiddenIgnoredCount?: number
  summary: {
    uniquePublicIps24h: number
    uniqueCountries24h: number
    failedLogins24h: number
    frontendVisits24h: number
    apiRejected24h: number
    errors4xx24h: number
    errors5xx24h: number
    activeDbConnections: number
    publicDbConnections: number
  }
}

export interface RemoteIpSummaryItem {
  ipAddress: string
  isPrivateIp: boolean
  countryCode: string | null
  countryName: string | null
  region: string | null
  city: string | null
  ispOrg: string | null
  totalEvents: number
  loginSuccessCount: number
  loginFailedCount: number
  apiRejectedCount: number
  clientErrorCount: number
  serverErrorCount: number
  frontendVisitCount: number
  lastSeenAt: string
  usernamesAttempted: string | null
  lastUserAgent: string | null
}

export interface RemoteCountrySummaryItem {
  countryCode: string
  countryName: string
  isPrivateIp: boolean
  uniqueIps: number
  totalEvents: number
  loginSuccessCount: number
  loginFailedCount: number
  apiRejectedCount: number
  clientErrorCount: number
  serverErrorCount: number
  frontendVisitCount: number
  lastSeenAt: string
  sampleIps: string | null
}

export type WhatsappConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'connected'
  | 'error'

export interface WhatsappGroup {
  id: string
  subject: string
  participantsCount: number
}

export interface WhatsappAlertConfig {
  alertsEnabled: boolean
  selectedGroupId: string | null
  selectedGroupName: string | null
  updatedAt: string | null
}

export interface WhatsappStatus {
  status: WhatsappConnectionStatus
  qrDataUrl: string | null
  connectedUser: {
    id: string
    name: string | null
    phone: string | null
  } | null
  hasSavedSession: boolean
  lastError: string | null
  groups: WhatsappGroup[]
  config: WhatsappAlertConfig
}

export type AlertSeverity = 'critical' | 'warning' | 'info' | 'resolved'

export interface AlertRulesConfig {
  enabled: boolean
  cooldownMinutes: number
  securityPollIntervalSeconds: number
  containerDownEnabled: boolean
  resourceUsageEnabled: boolean
  cpuThresholdPercent: number
  ramThresholdPercent: number
  sustainedSeconds: number
  apiDownEnabled: boolean
  bruteForceEnabled: boolean
  bruteForceThreshold: number
  unusualCountryEnabled: boolean
  allowedCountries: string[]
  scan4xxEnabled: boolean
  scan4xxThreshold: number
  scan4xxIgnore400: boolean
  ignored4xxPaths: string[]
  /** IPs propias: no avisan por WhatsApp ni se pueden bloquear. */
  trustedIps: string[]
  errors5xxEnabled: boolean
  dbPublicConnEnabled: boolean
  dbHighConnectionsEnabled: boolean
  dbConnectionsThreshold: number
  dbSlowQueryEnabled: boolean
  dbSlowQuerySeconds: number
  monitorLoginAlertsEnabled: boolean
  containerRestartEnabled: boolean
  diskUsageEnabled: boolean
  diskThresholdPercent: number
  domainChecksEnabled: boolean
  certExpiryDays: number
  dbIntegrityEnabled: boolean
  remoteLoginWatchEnabled: boolean
  permissionDenyThreshold: number
  dockerChangesEnabled: boolean
  groupAlertsByIp: boolean
  dailySummaryEnabled: boolean
  dailySummaryHour: number
  updatedAt: string | null
}

export interface AlertEventItem {
  id: string
  key: string
  severity: AlertSeverity
  category: 'security' | 'infrastructure'
  source: string
  title: string
  message: string
  sentViaWhatsapp: boolean
  whatsappError: string | null
  whatsappSuppressedReason?: string | null
  createdAt: string
  ip?: string | null
  targetId?: string | null
}

export interface IpBlockItem {
  id: number
  ipAddress: string
  reason: string | null
  blockedBy: string | null
  expiresAt: string | null
  createdAt: string
}

export interface IpActivity {
  total: number
  /** Hay más registros de los que se leyeron. */
  truncated: boolean
  firstSeenAt: string | null
  lastSeenAt: string | null
  loginFailedCount: number
  loginSuccessCount: number
  usernames: string[]
  userAgents: string[]
  location: string | null
  ispOrg: string | null
  urls: Array<{ path: string; methods: string[]; statusCodes: number[]; count: number; lastSeenAt: string }>
  recent: Array<{
    createdAt: string
    eventType: string
    method: string | null
    host: string | null
    path: string | null
    statusCode: number | null
    usernameAttempted: string | null
  }>
}

export interface TlsCertStatus {
  domain: string
  validTo: string | null
  daysLeft: number | null
  issuer: string | null
  error: string | null
  checkedAt: string
}

export interface AlertsStatus {
  config: AlertRulesConfig
  activeIncidents: string[]
  history: AlertEventItem[]
}

export interface DbSessionItem {
  pid: number
  database: string
  username: string
  clientAddr: string | null
  isPublicIp: boolean
  applicationName: string | null
  state: string
  waitEventType: string | null
  durationSec: number
  queryPreview: string
}

export interface DbTargetMetrics {
  project: string
  configured: boolean
  reachable: boolean
  targetHost: string | null
  latencyMs: number | null
  error: string | null
  totalConnections: number
  activeConnections: number
  idleConnections: number
  waitingConnections: number
  maxConnections: number
  publicConnections: number
  publicClientIps: string[]
  longRunningQueries: DbSessionItem[]
  sessions: DbSessionItem[]
  totalSizeMb: number
  commits: number
  rollbacks: number
  deadlocks: number
  checkedAt: string | null
}

export interface ProjectDatabaseOverview {
  project: string
  container: {
    shortId: string
    name: string
    image: string
    state: string
    status: string
    health: string | null
    cpuPercent: number
    ramUsedMb: number
    ramLimitMb: number
    ramPercent: number
    netRxMb: number
    netTxMb: number
    pids: number
  } | null
  sqlMetrics: DbTargetMetrics | null
}

export interface DatabasesStatusResponse {
  checkedAt: string
  projects: ProjectDatabaseOverview[]
}
