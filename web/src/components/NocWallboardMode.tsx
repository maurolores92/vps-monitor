import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Box,
  Button,
  Chip,
  IconButton,
  LinearProgress,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import CloseFullscreenIcon from '@mui/icons-material/CloseFullscreen'
import CloseIcon from '@mui/icons-material/Close'
import FullscreenIcon from '@mui/icons-material/Fullscreen'
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit'
import PauseIcon from '@mui/icons-material/Pause'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import TvIcon from '@mui/icons-material/Tv'
import TabletMacIcon from '@mui/icons-material/TabletMac'
import PhoneIphoneIcon from '@mui/icons-material/PhoneIphone'
import { Area, AreaChart, ResponsiveContainer, YAxis } from 'recharts'
import { useTelemetry } from '../context/TelemetryContext'
import { formatMbOrGb, getUsageColor } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { OrbitalGauge } from './hud/OrbitalGauge'
import { LivePulseBadge } from './hud/TelemetryIndicators'

interface NocWallboardModeProps {
  onExit: () => void
}

type WallLayout = 'tv' | 'tablet' | 'mobile'
type CanvasKey = 'tv' | 'tablet-landscape' | 'tablet-portrait' | 'mobile-portrait' | 'mobile-landscape'
type Extra = Record<string, string | number>

const LAYOUT_STORAGE_KEY = 'vps_monitor_wallboard_layout'

// Fixed design canvases: each layout is designed at a known size and then scaled
// to fit the real viewport, so the whole wallboard is always visible without scrolling.
const CANVAS: Record<CanvasKey, { w: number; h: number }> = {
  tv: { w: 1920, h: 1080 },
  'tablet-landscape': { w: 1280, h: 800 },
  'tablet-portrait': { w: 800, h: 1280 },
  'mobile-portrait': { w: 390, h: 844 },
  'mobile-landscape': { w: 844, h: 390 },
}

const LAYOUT_OPTIONS: { id: WallLayout; label: string; icon: ReactNode }[] = [
  { id: 'tv', label: 'TV', icon: <TvIcon sx={{ fontSize: 18 }} /> },
  { id: 'tablet', label: 'Tablet', icon: <TabletMacIcon sx={{ fontSize: 18 }} /> },
  { id: 'mobile', label: 'Mobile', icon: <PhoneIphoneIcon sx={{ fontSize: 18 }} /> },
]

function detectLayout(w: number, h: number): WallLayout {
  if (Math.min(w, h) < 600) return 'mobile'
  if (Math.max(w, h) < 1400) return 'tablet'
  return 'tv'
}

function loadLayout(): WallLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (saved === 'tv' || saved === 'tablet' || saved === 'mobile') return saved
  } catch {
    // Ignore storage errors
  }
  return detectLayout(window.innerWidth, window.innerHeight)
}

function useViewport() {
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }))
  useEffect(() => {
    const onResize = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
    }
  }, [])
  return vp
}

function formatRate(kbSec: number): string {
  if (kbSec >= 1024) return `${(kbSec / 1024).toFixed(1)} MB/s`
  if (kbSec >= 100) return `${Math.round(kbSec)} KB/s`
  return `${kbSec.toFixed(1)} KB/s`
}

export function NocWallboardMode({ onExit }: NocWallboardModeProps) {
  const {
    snapshot,
    history,
    alertsStatus,
    databasesStatus,
    connected,
    paused,
    togglePaused,
    tickCount,
    healthScore,
    healthLabel,
    hasCriticalState,
    totalNetKbSec,
  } = useTelemetry()

  const vp = useViewport()
  const [layout, setLayout] = useState<WallLayout>(loadLayout)
  const [nowStr, setNowStr] = useState(() =>
    new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  )
  const [isFullscreen, setIsFullscreen] = useState(Boolean(document.fullscreenElement))
  const fullscreenSupported = Boolean(document.fullscreenEnabled)

  const changeLayout = (next: WallLayout) => {
    setLayout(next)
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next)
    } catch {
      // Ignore storage errors
    }
  }

  // Clock + fullscreen state sync
  useEffect(() => {
    const t = setInterval(() => {
      setNowStr(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }))
    }, 1000)
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => {
      clearInterval(t)
      document.removeEventListener('fullscreenchange', onFsChange)
    }
  }, [])

  // Lock page scroll behind the wallboard + Escape to exit
  useEffect(() => {
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) onExit()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [onExit])

  // Keep the screen awake on TVs / tablets / phones while the wallboard is open
  useEffect(() => {
    type Sentinel = { release: () => Promise<void> }
    const wakeLock = (navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<Sentinel> } }).wakeLock
    if (!wakeLock) return
    let sentinel: Sentinel | null = null
    let cancelled = false
    const acquire = async () => {
      try {
        const s = await wakeLock.request('screen')
        if (cancelled) {
          void s.release().catch(() => {})
          return
        }
        sentinel = s
      } catch {
        // Wake lock denied (battery saver, etc.)
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire()
    }
    void acquire()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      void sentinel?.release().catch(() => {})
    }
  }, [])

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen()
      } else {
        await document.exitFullscreen()
      }
    } catch {
      // Ignore fullscreen denial
    }
  }

  const handleExit = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    onExit()
  }

  const waveData = useMemo(
    () =>
      history.slice(-36).map((pt) => ({
        cpu: pt.hostCpuPercent,
        ramPct: pt.hostRamTotalMb > 0 ? (pt.hostRamUsedMb / pt.hostRamTotalMb) * 100 : 0,
      })),
    [history],
  )

  const topContainers = useMemo(() => {
    if (!snapshot) return []
    return [...snapshot.containers].sort((a, b) => b.ramUsedMb - a.ramUsedMb).slice(0, 8)
  }, [snapshot])

  const activeIncidents = alertsStatus?.activeIncidents || []
  const dbProjects = databasesStatus?.projects || []
  const dbPublic = dbProjects.reduce((sum, p) => sum + (p.sqlMetrics?.publicConnections || 0), 0)

  const healthColor =
    healthScore >= 88 && !hasCriticalState
      ? '#00e676'
      : healthScore >= 70 && !hasCriticalState
        ? '#00e5ff'
        : healthScore >= 45
          ? '#ffb300'
          : '#ff3b5c'

  // Canvas resolution + fit-to-screen scale
  const orientation = vp.w >= vp.h ? 'landscape' : 'portrait'
  const canvasKey: CanvasKey = layout === 'tv' ? 'tv' : `${layout}-${orientation}`
  const canvas = CANVAS[canvasKey]
  const scale = Math.min(vp.w / canvas.w, vp.h / canvas.h)

  /* ------------------------------ Building blocks ------------------------------ */

  const liveDot = (
    <Box
      aria-label={paused ? 'Pausado' : connected ? 'En vivo' : 'Sin conexión'}
      sx={{
        width: 9,
        height: 9,
        borderRadius: '50%',
        flexShrink: 0,
        bgcolor: paused ? '#ffb300' : connected ? '#00e676' : '#ff3b5c',
        boxShadow: `0 0 8px ${paused ? '#ffb300' : connected ? '#00e676' : '#ff3b5c'}`,
      }}
    />
  )

  const header = (compact: boolean, extra: Extra = {}) => {
    const iconSx = { fontSize: compact ? 18 : 22 }
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: compact ? 0.75 : 1.5,
          minWidth: 0,
          borderBottom: '1px solid rgba(255,255,255,0.1)',
          pb: compact ? 0.5 : 1.25,
          ...extra,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: compact ? 0.75 : 1.5, minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: compact ? '0.82rem' : layout === 'tv' ? '1.5rem' : '1.1rem', letterSpacing: '0.04em', fontWeight: 700 }}
          >
            {compact ? 'VPS' : 'VPS MONITOR // WALLBOARD'}
          </Typography>
          {compact ? liveDot : <LivePulseBadge connected={connected} paused={paused} pulseKey={tickCount} />}
          {!compact && snapshot && layout === 'tv' && (
            <Chip size='small' variant='outlined' label={snapshot.host.hostname} className='mono-text' />
          )}
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: compact ? 0.4 : 1.25, flexShrink: 0 }}>
          <Typography className='mono-text' color='primary.main' sx={{ fontSize: compact ? '0.8rem' : layout === 'tv' ? '1.6rem' : '1.15rem', fontWeight: 700 }}
          >
            {nowStr}
          </Typography>

          <ToggleButtonGroup
            size='small'
            exclusive
            value={layout}
            onChange={(_, val: WallLayout | null) => val && changeLayout(val)}
            aria-label='Formato de vista del Modo NOC'
          >
            {LAYOUT_OPTIONS.map((opt) => (
              <ToggleButton
                key={opt.id}
                value={opt.id}
                aria-label={`Vista ${opt.label}`}
                sx={{ px: compact ? 0.6 : 1.25, py: compact ? 0.3 : 0.5, gap: 0.75 }}
              >
                {opt.icon}
                {!compact && opt.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>

          <Tooltip title={paused ? 'Reanudar stream' : 'Pausar stream'}>
            <IconButton
              size='small'
              color={paused ? 'success' : 'warning'}
              onClick={togglePaused}
              aria-label={paused ? 'Reanudar' : 'Pausar'}
            >
              {paused ? <PlayArrowIcon sx={iconSx} /> : <PauseIcon sx={iconSx} />}
            </IconButton>
          </Tooltip>

          {fullscreenSupported && (
            <Tooltip title={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}>
              <IconButton
                size='small'
                color='primary'
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              >
                {isFullscreen ? <FullscreenExitIcon sx={iconSx} /> : <FullscreenIcon sx={iconSx} />}
              </IconButton>
            </Tooltip>
          )}

          {compact ? (
            <IconButton size='small' onClick={handleExit} aria-label='Salir del Modo NOC'>
              <CloseIcon sx={iconSx} />
            </IconButton>
          ) : (
            <Button size='small' variant='contained' startIcon={<CloseFullscreenIcon />} onClick={handleExit}>
              Salir
            </Button>
          )}
        </Box>
      </Box>
    )
  }

  const gaugeCard = (kind: 'health' | 'cpu' | 'ram', size: number, strokeWidth: number, showSub: boolean, extra: Extra = {}) => {
    if (!snapshot) return null
    const host = snapshot.host
    const ramPct = host.ramPercentContainers
    const cfg =
      kind === 'health'
        ? { value: healthScore, label: healthLabel, display: `${healthScore}`, sub: 'GLOBAL HEALTH', color: healthColor }
        : kind === 'cpu'
          ? {
              value: Math.min(100, host.cpuPercentTotal),
              label: 'CPU VPS',
              display: `${host.cpuPercentTotal.toFixed(1)}%`,
              sub: `${host.cpuCount} vCPU · LOAD ${host.loadAvg1m}`,
              color: undefined,
            }
          : {
              value: Math.min(100, ramPct),
              label: 'RAM VPS',
              display: `${ramPct.toFixed(1)}%`,
              sub: `${formatMbOrGb(host.ramUsedContainersMb)} / ${formatMbOrGb(host.ramTotalMb)}`,
              color: ramPct >= 85 ? '#ff3b5c' : ramPct >= 65 ? '#ffb300' : '#7c5cff',
            }

    return (
      <GlassCard
        key={kind}
        severity={kind === 'health' && hasCriticalState ? 'critical' : 'normal'}
        sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 0, minWidth: 0, ...extra }}
      >
        <OrbitalGauge
          value={cfg.value}
          size={size}
          strokeWidth={strokeWidth}
          label={cfg.label}
          displayValue={cfg.display}
          sublabel={showSub ? cfg.sub : undefined}
          color={cfg.color}
          showTicks={size >= 110}
        />
      </GlassCard>
    )
  }

  const kpis = snapshot
    ? [
        {
          id: 'containers',
          label: 'CONTENEDORES',
          value: `${snapshot.host.containersRunning}/${snapshot.host.containersTotal}`,
          sub: snapshot.host.containersStopped > 0 ? `${snapshot.host.containersStopped} detenidos` : 'Todos activos',
          color: snapshot.host.containersStopped > 0 ? '#ffb300' : '#00e676',
          critical: false,
        },
        {
          id: 'net',
          label: 'RED EN VIVO',
          value: `↓ ${formatRate(totalNetKbSec.rx)}`,
          sub: `↑ ${formatRate(totalNetKbSec.tx)}`,
          color: 'var(--noc-accent)',
          critical: false,
        },
        {
          id: 'incidents',
          label: 'INCIDENTES',
          value: String(activeIncidents.length),
          sub: activeIncidents.length > 0 ? activeIncidents[0] : 'Sistema nominal',
          color: activeIncidents.length > 0 ? '#ff3b5c' : '#00e676',
          critical: activeIncidents.length > 0,
        },
        {
          id: 'db',
          label: 'POSTGRESQL',
          value: `${dbProjects.length} inst.`,
          sub: dbPublic > 0 ? `${dbPublic} IP pública!` : 'Red privada',
          color: dbPublic > 0 ? '#ff3b5c' : '#38bdf8',
          critical: dbPublic > 0,
        },
      ]
    : []

  const kpiGrid = (cols: number, dense: boolean, extra: Extra = {}) => (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: dense ? 1 : 2,
        minHeight: 0,
        minWidth: 0,
        ...extra,
      }}
    >
      {kpis.map((k) => (
        <GlassCard
          key={k.id}
          severity={k.critical ? 'critical' : 'normal'}
          sx={{
            p: dense ? 1 : 1.75,
            minWidth: 0,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
          }}
        >
          <Typography
            noWrap
            sx={{ fontSize: dense ? '0.6rem' : '0.72rem', fontWeight: 700, letterSpacing: '0.08em', color: 'text.secondary' }}
          >
            {k.label}
          </Typography>
          <Typography
            className='mono-text'
            noWrap
            sx={{ fontSize: dense ? '1.05rem' : '1.6rem', fontWeight: 700, color: k.color, lineHeight: 1.25 }}
          >
            {k.value}
          </Typography>
          <Typography className='mono-text' color='text.secondary' noWrap sx={{ fontSize: dense ? '0.62rem' : '0.75rem' }}>
            {k.sub}
          </Typography>
        </GlassCard>
      ))}
    </Box>
  )

  const waveCard = (dense: boolean, extra: Extra = {}) => (
    <GlassCard sx={{ p: dense ? 1.25 : 2.5, display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, ...extra }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: dense ? 0.5 : 1.5 }}>
        <Typography noWrap sx={{ fontSize: dense ? '0.75rem' : '1rem', fontWeight: 700 }}>
          {dense ? 'Onda de carga en vivo' : 'Onda de Carga en Vivo (CPU % / RAM %)'}
        </Typography>
        <Box sx={{ display: 'flex', gap: dense ? 1 : 1.5, flexShrink: 0 }}>
          {[
            { label: 'CPU', color: '#00e5ff' },
            { label: 'RAM', color: '#7c5cff' },
          ].map((l) => (
            <Box key={l.label} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: l.color }} />
              <Typography className='mono-text' sx={{ fontSize: dense ? '0.6rem' : '0.72rem', color: 'text.secondary' }}>
                {l.label}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
      <Box sx={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <Box sx={{ position: 'absolute', inset: 0 }}>
          <ResponsiveContainer width='100%' height='100%'>
            <AreaChart data={waveData} margin={{ top: 4, right: 4, left: dense ? -22 : -14, bottom: 0 }}>
              <defs>
                <linearGradient id='wbCpu' x1='0' y1='0' x2='0' y2='1'>
                  <stop offset='5%' stopColor='#00e5ff' stopOpacity={0.4} />
                  <stop offset='95%' stopColor='#00e5ff' stopOpacity={0} />
                </linearGradient>
                <linearGradient id='wbRam' x1='0' y1='0' x2='0' y2='1'>
                  <stop offset='5%' stopColor='#7c5cff' stopOpacity={0.35} />
                  <stop offset='95%' stopColor='#7c5cff' stopOpacity={0} />
                </linearGradient>
              </defs>
              <YAxis domain={[0, 100]} tick={{ fontSize: dense ? 9 : 11, fill: '#8da0c2' }} unit='%' width={dense ? 40 : 48} />
              <Area type='monotone' dataKey='cpu' stroke='#00e5ff' fill='url(#wbCpu)' strokeWidth={dense ? 1.8 : 2.5} isAnimationActive={false} />
              <Area type='monotone' dataKey='ramPct' stroke='#7c5cff' fill='url(#wbRam)' strokeWidth={dense ? 1.6 : 2.2} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Box>
      </Box>
    </GlassCard>
  )

  const topList = (count: number, dense: boolean, extra: Extra = {}) => (
    <GlassCard sx={{ p: dense ? 1.25 : 2.25, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', ...extra }}>
      <Typography noWrap sx={{ fontSize: dense ? '0.75rem' : '0.95rem', mb: dense ? 0.75 : 1.5, fontWeight: 700 }}>
        Top Contenedores (RAM / CPU)
      </Typography>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: dense ? 0.75 : 1.25, minHeight: 0, overflow: 'hidden' }}>
        {topContainers.length === 0 ? (
          <Typography variant='caption' color='text.secondary'>
            Sin contenedores detectados.
          </Typography>
        ) : (
          topContainers.slice(0, count).map((c) => (
            <Box key={c.id} sx={{ minWidth: 0 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.4 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, minWidth: 0 }}>
                  <Box
                    sx={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      flexShrink: 0,
                      bgcolor: c.state === 'running' ? '#00e676' : '#ff3b5c',
                    }}
                  />
                  <Typography noWrap sx={{ fontSize: dense ? '0.7rem' : '0.82rem', minWidth: 0, fontWeight: 700 }}>
                    {c.displayName || c.name}
                  </Typography>
                </Box>
                <Typography
                  className='mono-text'
                  color='text.secondary'
                  noWrap
                  sx={{ fontSize: dense ? '0.62rem' : '0.75rem', flexShrink: 0 }}
                >
                  {c.cpuPercent.toFixed(1)}% · {formatMbOrGb(c.ramUsedMb)}
                </Typography>
              </Box>
              <LinearProgress
                variant='determinate'
                value={Math.min(100, c.ramPercent)}
                color={getUsageColor(c.ramPercent)}
                sx={{ height: dense ? 4 : 6, borderRadius: 3 }}
              />
            </Box>
          ))
        )}
      </Box>
    </GlassCard>
  )

  /* ------------------------------ Layouts per format ------------------------------ */

  const renderLayout = () => {
    if (!snapshot) {
      return (
        <Box sx={{ width: '100%', height: '100%', p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {header(layout === 'mobile')}
          <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Typography className='mono-text' color='text.secondary'>
              Sincronizando telemetría...
            </Typography>
          </Box>
        </Box>
      )
    }

    switch (canvasKey) {
      case 'tv':
        return (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              p: 4,
              display: 'grid',
              gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
              gridTemplateRows: '64px 400px minmax(0, 1fr)',
              gap: 3,
            }}
          >
            {header(false, { gridColumn: '1 / -1' })}
            {gaugeCard('health', 330, 14, true, { gridColumn: 'span 4' })}
            {gaugeCard('cpu', 330, 14, true, { gridColumn: 'span 4' })}
            {gaugeCard('ram', 330, 14, true, { gridColumn: 'span 4' })}
            {waveCard(false, { gridColumn: 'span 7' })}
            <Box sx={{ gridColumn: 'span 5', display: 'flex', flexDirection: 'column', gap: 3, minHeight: 0 }}>
              {kpiGrid(2, false)}
              {topList(4, false, { flex: 1 })}
            </Box>
          </Box>
        )

      case 'tablet-landscape':
        return (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              p: 2.5,
              display: 'grid',
              gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
              gridTemplateRows: '52px 230px auto minmax(0, 1fr)',
              gap: 2,
            }}
          >
            {header(false, { gridColumn: '1 / -1' })}
            {gaugeCard('health', 200, 11, true, { gridColumn: 'span 4' })}
            {gaugeCard('cpu', 200, 11, true, { gridColumn: 'span 4' })}
            {gaugeCard('ram', 200, 11, true, { gridColumn: 'span 4' })}
            {kpiGrid(4, false, { gridColumn: '1 / -1' })}
            {waveCard(false, { gridColumn: 'span 7' })}
            {topList(5, false, { gridColumn: 'span 5' })}
          </Box>
        )

      case 'tablet-portrait':
        return (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              p: 2.5,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gridTemplateRows: '52px 220px auto minmax(0, 1fr) auto',
              gap: 2,
            }}
          >
            {header(false, { gridColumn: '1 / -1' })}
            {gaugeCard('health', 184, 10, true)}
            {gaugeCard('cpu', 184, 10, true)}
            {gaugeCard('ram', 184, 10, true)}
            {kpiGrid(4, false, { gridColumn: '1 / -1' })}
            {waveCard(false, { gridColumn: '1 / -1' })}
            {topList(6, false, { gridColumn: '1 / -1' })}
          </Box>
        )

      case 'mobile-landscape':
        return (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              p: 1.25,
              display: 'grid',
              gridTemplateColumns: 'repeat(12, minmax(0, 1fr))',
              gridTemplateRows: '36px 150px minmax(0, 1fr)',
              gap: 1,
            }}
          >
            {header(true, { gridColumn: '1 / -1' })}
            {gaugeCard('health', 120, 8, false, { gridColumn: 'span 2' })}
            {gaugeCard('cpu', 120, 8, false, { gridColumn: 'span 2' })}
            {gaugeCard('ram', 120, 8, false, { gridColumn: 'span 2' })}
            {kpiGrid(2, true, { gridColumn: 'span 6' })}
            {waveCard(true, { gridColumn: 'span 7' })}
            {topList(3, true, { gridColumn: 'span 5' })}
          </Box>
        )

      case 'mobile-portrait':
      default:
        return (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              p: 1.5,
              display: 'grid',
              gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
              gridTemplateRows: '40px 124px auto minmax(0, 1fr) auto',
              gap: 1.25,
            }}
          >
            {header(true, { gridColumn: '1 / -1' })}
            {gaugeCard('health', 108, 8, false)}
            {gaugeCard('cpu', 108, 8, false)}
            {gaugeCard('ram', 108, 8, false)}
            {kpiGrid(2, true, { gridColumn: '1 / -1' })}
            {waveCard(true, { gridColumn: '1 / -1' })}
            {topList(4, true, { gridColumn: '1 / -1' })}
          </Box>
        )
    }
  }

  return (
    <Box
      role='dialog'
      aria-modal='true'
      aria-label='Modo NOC Wallboard'
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 1400,
        bgcolor: '#040710',
        overflow: 'hidden',
        touchAction: 'manipulation',
      }}
    >
      <Box className='noc-backdrop' data-alert={hasCriticalState ? 'critical' : 'normal'} />

      {/* Scaled design canvas: always fits 100% of the screen, no scrolling */}
      <Box
        sx={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: canvas.w,
          height: canvas.h,
          transform: `translate(-50%, -50%) scale(${scale})`,
          transformOrigin: 'center center',
          zIndex: 2,
        }}
      >
        {renderLayout()}
      </Box>
    </Box>
  )
}
