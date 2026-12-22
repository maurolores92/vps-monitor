import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { io } from 'socket.io-client'
import { createDemoSocket } from '../demo/demoBackend'
import { IS_DEMO, getMonitorToken, monitorApi } from '../services/monitorApi'
import type {
  AlertsStatus,
  DatabasesStatusResponse,
  HistoryPoint,
  MonitoredProject,
  MonitorSnapshot,
  WhatsappStatus,
} from '../types/monitor'
import { summarizeProjects, type ProjectConsumptionSummary } from '../utils/projectMetrics'
import { playCriticalAlertTone } from '../utils/soundEngine'

export interface ContainerIoRate {
  netRxKbSec: number
  netTxKbSec: number
  blockReadKbSec: number
  blockWriteKbSec: number
}

export interface IoThroughputPoint {
  time: string
  timestamp: number
  netRxKbSec: number
  netTxKbSec: number
  blockReadKbSec: number
  blockWriteKbSec: number
}

export interface TelemetryFeedItem {
  id: string
  timestamp: string
  level: 'info' | 'success' | 'warning' | 'critical'
  source: string
  message: string
}

export interface SessionAnomaly {
  id: string
  severity: 'warning' | 'critical'
  source: string
  title: string
  detail: string
  detectedAt: string
}

interface TelemetryContextValue {
  snapshot: MonitorSnapshot | null
  history: HistoryPoint[]
  projectSummaries: ProjectConsumptionSummary[]
  /** Proyectos con datos de seguridad. `null` mientras se cargan. */
  securityProjects: MonitoredProject[] | null
  whatsappStatus: WhatsappStatus | null
  setWhatsappStatus: (next: WhatsappStatus) => void
  alertsStatus: AlertsStatus | null
  setAlertsStatus: (next: AlertsStatus) => void
  databasesStatus: DatabasesStatusResponse | null
  setDatabasesStatus: (next: DatabasesStatusResponse) => void
  connected: boolean
  paused: boolean
  togglePaused: () => void
  error: string | null
  windowMinutes: number
  setWindowMinutes: (m: number) => void
  refreshAll: () => Promise<void>
  tickCount: number
  lastTickAt: number | null
  ioHistory: IoThroughputPoint[]
  containerIoRates: Record<string, ContainerIoRate>
  totalNetKbSec: { rx: number; tx: number }
  totalDiskKbSec: { read: number; write: number }
  healthScore: number
  healthLabel: 'NOMINAL' | 'ELEVADO' | 'DEGRADADO' | 'CRÍTICO'
  hasCriticalState: boolean
  eventFeed: TelemetryFeedItem[]
  anomalies: SessionAnomaly[]
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null)

function toHistoryPoint(snapshot: MonitorSnapshot): HistoryPoint {
  const perContainer: HistoryPoint['perContainer'] = {}
  for (const c of snapshot.containers) {
    if (c.state === 'running') {
      perContainer[c.shortId] = {
        name: c.name,
        project: c.project,
        cpuPercent: c.cpuPercent,
        ramUsedMb: c.ramUsedMb,
        ramPercent: c.ramPercent,
      }
    }
  }
  return {
    timestamp: snapshot.timestamp,
    hostCpuPercent: snapshot.host.cpuPercentTotal,
    hostRamUsedMb: snapshot.host.ramUsedContainersMb,
    hostRamTotalMb: snapshot.host.ramTotalMb,
    containersRunning: snapshot.host.containersRunning,
    perContainer,
  }
}

// Mantener en sync con server/src/docker/docker-stats.util.ts
function isBuildHelperContainer(name: string) {
  return name.replace(/^\//, '').toLowerCase().startsWith('buildx_buildkit')
}

function getContainerServiceKey(name: string) {
  return name
    .replace(/^\//, '')
    .replace(/[-_]\d{8}T\d{6}$/i, '')
    .replace(/[-_]\d{12,14}$/, '')
}

function makeFeedId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

interface ProviderProps {
  children: ReactNode
  defaultWindowMinutes: number
  soundAlertsEnabled: boolean
  onUnauthorized: () => void
}

export function TelemetryProvider({
  children,
  defaultWindowMinutes,
  soundAlertsEnabled,
  onUnauthorized,
}: ProviderProps) {
  const [snapshot, setSnapshot] = useState<MonitorSnapshot | null>(null)
  const [history, setHistory] = useState<HistoryPoint[]>([])
  const [whatsappStatus, setWhatsappStatus] = useState<WhatsappStatus | null>(null)
  const [alertsStatus, setAlertsStatus] = useState<AlertsStatus | null>(null)
  const [databasesStatus, setDatabasesStatus] = useState<DatabasesStatusResponse | null>(null)
  const [securityProjects, setSecurityProjects] = useState<MonitoredProject[] | null>(null)
  const [connected, setConnected] = useState(false)
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [windowMinutes, setWindowMinutes] = useState(defaultWindowMinutes)
  const [tickCount, setTickCount] = useState(0)
  const [lastTickAt, setLastTickAt] = useState<number | null>(null)
  const [ioHistory, setIoHistory] = useState<IoThroughputPoint[]>([])
  const [containerIoRates, setContainerIoRates] = useState<Record<string, ContainerIoRate>>({})
  const [eventFeed, setEventFeed] = useState<TelemetryFeedItem[]>([])

  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const soundEnabledRef = useRef(soundAlertsEnabled)
  soundEnabledRef.current = soundAlertsEnabled

  const prevSnapshotRef = useRef<MonitorSnapshot | null>(null)
  const prevIncidentCountRef = useRef<number>(0)

  const pushEvent = useCallback(
    (level: TelemetryFeedItem['level'], source: string, message: string) => {
      setEventFeed((prev) => {
        const next: TelemetryFeedItem = {
          id: makeFeedId(),
          timestamp: new Date().toISOString(),
          level,
          source,
          message,
        }
        return [next, ...prev].slice(0, 80)
      })
    },
    [],
  )

  const processSnapshotTelemetry = useCallback(
    (incoming: MonitorSnapshot) => {
      const prev = prevSnapshotRef.current
      const nowMs = new Date(incoming.timestamp).getTime() || Date.now()
      setLastTickAt(nowMs)
      setTickCount((c) => c + 1)

      if (prev) {
        const prevMs = new Date(prev.timestamp).getTime() || nowMs - 3000
        const dtSec = Math.max(0.5, (nowMs - prevMs) / 1000)

        const prevById = new Map(prev.containers.map((c) => [c.shortId, c]))
        const rates: Record<string, ContainerIoRate> = {}
        let totalRx = 0
        let totalTx = 0
        let totalRead = 0
        let totalWrite = 0

        for (const c of incoming.containers) {
          const old = prevById.get(c.shortId)
          if (old) {
            const rxKb = Math.max(0, (c.netRxMb - old.netRxMb) * 1024) / dtSec
            const txKb = Math.max(0, (c.netTxMb - old.netTxMb) * 1024) / dtSec
            const rdKb = Math.max(0, (c.blockReadMb - old.blockReadMb) * 1024) / dtSec
            const wrKb = Math.max(0, (c.blockWriteMb - old.blockWriteMb) * 1024) / dtSec
            rates[c.shortId] = {
              netRxKbSec: Math.round(rxKb * 10) / 10,
              netTxKbSec: Math.round(txKb * 10) / 10,
              blockReadKbSec: Math.round(rdKb * 10) / 10,
              blockWriteKbSec: Math.round(wrKb * 10) / 10,
            }
            totalRx += rxKb
            totalTx += txKb
            totalRead += rdKb
            totalWrite += wrKb

            if (old.state === 'running' && c.state !== 'running') {
              pushEvent('critical', 'DOCKER', `Contenedor detenido: ${c.displayName || c.name} (${c.project})`)
              if (soundEnabledRef.current) playCriticalAlertTone()
            } else if (old.state !== 'running' && c.state === 'running') {
              pushEvent('success', 'DOCKER', `Contenedor recuperado: ${c.displayName || c.name}`)
            }
          }
        }

        setContainerIoRates(rates)
        setIoHistory((hist) => {
          const point: IoThroughputPoint = {
            time: new Date(nowMs).toLocaleTimeString('es-AR', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }),
            timestamp: nowMs,
            netRxKbSec: Math.round(totalRx * 10) / 10,
            netTxKbSec: Math.round(totalTx * 10) / 10,
            blockReadKbSec: Math.round(totalRead * 10) / 10,
            blockWriteKbSec: Math.round(totalWrite * 10) / 10,
          }
          return [...hist.slice(-59), point]
        })

        if (incoming.host.cpuPercentTotal >= 85 && prev.host.cpuPercentTotal < 85) {
          pushEvent('warning', 'VPS CPU', `Pico de CPU detectado: ${incoming.host.cpuPercentTotal.toFixed(1)}%`)
        }
      }

      prevSnapshotRef.current = incoming
    },
    [pushEvent],
  )

  const refreshAll = useCallback(async () => {
    try {
      const [snap, hist, alerts, dbs, wa] = await Promise.all([
        monitorApi.getSnapshot(),
        monitorApi.getHistory(windowMinutes),
        monitorApi.getAlertsStatus().catch(() => null),
        monitorApi.getDatabasesStatus(false).catch(() => null),
        monitorApi.getWhatsappStatus().catch(() => null),
      ])
      setSnapshot(snap)
      processSnapshotTelemetry(snap)
      setHistory(hist.points || [])
      if (alerts) setAlertsStatus(alerts)
      if (dbs) setDatabasesStatus(dbs)
      if (wa) setWhatsappStatus(wa)
      setError(null)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al obtener métricas'
      setError(msg)
      if (msg.includes('401') || msg.includes('Token')) {
        onUnauthorized()
      }
    }
  }, [onUnauthorized, processSnapshotTelemetry, windowMinutes])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  useEffect(() => {
    monitorApi
      .getProjects()
      .then(({ projects }) => setSecurityProjects(projects))
      .catch(() => setSecurityProjects([]))
  }, [])

  useEffect(() => {
    const token = getMonitorToken()
    if (!token) return

    const socket = IS_DEMO
      ? createDemoSocket()
      : io('/', {
          // Función: toma el token vigente en cada (re)conexión (p. ej. tras "cerrar todas las sesiones")
          auth: (cb) => cb({ token: getMonitorToken() }),
          transports: ['websocket', 'polling'],
        })

    socket.on('connect', () => {
      setConnected(true)
      pushEvent('success', 'TELEMETRY', 'Enlace WebSocket en vivo establecido con el nodo NOC.')
    })

    socket.on('disconnect', (reason) => {
      setConnected(false)
      // El servidor cortó la conexión (ej. revocación de sesiones): reconectar con el token nuevo
      if (reason === 'io server disconnect') socket.connect()
      pushEvent('warning', 'TELEMETRY', 'Enlace WebSocket interrumpido. Intentando reconexión...')
    })

    socket.on('connect_error', (err) => {
      setConnected(false)
      if (String(err?.message || '').includes('Unauthorized')) {
        onUnauthorized()
      }
    })

    socket.on('metrics:update', (incoming: MonitorSnapshot) => {
      if (pausedRef.current) return
      setSnapshot(incoming)
      processSnapshotTelemetry(incoming)
      setHistory((prev) => {
        const incomingTs = new Date(incoming.timestamp).getTime()
        const cutoff = Date.now() - windowMinutes * 60 * 1000
        const filtered = prev.filter((p) => new Date(p.timestamp).getTime() >= cutoff)
        const minStepMs =
          windowMinutes > 60 ? Math.max(30_000, Math.floor((windowMinutes * 60_000) / 240)) : 0
        const last = filtered[filtered.length - 1]
        if (minStepMs > 0 && last && incomingTs - new Date(last.timestamp).getTime() < minStepMs) {
          const updated = [...filtered]
          updated[updated.length - 1] = toHistoryPoint(incoming)
          return updated
        }
        return [...filtered, toHistoryPoint(incoming)]
      })
    })

    socket.on('whatsapp:status', (incoming: WhatsappStatus) => {
      setWhatsappStatus(incoming)
    })

    socket.on('alerts:update', (incoming: AlertsStatus) => {
      setAlertsStatus(incoming)
      const activeCount = incoming.activeIncidents?.length || 0
      if (activeCount > prevIncidentCountRef.current) {
        const newest = incoming.history[0]
        pushEvent(
          newest?.severity === 'critical' ? 'critical' : 'warning',
          'ALERTS',
          newest ? `${newest.title} (${newest.source})` : `${activeCount} incidente(s) activo(s) detectado(s)`,
        )
        if (soundEnabledRef.current) {
          playCriticalAlertTone()
        }
      }
      prevIncidentCountRef.current = activeCount
    })

    socket.on('databases:update', (incoming: DatabasesStatusResponse) => {
      setDatabasesStatus(incoming)
      const exposed = incoming.projects.filter((p) => (p.sqlMetrics?.publicConnections || 0) > 0)
      if (exposed.length > 0) {
        pushEvent(
          'critical',
          'POSTGRES',
          `Conexión pública activa en ${exposed.map((p) => p.project).join(', ')}`,
        )
      }
    })

    return () => {
      socket.disconnect()
    }
  }, [onUnauthorized, processSnapshotTelemetry, pushEvent, windowMinutes])

  const projectSummaries = useMemo(() => {
    if (!snapshot) return []
    return summarizeProjects(snapshot.containers, snapshot.host)
  }, [snapshot])

  const totalNetKbSec = useMemo(() => {
    const latest = ioHistory[ioHistory.length - 1]
    return { rx: latest?.netRxKbSec || 0, tx: latest?.netTxKbSec || 0 }
  }, [ioHistory])

  const totalDiskKbSec = useMemo(() => {
    const latest = ioHistory[ioHistory.length - 1]
    return { read: latest?.blockReadKbSec || 0, write: latest?.blockWriteKbSec || 0 }
  }, [ioHistory])

  const { healthScore, healthLabel, hasCriticalState, anomalies } = useMemo(() => {
    let score = 100
    let critical = false
    const detected: SessionAnomaly[] = []
    const nowIso = snapshot?.timestamp || new Date().toISOString()

    if (snapshot) {
      const cpu = snapshot.host.cpuPercentTotal
      const ram = snapshot.host.ramPercentContainers
      if (cpu >= 90) {
        score -= 22
        critical = true
        detected.push({
          id: 'host-cpu-crit',
          severity: 'critical',
          source: 'VPS CPU',
          title: `Saturación crítica de CPU (${cpu.toFixed(1)}%)`,
          detail: `Carga de 1m: ${snapshot.host.loadAvg1m} en ${snapshot.host.cpuCount} vCPU`,
          detectedAt: nowIso,
        })
      } else if (cpu >= 72) {
        score -= 10
        detected.push({
          id: 'host-cpu-warn',
          severity: 'warning',
          source: 'VPS CPU',
          title: `Uso elevado de CPU (${cpu.toFixed(1)}%)`,
          detail: `Superó umbral preventivo del 72%`,
          detectedAt: nowIso,
        })
      }

      if (ram >= 90) {
        score -= 22
        critical = true
        detected.push({
          id: 'host-ram-crit',
          severity: 'critical',
          source: 'VPS RAM',
          title: `Presión crítica de Memoria (${ram.toFixed(1)}%)`,
          detail: `${Math.round(snapshot.host.ramUsedContainersMb)} MB de ${Math.round(snapshot.host.ramTotalMb)} MB`,
          detectedAt: nowIso,
        })
      } else if (ram >= 78) {
        score -= 10
        detected.push({
          id: 'host-ram-warn',
          severity: 'warning',
          source: 'VPS RAM',
          title: `Memoria RAM elevada (${ram.toFixed(1)}%)`,
          detail: `Superó umbral preventivo del 78%`,
          detectedAt: nowIso,
        })
      }

      const disk = snapshot.host.diskPercent
      if (disk !== null && disk !== undefined && disk >= 85) {
        const diskCritical = disk >= 93
        score -= diskCritical ? 20 : 8
        if (diskCritical) critical = true
        detected.push({
          id: 'host-disk',
          severity: diskCritical ? 'critical' : 'warning',
          source: 'VPS DISCO',
          title: `Disco ${diskCritical ? 'casi lleno' : 'elevado'} (${disk.toFixed(1)}%)`,
          detail: `${snapshot.host.diskUsedGb ?? '?'} GB de ${snapshot.host.diskTotalGb ?? '?'} GB`,
          detectedAt: nowIso,
        })
      }

      if (snapshot.host.containersStopped > 0) {
        score -= Math.min(20, snapshot.host.containersStopped * 7)
        const runningServices = new Set(
          snapshot.containers
            .filter((c) => c.state === 'running')
            .map((c) => getContainerServiceKey(c.name)),
        )
        const stoppedNames = snapshot.containers
          .filter(
            (c) =>
              c.state !== 'running' &&
              !isBuildHelperContainer(c.name) &&
              !runningServices.has(getContainerServiceKey(c.name)),
          )
          .map((c) => c.displayName || c.name)
          .slice(0, 3)
          .join(', ')
        detected.push({
          id: 'containers-stopped',
          severity: 'warning',
          source: 'DOCKER',
          title: `${snapshot.host.containersStopped} contenedor(es) detenido(s)`,
          detail: stoppedNames || 'Revisar estado en Topología o Contenedores',
          detectedAt: nowIso,
        })
      }

      for (const c of snapshot.containers) {
        if (c.health && c.health.toLowerCase() === 'unhealthy') {
          score -= 15
          critical = true
          detected.push({
            id: `unhealthy-${c.shortId}`,
            severity: 'critical',
            source: c.project,
            title: `Contenedor Unhealthy: ${c.displayName || c.name}`,
            detail: c.status,
            detectedAt: nowIso,
          })
        }
      }
    }

    if (databasesStatus) {
      for (const db of databasesStatus.projects) {
        if (db.sqlMetrics && !db.sqlMetrics.reachable) {
          score -= 25
          critical = true
          detected.push({
            id: `db-down-${db.project}`,
            severity: 'critical',
            source: `PostgreSQL · ${db.project}`,
            title: `Base de datos inaccesible`,
            detail: db.sqlMetrics.error || 'Sin respuesta SQL',
            detectedAt: db.sqlMetrics.checkedAt || nowIso,
          })
        }
        if (db.sqlMetrics && db.sqlMetrics.publicConnections > 0) {
          score -= 25
          critical = true
          detected.push({
            id: `db-public-${db.project}`,
            severity: 'critical',
            source: `PostgreSQL · ${db.project}`,
            title: `${db.sqlMetrics.publicConnections} conexión(es) desde IP pública`,
            detail: `IPs: ${db.sqlMetrics.publicClientIps.join(', ')}`,
            detectedAt: db.sqlMetrics.checkedAt || nowIso,
          })
        }
        if (db.sqlMetrics && db.sqlMetrics.longRunningQueries.length > 0) {
          score -= 8
          detected.push({
            id: `db-slow-${db.project}`,
            severity: 'warning',
            source: `PostgreSQL · ${db.project}`,
            title: `${db.sqlMetrics.longRunningQueries.length} query(s) lenta(s) activa(s)`,
            detail: db.sqlMetrics.longRunningQueries[0]?.queryPreview?.slice(0, 90) || '',
            detectedAt: db.sqlMetrics.checkedAt || nowIso,
          })
        }
      }
    }

    const activeIncidentsCount = alertsStatus?.activeIncidents?.length || 0
    if (activeIncidentsCount > 0) {
      score -= Math.min(30, activeIncidentsCount * 12)
      critical = true
    }

    const bounded = Math.max(0, Math.min(100, Math.round(score)))
    const label: TelemetryContextValue['healthLabel'] =
      bounded >= 88 && !critical
        ? 'NOMINAL'
        : bounded >= 70 && !critical
          ? 'ELEVADO'
          : bounded >= 45
            ? 'DEGRADADO'
            : 'CRÍTICO'

    return {
      healthScore: bounded,
      healthLabel: label,
      hasCriticalState: critical || bounded < 55,
      anomalies: detected,
    }
  }, [alertsStatus, databasesStatus, snapshot])

  const togglePaused = useCallback(() => {
    setPaused((p) => {
      const next = !p
      pushEvent('info', 'TELEMETRY', next ? 'Stream en vivo pausado por el operador.' : 'Stream en vivo reanudado.')
      return next
    })
  }, [pushEvent])

  const value: TelemetryContextValue = {
    snapshot,
    history,
    projectSummaries,
    securityProjects,
    whatsappStatus,
    setWhatsappStatus,
    alertsStatus,
    setAlertsStatus,
    databasesStatus,
    setDatabasesStatus,
    connected,
    paused,
    togglePaused,
    error,
    windowMinutes,
    setWindowMinutes,
    refreshAll,
    tickCount,
    lastTickAt,
    ioHistory,
    containerIoRates,
    totalNetKbSec,
    totalDiskKbSec,
    healthScore,
    healthLabel,
    hasCriticalState,
    eventFeed,
    anomalies,
  }

  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>
}

export function useTelemetry() {
  const ctx = useContext(TelemetryContext)
  if (!ctx) {
    throw new Error('useTelemetry must be used within TelemetryProvider')
  }
  return ctx
}
