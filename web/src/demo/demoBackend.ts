/** Reemplaza al servidor en el modo demo: mismas rutas, datos en memoria y nada sale del navegador. */
import type {
  AlertRulesConfig,
  AlertsStatus,
  DatabasesStatusResponse,
  HistoryPoint,
  IpActivity,
  IpBlockItem,
  MonitorSnapshot,
  RemoteCountrySummaryItem,
  RemoteIpSummaryItem,
  RemoteSecurityLogItem,
  RemoteSecurityLogsResponse,
} from '../types/monitor'
import {
  DEMO_PROJECTS,
  HOST_RAM_MB,
  createAlertHistory,
  createAlertsConfig,
  createCertificates,
  createContainers,
  createDatabaseMetrics,
  createSecurityLogs,
  createWhatsappStatus,
  minutesAgo,
} from './demoFixtures'

const TICK_MS = 3000
const DEMO_USER = { username: 'demo', role: 'superadmin' as const }
const DEMO_TOKEN = 'demo'

const containers = createContainers()
const databases = createDatabaseMetrics()
const logsByTarget = new Map(DEMO_PROJECTS.map((p, i) => [p.id, createSecurityLogs(p.id, 101 + i * 37)]))
const blocksByTarget = new Map<string, IpBlockItem[]>([
  ['tienda', [{ id: 1, ipAddress: '203.0.113.201', reason: 'Escaneo de rutas', blockedBy: 'monitor:demo', expiresAt: null, createdAt: minutesAgo(1300) }]],
])
let whatsapp = createWhatsappStatus()
let alerts: AlertsStatus = {
  config: createAlertsConfig(),
  activeIncidents: ['bruteforce:tienda:203.0.113.17'],
  history: createAlertHistory(),
}

const jitter = (base: number, amount: number) => Math.max(0, base * (1 + (Math.random() - 0.5) * amount))

function advanceContainers() {
  for (const c of containers) {
    c.cpuPercent = jitter(c.baseCpu, 0.7)
    c.ramUsedMb = jitter(c.baseRam, 0.05)
    c.ramPercent = (c.ramUsedMb / HOST_RAM_MB) * 100
    const mb = c.traffic * (TICK_MS / 1000)
    c.netRxMb += jitter(mb * 0.4, 1)
    c.netTxMb += jitter(mb, 1)
    c.blockReadMb += jitter(mb * 0.1, 1.5)
    c.blockWriteMb += jitter(mb * 0.2, 1.5)
  }
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function buildSnapshot(): MonitorSnapshot {
  const cpu = sum(containers.map((c) => c.cpuPercent))
  const ram = sum(containers.map((c) => c.ramUsedMb))
  return {
    timestamp: new Date().toISOString(),
    host: {
      hostname: 'servidor-demo',
      osName: 'Ubuntu 24.04 LTS',
      dockerVersion: '29.1.0',
      mode: 'docker',
      cpuCount: 4,
      cpuPercentTotal: Math.min(100, cpu),
      loadAvg1m: Math.round((cpu / 25) * 100) / 100,
      ramTotalMb: HOST_RAM_MB,
      ramUsedContainersMb: ram,
      ramPercentContainers: (ram / HOST_RAM_MB) * 100,
      containersTotal: containers.length,
      containersRunning: containers.length,
      containersStopped: 0,
      uptimeSec: 41 * 24 * 3600,
      diskTotalGb: 200,
      diskUsedGb: 96.4,
      diskPercent: 48.2,
    },
    containers: containers.map(({ baseCpu: _cpu, baseRam: _ram, traffic: _traffic, ...container }) => container),
  }
}

function buildHistory(minutes: number): HistoryPoint[] {
  const points = 120
  const stepMs = (minutes * 60_000) / points
  return Array.from({ length: points }, (_, i) => {
    // Una onda lenta para que los gráficos no parezcan ruido puro
    const wave = 1 + Math.sin(i / 11) * 0.22
    const perContainer: HistoryPoint['perContainer'] = {}
    for (const c of containers) {
      const ramUsedMb = jitter(c.baseRam, 0.05)
      perContainer[c.shortId] = {
        name: c.name,
        project: c.project,
        cpuPercent: jitter(c.baseCpu * wave, 0.35),
        ramUsedMb,
        ramPercent: (ramUsedMb / HOST_RAM_MB) * 100,
      }
    }
    const values = Object.values(perContainer)
    return {
      timestamp: new Date(Date.now() - (points - i) * stepMs).toISOString(),
      hostCpuPercent: sum(values.map((v) => v.cpuPercent)),
      hostRamUsedMb: sum(values.map((v) => v.ramUsedMb)),
      hostRamTotalMb: HOST_RAM_MB,
      containersRunning: containers.length,
      perContainer,
    }
  })
}

function buildDatabases(): DatabasesStatusResponse {
  const checkedAt = new Date().toISOString()
  return {
    checkedAt,
    projects: databases.map((sqlMetrics) => ({
      project: sqlMetrics.project,
      container: containers.find((c) => c.project === sqlMetrics.project && c.name.endsWith('postgres')) ?? null,
      sqlMetrics: { ...sqlMetrics, checkedAt },
    })),
  }
}

const countWhere = (logs: RemoteSecurityLogItem[], test: (log: RemoteSecurityLogItem) => boolean) => logs.filter(test).length
const isStatus = (family: number) => (log: RemoteSecurityLogItem) => Math.floor((log.statusCode || 0) / 100) === family
const hasEvent = (type: string) => (log: RemoteSecurityLogItem) => log.eventType === type

function groupBy(logs: RemoteSecurityLogItem[], key: (log: RemoteSecurityLogItem) => string) {
  const groups = new Map<string, RemoteSecurityLogItem[]>()
  for (const log of logs) groups.set(key(log), [...(groups.get(key(log)) || []), log])
  return Array.from(groups.values()).sort((a, b) => b.length - a.length)
}

const countEvents = (logs: RemoteSecurityLogItem[]) => ({
  totalEvents: logs.length,
  loginSuccessCount: 0,
  loginFailedCount: countWhere(logs, hasEvent('LOGIN_FAILED')),
  apiRejectedCount: countWhere(logs, hasEvent('API_REJECTED')),
  clientErrorCount: countWhere(logs, isStatus(4)),
  serverErrorCount: countWhere(logs, isStatus(5)),
  frontendVisitCount: countWhere(logs, hasEvent('FRONTEND_VISIT')),
  lastSeenAt: logs[0].createdAt,
})

const unique = (values: Array<string | null>) => Array.from(new Set(values.filter((v): v is string => Boolean(v))))

const summarizeIps = (logs: RemoteSecurityLogItem[]): RemoteIpSummaryItem[] =>
  groupBy(logs, (l) => l.ipAddress).map((group) => {
    const { ipAddress, isPrivateIp, countryCode, countryName, region, city, ispOrg, userAgent } = group[0]
    return {
      ipAddress, isPrivateIp, countryCode, countryName, region, city, ispOrg,
      ...countEvents(group),
      usernamesAttempted: unique(group.map((l) => l.usernameAttempted)).join(', ') || null,
      lastUserAgent: userAgent,
    }
  })

const summarizeCountries = (logs: RemoteSecurityLogItem[]): RemoteCountrySummaryItem[] =>
  groupBy(logs, (l) => l.countryCode || '').map((group) => {
    const ips = unique(group.map((l) => l.ipAddress))
    return {
      countryCode: group[0].countryCode || '',
      countryName: group[0].countryName || '',
      isPrivateIp: false,
      uniqueIps: ips.length,
      ...countEvents(group),
      sampleIps: ips.join(', '),
    }
  })

function queryLogs(logs: RemoteSecurityLogItem[], params: URLSearchParams): RemoteSecurityLogsResponse {
  const group = params.get('statusGroup')
  const country = params.get('countryCode')
  const search = (params.get('search') || '').toLowerCase()
  const page = Number(params.get('page') || 0)
  const pageSize = Number(params.get('pageSize') || 25)
  const matches = logs.filter((log) => {
    const status = log.statusCode || 0
    if (group === '5XX' && status < 500) return false
    if (group === '4XX' && (status < 400 || status >= 500)) return false
    if (group === 'ERRORS' && status < 400) return false
    if (country && log.countryCode !== country) return false
    return !search || `${log.ipAddress} ${log.path} ${log.usernameAttempted || ''} ${log.countryName}`.toLowerCase().includes(search)
  })
  return {
    data: matches.slice(page * pageSize, (page + 1) * pageSize),
    total: matches.length,
    hiddenIgnoredCount: 0,
    summary: {
      uniquePublicIps24h: unique(logs.map((l) => l.ipAddress)).length,
      uniqueCountries24h: unique(logs.map((l) => l.countryCode)).length,
      failedLogins24h: countWhere(logs, hasEvent('LOGIN_FAILED')),
      frontendVisits24h: countWhere(logs, hasEvent('FRONTEND_VISIT')),
      apiRejected24h: countWhere(logs, hasEvent('API_REJECTED')),
      errors4xx24h: countWhere(logs, isStatus(4)),
      errors5xx24h: countWhere(logs, isStatus(5)),
      activeDbConnections: 6,
      publicDbConnections: 0,
    },
  }
}

function describeIp(logs: RemoteSecurityLogItem[], ip: string): IpActivity {
  const events = logs.filter((l) => l.ipAddress === ip)
  return {
    total: events.length,
    truncated: false,
    firstSeenAt: events.at(-1)?.createdAt ?? null,
    lastSeenAt: events[0]?.createdAt ?? null,
    loginFailedCount: countWhere(events, hasEvent('LOGIN_FAILED')),
    loginSuccessCount: 0,
    usernames: unique(events.map((e) => e.usernameAttempted)),
    userAgents: unique(events.map((e) => e.userAgent)),
    location: events[0] ? `${events[0].city}, ${events[0].countryName}` : null,
    ispOrg: events[0]?.ispOrg ?? null,
    urls: groupBy(events, (e) => e.path || '').map((group) => ({
      path: `${group[0].host || ''}${group[0].path}`,
      methods: unique(group.map((e) => e.method)),
      statusCodes: Array.from(new Set(group.map((e) => e.statusCode || 0))),
      count: group.length,
      lastSeenAt: group[0].createdAt,
    })),
    recent: events.slice(0, 50).map((e) => ({
      createdAt: e.createdAt,
      eventType: e.eventType,
      method: e.method,
      host: e.host ?? null,
      path: e.path,
      statusCode: e.statusCode,
      usernameAttempted: e.usernameAttempted,
    })),
  }
}

/** Cuerpo de los pedidos que atiende la demo: cada ruta usa solo sus campos. */
interface DemoBody extends Partial<AlertRulesConfig> {
  ipAddress?: string
  reason?: string
  durationHours?: number
  key?: string
  logout?: boolean
  groupId?: string
}

function handleSecurity(target: string, action: string, param: string | undefined, method: string, params: URLSearchParams, body: DemoBody) {
  const project = DEMO_PROJECTS.find((p) => p.id === target)
  const logs = logsByTarget.get(target)
  if (!project || !logs) throw new Error('Proyecto remoto no soportado')

  switch (action) {
    case 'status':
      return {
        targetId: target,
        targetLabel: project.label,
        configured: true,
        apiUrlConfigured: true,
        keyConfigured: true,
        targetHost: target === 'edge' ? 'traefik' : `https://api.${target}.example.com`,
        connection: { status: 'connected', lastError: null, lastSuccessAt: new Date().toISOString() },
      }
    case 'logs':
      return queryLogs(logs, params)
    case 'ips':
      return { data: summarizeIps(logs) }
    case 'countries':
      return { data: summarizeCountries(logs) }
    case 'ip-activity':
      return describeIp(logs, param || '')
    case 'ip-blocks': {
      const blocks = blocksByTarget.get(target) || []
      if (method === 'POST') {
        const ipAddress = String(body.ipAddress)
        if (alerts.config.trustedIps.includes(ipAddress)) throw new Error('Es una IP de confianza. Quitala de la lista antes de bloquearla.')
        const block: IpBlockItem = {
          id: Date.now(),
          ipAddress,
          reason: body.reason || null,
          blockedBy: 'monitor:demo',
          expiresAt: body.durationHours ? new Date(Date.now() + body.durationHours * 3_600_000).toISOString() : null,
          createdAt: new Date().toISOString(),
        }
        blocksByTarget.set(target, [block, ...blocks.filter((b) => b.ipAddress !== ipAddress)])
        return block
      }
      if (method === 'DELETE') {
        blocksByTarget.set(target, blocks.filter((b) => b.ipAddress !== param))
        return { ipAddress: param, unblocked: true }
      }
      return { data: blocks }
    }
    default:
      throw new Error('Esta acción no está disponible en la demo')
  }
}

function handle(method: string, url: URL, body: DemoBody): unknown {
  const route = `${method} ${url.pathname}`
  const security = url.pathname.match(/^\/api\/remote\/([^/]+)\/security\/([^/]+)(?:\/(.+))?$/)
  if (security) {
    const [, target, action, param] = security
    return handleSecurity(target, action, param && decodeURIComponent(param), method, url.searchParams, body)
  }

  switch (route) {
    case 'GET /api/health':
      return { ok: true, mode: 'demo', uptimeSec: Math.floor(performance.now() / 1000), otpRequired: false }
    case 'POST /api/auth/login':
      return { accessToken: DEMO_TOKEN, user: DEMO_USER }
    case 'GET /api/auth/me':
      return DEMO_USER
    case 'POST /api/auth/revoke-sessions':
      return { accessToken: DEMO_TOKEN }
    case 'GET /api/projects':
      return { projects: DEMO_PROJECTS }
    case 'GET /api/metrics/snapshot':
      return buildSnapshot()
    case 'GET /api/metrics/history': {
      const minutes = Number(url.searchParams.get('minutes') || 15)
      return { minutes, points: buildHistory(minutes) }
    }
    case 'GET /api/databases/status':
      return buildDatabases()
    case 'GET /api/alerts/status':
      return alerts
    case 'PUT /api/alerts/config':
      alerts = { ...alerts, config: { ...alerts.config, ...body, updatedAt: new Date().toISOString() } }
      return { config: alerts.config }
    case 'POST /api/alerts/incidents/ack':
      alerts = { ...alerts, activeIncidents: body.key ? alerts.activeIncidents.filter((k) => k !== body.key) : [] }
      return alerts
    case 'GET /api/alerts/tls':
    case 'POST /api/alerts/tls/check':
      return { certificates: createCertificates() }
    case 'POST /api/alerts/daily-summary/send':
      return { ok: true, message: 'Resumen simulado: la demo no envía mensajes.' }
    case 'GET /api/my-ip':
      return { ip: '198.51.100.23' }
    case 'GET /api/whatsapp/status':
      return whatsapp
    case 'POST /api/whatsapp/connect':
      whatsapp = createWhatsappStatus()
      return whatsapp
    case 'POST /api/whatsapp/disconnect':
      whatsapp = { ...whatsapp, status: 'disconnected', connectedUser: null, hasSavedSession: !body.logout }
      return whatsapp
    case 'GET /api/whatsapp/groups':
      return { groups: whatsapp.groups }
    case 'PUT /api/whatsapp/config':
      whatsapp = { ...whatsapp, config: { ...whatsapp.config, ...body, updatedAt: new Date().toISOString() } }
      return { config: whatsapp.config }
    case 'POST /api/whatsapp/test':
      return { ok: true, groupId: body.groupId || 'demo-alertas', sentAt: new Date().toISOString() }
    default:
      throw new Error('Esta acción no está disponible en la demo')
  }
}

export async function demoRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : {}
  const result = handle(options.method || 'GET', new URL(path, 'http://demo.local'), body)
  // Copia: quien consume la respuesta no comparte referencias con el estado de la demo
  return structuredClone(result) as T
}

/** Eventos que emite la demo, con los mismos nombres que el servidor. */
interface DemoEvents {
  connect: undefined
  'metrics:update': MonitorSnapshot
}

type Listener = (payload: never) => void

/** Imita la parte de Socket.IO que usa el panel. */
export function createDemoSocket() {
  const listeners = new Map<string, Listener>()
  const emit = <E extends keyof DemoEvents>(event: E, payload: DemoEvents[E]) => listeners.get(event)?.(payload as never)
  let timer: ReturnType<typeof setInterval> | undefined

  const socket = {
    on(event: string, listener: Listener) {
      listeners.set(event, listener)
      return socket
    },
    connect() {
      clearInterval(timer)
      emit('connect', undefined)
      timer = setInterval(() => {
        advanceContainers()
        emit('metrics:update', buildSnapshot())
      }, TICK_MS)
      return socket
    },
    disconnect() {
      clearInterval(timer)
      return socket
    },
  }
  setTimeout(() => {
    if (timer === undefined) socket.connect()
  }, 0)
  return socket
}
