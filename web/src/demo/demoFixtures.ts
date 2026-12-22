/**
 * Datos inventados del modo demo.
 * Las IPs son de los rangos reservados para documentación (RFC 5737) y los dominios, de example.com.
 */
import type {
  AlertEventItem,
  AlertRulesConfig,
  ContainerMetric,
  DbTargetMetrics,
  MonitoredProject,
  RemoteSecurityLogItem,
  TlsCertStatus,
  WhatsappStatus,
} from '../types/monitor'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString()

/** Generador con semilla: la demo muestra siempre los mismos eventos. */
export function createRandom(seed: number) {
  let state = seed
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

export const DEMO_PROJECTS: MonitoredProject[] = [
  { id: 'tienda', label: 'Tienda Online', canBlockIps: true, apiUrlEnvVar: 'TIENDA_API_URL', monitorKeyEnvVar: 'TIENDA_MONITOR_KEY' },
  { id: 'turnos', label: 'Turnos', canBlockIps: true, apiUrlEnvVar: 'TURNOS_API_URL', monitorKeyEnvVar: 'TURNOS_MONITOR_KEY' },
  { id: 'edge', label: 'Borde (Traefik)', canBlockIps: false, apiUrlEnvVar: 'TRAEFIK_CONTAINER', monitorKeyEnvVar: 'EDGE_MONITOR_ENABLED' },
]

export const HOST_RAM_MB = 16384

interface ContainerSeed {
  name: string
  project: string
  image: string
  cpu: number
  ram: number
  domain?: string
  health?: string
  /** Tráfico de red aproximado, en MB por segundo. */
  traffic: number
}

const CONTAINER_SEEDS: ContainerSeed[] = [
  { name: 'tienda-web', project: 'Tienda Online', image: 'tienda/web:2.4.0', cpu: 4.2, ram: 412, domain: 'tienda.example.com', health: 'healthy', traffic: 0.42 },
  { name: 'tienda-api', project: 'Tienda Online', image: 'tienda/api:2.4.0', cpu: 9.6, ram: 768, domain: 'api.tienda.example.com', health: 'healthy', traffic: 0.61 },
  { name: 'tienda-worker', project: 'Tienda Online', image: 'tienda/worker:2.4.0', cpu: 5.1, ram: 540, traffic: 0.08 },
  { name: 'tienda-postgres', project: 'Tienda Online', image: 'postgres:18-alpine', cpu: 3.4, ram: 1180, health: 'healthy', traffic: 0.22 },
  { name: 'tienda-redis', project: 'Tienda Online', image: 'redis:8-alpine', cpu: 0.6, ram: 96, traffic: 0.11 },
  { name: 'turnos-web', project: 'Turnos', image: 'turnos/web:1.9.2', cpu: 1.8, ram: 286, domain: 'turnos.example.com', health: 'healthy', traffic: 0.14 },
  { name: 'turnos-api', project: 'Turnos', image: 'turnos/api:1.9.2', cpu: 3.7, ram: 498, domain: 'api.turnos.example.com', health: 'healthy', traffic: 0.19 },
  { name: 'turnos-postgres', project: 'Turnos', image: 'postgres:18-alpine', cpu: 1.5, ram: 640, health: 'healthy', traffic: 0.07 },
  { name: 'n8n', project: 'Automatizaciones', image: 'n8nio/n8n:latest', cpu: 2.3, ram: 620, domain: 'flujos.example.com', health: 'healthy', traffic: 0.05 },
  { name: 'n8n-postgres', project: 'Automatizaciones', image: 'postgres:17-alpine', cpu: 0.7, ram: 210, health: 'healthy', traffic: 0.02 },
  { name: 'traefik', project: 'Servidor', image: 'traefik:v3.6', cpu: 1.9, ram: 142, health: 'healthy', traffic: 1.1 },
  { name: 'vps_monitor', project: 'VPS Monitor', image: 'vps-monitor:latest', cpu: 0.8, ram: 128, domain: 'monitor.example.com', health: 'healthy', traffic: 0.03 },
]

export interface DemoContainer extends ContainerMetric {
  baseCpu: number
  baseRam: number
  traffic: number
}

export const createContainers = (): DemoContainer[] =>
  CONTAINER_SEEDS.map((seed, index) => {
    const shortId = `demo${String(index + 1).padStart(8, '0')}`
    const days = 3 + index
    return {
      id: shortId.padEnd(64, '0'),
      shortId,
      name: seed.name,
      displayName: seed.name,
      domains: seed.domain ? [seed.domain] : [],
      composeProject: null,
      image: seed.image,
      project: seed.project,
      state: 'running',
      status: `Up ${days} days${seed.health ? ` (${seed.health})` : ''}`,
      health: seed.health ?? null,
      createdAt: Math.floor((Date.now() - days * 24 * HOUR) / 1000),
      cpuPercent: seed.cpu,
      ramUsedMb: seed.ram,
      ramLimitMb: HOST_RAM_MB,
      ramPercent: (seed.ram / HOST_RAM_MB) * 100,
      netRxMb: Math.round(seed.traffic * 9000),
      netTxMb: Math.round(seed.traffic * 14000),
      blockReadMb: Math.round(seed.ram * 2.1),
      blockWriteMb: Math.round(seed.ram * 3.4),
      pids: 8 + index * 3,
      baseCpu: seed.cpu,
      baseRam: seed.ram,
      traffic: seed.traffic,
    }
  })

interface Visitor {
  ip: string
  countryCode: string
  countryName: string
  city: string
  isp: string
  userAgent: string
  behavior: 'visit' | 'bruteforce' | 'scan' | 'customer-error'
  events: number
}

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0 Safari/537.36'
const VISITORS: Visitor[] = [
  { ip: '198.51.100.23', countryCode: 'AR', countryName: 'Argentina', city: 'Rosario', isp: 'Proveedor Uno', userAgent: BROWSER, behavior: 'visit', events: 34 },
  { ip: '198.51.100.61', countryCode: 'AR', countryName: 'Argentina', city: 'Córdoba', isp: 'Proveedor Dos', userAgent: BROWSER, behavior: 'customer-error', events: 21 },
  { ip: '198.51.100.140', countryCode: 'UY', countryName: 'Uruguay', city: 'Montevideo', isp: 'Proveedor Tres', userAgent: BROWSER, behavior: 'visit', events: 12 },
  { ip: '203.0.113.17', countryCode: 'NL', countryName: 'Países Bajos', city: 'Ámsterdam', isp: 'Hosting Ejemplo A', userAgent: 'python-requests/2.32', behavior: 'bruteforce', events: 46 },
  { ip: '203.0.113.88', countryCode: 'SG', countryName: 'Singapur', city: 'Singapur', isp: 'Hosting Ejemplo B', userAgent: 'Go-http-client/2.0', behavior: 'scan', events: 38 },
  { ip: '203.0.113.142', countryCode: 'DE', countryName: 'Alemania', city: 'Fráncfort', isp: 'Hosting Ejemplo C', userAgent: 'curl/8.11.0', behavior: 'scan', events: 24 },
  { ip: '203.0.113.201', countryCode: 'US', countryName: 'Estados Unidos', city: 'Ashburn', isp: 'Hosting Ejemplo D', userAgent: 'zgrab/0.x', behavior: 'scan', events: 17 },
  { ip: '192.0.2.44', countryCode: 'BR', countryName: 'Brasil', city: 'San Pablo', isp: 'Proveedor Cuatro', userAgent: BROWSER, behavior: 'visit', events: 15 },
]

const SCANNED_PATHS = ['/.env', '/wp-login.php', '/.git/config', '/phpmyadmin/', '/admin.php', '/server-status', '/vendor/phpunit/phpunit/src/Util/PHP/eval-stdin.php']
const TRIED_USERS = ['admin', 'root', 'administrador', 'test']
const VISITED_PATHS = ['/productos', '/carrito', '/ofertas', '/contacto']

const describeEvent = (visitor: Visitor, random: () => number) => {
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]
  switch (visitor.behavior) {
    case 'bruteforce':
      return { eventType: 'LOGIN_FAILED', method: 'POST', path: '/api/auth/login', statusCode: 401, usernameAttempted: pick(TRIED_USERS) }
    case 'scan':
      return { eventType: 'API_REJECTED', method: 'GET', path: pick(SCANNED_PATHS), statusCode: random() > 0.25 ? 404 : 403 }
    case 'customer-error':
      return random() > 0.8
        ? { eventType: 'SERVER_ERROR', method: 'POST', path: '/api/pedidos', statusCode: 500, details: JSON.stringify({ message: 'El servicio de pagos no respondió a tiempo' }) }
        : { eventType: 'CLIENT_ERROR', method: 'POST', path: '/api/cupones/validar', statusCode: 422 }
    default:
      return { eventType: 'FRONTEND_VISIT', method: 'GET', path: pick(VISITED_PATHS), statusCode: 200 }
  }
}

/** Eventos de las últimas 24 horas, del más nuevo al más viejo. */
export function createSecurityLogs(targetId: string, seed: number): RemoteSecurityLogItem[] {
  const random = createRandom(seed)
  const logs: RemoteSecurityLogItem[] = []
  for (const visitor of VISITORS) {
    // Traefik solo registra errores: las visitas normales no aparecen en el borde.
    if (targetId === 'edge' && visitor.behavior !== 'scan') continue
    const total = Math.ceil(visitor.events * (0.5 + random() * 0.5))
    for (let i = 0; i < total; i += 1) {
      logs.push({
        id: 0,
        source: targetId === 'edge' ? 'traefik' : 'api',
        ipAddress: visitor.ip,
        isPrivateIp: false,
        countryCode: visitor.countryCode,
        countryName: visitor.countryName,
        region: null,
        city: visitor.city,
        ispOrg: visitor.isp,
        userAgent: visitor.userAgent,
        host: targetId === 'edge' ? 'flujos.example.com' : null,
        usernameAttempted: null,
        details: null,
        createdAt: minutesAgo(3 + random() * 1430),
        ...describeEvent(visitor, random),
      })
    }
  }
  return logs
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((log, index) => ({ ...log, id: logs.length - index }))
}

export const createAlertsConfig = (): AlertRulesConfig => ({
  enabled: true,
  cooldownMinutes: 15,
  securityPollIntervalSeconds: 60,
  containerDownEnabled: true,
  resourceUsageEnabled: true,
  cpuThresholdPercent: 85,
  ramThresholdPercent: 85,
  sustainedSeconds: 60,
  apiDownEnabled: true,
  bruteForceEnabled: true,
  bruteForceThreshold: 5,
  unusualCountryEnabled: true,
  allowedCountries: ['AR', 'UY'],
  scan4xxEnabled: true,
  scan4xxThreshold: 15,
  scan4xxIgnore400: true,
  ignored4xxPaths: ['/robots.txt', '.png', '.ico'],
  trustedIps: ['198.51.100.23'],
  errors5xxEnabled: true,
  dbPublicConnEnabled: true,
  dbHighConnectionsEnabled: true,
  dbConnectionsThreshold: 30,
  dbSlowQueryEnabled: true,
  dbSlowQuerySeconds: 15,
  monitorLoginAlertsEnabled: true,
  containerRestartEnabled: true,
  diskUsageEnabled: true,
  diskThresholdPercent: 85,
  domainChecksEnabled: true,
  certExpiryDays: 14,
  dbIntegrityEnabled: true,
  remoteLoginWatchEnabled: true,
  permissionDenyThreshold: 10,
  dockerChangesEnabled: true,
  groupAlertsByIp: true,
  dailySummaryEnabled: true,
  dailySummaryHour: 8,
  updatedAt: minutesAgo(3000),
})

type AlertSeed = Pick<AlertEventItem, 'key' | 'severity' | 'category' | 'source' | 'title' | 'message'> &
  Partial<AlertEventItem> & { minutes: number }

const ALERT_SEEDS: AlertSeed[] = [
  { minutes: 6, key: 'bruteforce:tienda:203.0.113.17', severity: 'critical', category: 'security', source: 'Tienda Online', title: 'Fuerza bruta en el login', message: '*Fuerza bruta detectada*\n46 intentos fallidos desde la misma IP.\nUsuarios probados: admin, root, administrador, test', ip: '203.0.113.17', targetId: 'tienda' },
  { minutes: 41, key: 'scan4xx:tienda:203.0.113.88', severity: 'warning', category: 'security', source: 'Tienda Online', title: 'Escaneo de rutas sensibles', message: 'La IP buscó /.env, /.git/config y /wp-login.php.', ip: '203.0.113.88', targetId: 'tienda' },
  { minutes: 95, key: '5xx:tienda:/api/pedidos', severity: 'critical', category: 'security', source: 'Tienda Online', title: 'Error 500 en Tienda Online', message: 'POST /api/pedidos respondió 500.\nEl servicio de pagos no respondió a tiempo.', ip: '198.51.100.61', targetId: 'tienda' },
  { minutes: 188, key: 'container-down:turnos-api:resolved', severity: 'resolved', category: 'infrastructure', source: 'Turnos', title: 'Contenedor recuperado: turnos-api', message: 'El contenedor volvió a funcionar después de 2 minutos.' },
  { minutes: 190, key: 'container-down:turnos-api', severity: 'critical', category: 'infrastructure', source: 'Turnos', title: 'Contenedor caído: turnos-api', message: 'El contenedor dejó de funcionar y no fue reemplazado.' },
  { minutes: 320, key: 'db-slow:Tienda Online', severity: 'warning', category: 'infrastructure', source: 'PostgreSQL', title: 'Consulta SQL prolongada', message: 'Una consulta de reportes lleva más de 15 segundos.' },
  { minutes: 510, key: 'cert:turnos.example.com', severity: 'warning', category: 'infrastructure', source: 'TLS', title: 'Certificado próximo a vencer', message: 'El certificado de turnos.example.com vence en 12 días.' },
  { minutes: 742, key: 'monitor-login-new-ip:198.51.100.23', severity: 'info', category: 'security', source: 'VPS Monitor', title: 'Ingreso desde una IP nueva', message: 'Se inició sesión en el monitor desde una IP que no se había visto.', ip: '198.51.100.23', sentViaWhatsapp: false, whatsappSuppressedReason: 'Es una IP de confianza' },
]

export const createAlertHistory = (): AlertEventItem[] =>
  ALERT_SEEDS.map(({ minutes, ...alert }, index) => ({
    id: `demo-alert-${index}`,
    sentViaWhatsapp: true,
    whatsappError: null,
    createdAt: minutesAgo(minutes),
    ...alert,
  }))

export const createDatabaseMetrics = (): DbTargetMetrics[] =>
  [
    { project: 'Tienda Online', host: 'tienda-postgres:5432/tienda', active: 6, idle: 14, size: 2840, latency: 3 },
    { project: 'Turnos', host: 'turnos-postgres:5432/turnos', active: 2, idle: 7, size: 640, latency: 2 },
    { project: 'Automatizaciones', host: 'n8n-postgres:5432/n8n', active: 1, idle: 4, size: 312, latency: 2 },
  ].map(({ project, host, active, idle, size, latency }) => ({
    project,
    configured: true,
    reachable: true,
    targetHost: host,
    latencyMs: latency,
    error: null,
    totalConnections: active + idle,
    activeConnections: active,
    idleConnections: idle,
    waitingConnections: 0,
    maxConnections: 100,
    publicConnections: 0,
    publicClientIps: [],
    longRunningQueries: [],
    sessions: Array.from({ length: active }, (_, i) => ({
      pid: 1200 + i * 17,
      database: host.split('/')[1],
      username: 'app',
      clientAddr: `10.0.1.${10 + i}`,
      isPublicIp: false,
      applicationName: 'api',
      state: 'active',
      waitEventType: null,
      durationSec: i,
      queryPreview: i % 2 ? 'UPDATE sesiones SET visto_en = now() WHERE id = $1' : 'SELECT id, nombre, precio FROM productos WHERE activo = true LIMIT 50',
    })),
    totalSizeMb: size,
    commits: size * 940,
    rollbacks: 18,
    deadlocks: 0,
    checkedAt: new Date().toISOString(),
  }))

export const createWhatsappStatus = (): WhatsappStatus => ({
  status: 'connected',
  qrDataUrl: null,
  connectedUser: { id: 'demo', name: 'Cuenta de demostración', phone: null },
  hasSavedSession: true,
  lastError: null,
  groups: [
    { id: 'demo-alertas', subject: 'Alertas del servidor', participantsCount: 3 },
    { id: 'demo-guardia', subject: 'Guardia técnica', participantsCount: 5 },
  ],
  config: { alertsEnabled: true, selectedGroupId: 'demo-alertas', selectedGroupName: 'Alertas del servidor', updatedAt: minutesAgo(3000) },
})

export const createCertificates = (): TlsCertStatus[] =>
  [
    ['tienda.example.com', 71],
    ['api.tienda.example.com', 71],
    ['turnos.example.com', 12],
    ['flujos.example.com', 48],
  ].map(([domain, days]) => ({
    domain: String(domain),
    validTo: new Date(Date.now() + Number(days) * 24 * HOUR).toISOString(),
    daysLeft: Number(days),
    issuer: "Let's Encrypt",
    error: null,
    checkedAt: minutesAgo(25),
  }))
