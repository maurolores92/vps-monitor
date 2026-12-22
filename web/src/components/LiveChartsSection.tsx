import { useMemo, useState } from 'react'
import {
  Box,
  Button,
  Chip,
  Grid,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import PauseIcon from '@mui/icons-material/Pause'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { ContainerMetric, HistoryPoint } from '../types/monitor'
import type { IoThroughputPoint } from '../context/TelemetryContext'
import { GlassCard } from './hud/GlassCard'

interface Props {
  history: HistoryPoint[]
  ioHistory?: IoThroughputPoint[]
  containers: ContainerMetric[]
  hostRamTotalMb?: number
  selectedProject: string | null
  selectedContainerId: string | null
  onClearSelectedContainer: () => void
  windowMinutes: number
  onChangeWindowMinutes: (minutes: number) => void
  paused: boolean
  onTogglePaused: () => void
}

const LINE_COLORS = ['#00e5ff', '#7c5cff', '#00e676', '#ffb300', '#ff3b5c', '#c084fc']

const WINDOW_OPTIONS = [
  { minutes: 5, label: '5m' },
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 360, label: '6h' },
  { minutes: 720, label: '12h' },
  { minutes: 1440, label: '24h' },
]

function formatTimeLabel(iso: string, windowMinutes: number): string {
  try {
    const date = new Date(iso)
    if (windowMinutes >= 720) {
      return date.toLocaleString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    }
    if (windowMinutes >= 60) {
      return date.toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
      })
    }
    return date.toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return iso
  }
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function LiveChartsSection({
  history,
  ioHistory = [],
  containers,
  hostRamTotalMb = 0,
  selectedProject,
  selectedContainerId,
  onClearSelectedContainer,
  windowMinutes,
  onChangeWindowMinutes,
  paused,
  onTogglePaused,
}: Props) {
  const [globalMode, setGlobalMode] = useState<'projects' | 'containers'>('projects')
  const [chartView, setChartView] = useState<'compute' | 'io'>('compute')

  const ramTopMb = useMemo(() => {
    const fromProp = Number(hostRamTotalMb || 0)
    const fromHistory = Number(history[history.length - 1]?.hostRamTotalMb || 0)
    const rawMax = fromProp > 0 ? fromProp : fromHistory > 0 ? fromHistory : 8192
    return Math.max(512, Math.ceil(rawMax))
  }, [history, hostRamTotalMb])

  const scopedContainers = useMemo(() => {
    if (!selectedProject) return containers
    return containers.filter((c) => c.project === selectedProject)
  }, [containers, selectedProject])

  const projectNames = useMemo(() => {
    const names = Array.from(new Set(containers.map((c) => c.project || 'General')))
    return names.slice(0, 6)
  }, [containers])

  const showProjectSeries =
    !selectedProject && !selectedContainerId && globalMode === 'projects' && projectNames.length > 1

  const trackedContainers = useMemo(() => {
    if (selectedContainerId) {
      const found = scopedContainers.find((c) => c.shortId === selectedContainerId)
      if (found) return [found]
    }
    return scopedContainers.filter((c) => c.state === 'running').slice(0, 5)
  }, [scopedContainers, selectedContainerId])

  const chartData = useMemo(() => {
    return history.map((point) => {
      const entries = Object.values(point.perContainer)
      let scopeCpu = point.hostCpuPercent
      let scopeRamMb = point.hostRamUsedMb

      if (selectedProject) {
        scopeCpu = 0
        scopeRamMb = 0
        for (const entry of entries) {
          if (entry.project === selectedProject) {
            scopeCpu += entry.cpuPercent
            scopeRamMb += entry.ramUsedMb
          }
        }
        scopeCpu = round2(scopeCpu)
        scopeRamMb = round2(scopeRamMb)
      }

      const row: Record<string, string | number> = {
        time: formatTimeLabel(point.timestamp, windowMinutes),
        scopeCpu,
        scopeRamMb,
      }

      if (showProjectSeries) {
        for (let idx = 0; idx < projectNames.length; idx += 1) {
          const pName = projectNames[idx]
          let pCpu = 0
          let pRam = 0
          for (const entry of entries) {
            if ((entry.project || 'General') === pName) {
              pCpu += entry.cpuPercent
              pRam += entry.ramUsedMb
            }
          }
          row[`proj_cpu_${idx}`] = round2(pCpu)
          row[`proj_ram_${idx}`] = round2(pRam)
        }
      } else {
        for (const c of trackedContainers) {
          const entry = point.perContainer[c.shortId]
          row[`cpu_${c.shortId}`] = entry ? entry.cpuPercent : 0
          row[`ram_${c.shortId}`] = entry ? entry.ramUsedMb : 0
        }
      }

      return row
    })
  }, [history, projectNames, selectedProject, showProjectSeries, trackedContainers, windowMinutes])

  const totalCpuLabel = selectedProject ? `Total ${selectedProject}` : 'Total Contenedores VPS'
  const totalRamLabel = selectedProject ? `RAM Total ${selectedProject} (MB)` : 'RAM Total Contenedores VPS (MB)'

  return (
    <GlassCard sx={{ p: 0 }}>
      <Box
        sx={{
          p: { xs: 2, sm: 2.5 },
          pb: { xs: 1.5, sm: 2 },
          display: 'flex',
          flexDirection: { xs: 'column', lg: 'row' },
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', lg: 'center' },
          gap: 2,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant='h6' sx={{ fontSize: { xs: '1.05rem', sm: '1.2rem' }, fontWeight: 700 }}>
              {selectedProject ? `Telemetría · ${selectedProject}` : 'Telemetría en Tiempo Real · VPS'}
            </Typography>
            {selectedContainerId && trackedContainers[0] && (
              <Chip
                size='small'
                color='primary'
                label={`Enfocado: ${trackedContainers[0].displayName || trackedContainers[0].name}`}
                onDelete={onClearSelectedContainer}
              />
            )}
          </Box>
          <Typography variant='caption' color='text.secondary'>
            {chartView === 'compute'
              ? selectedProject
                ? `CPU (%) y Memoria RAM (MB) independientes para ${selectedProject}`
                : 'Evolución comparativa de CPU (%) y RAM (MB) por proyecto y total del VPS'
              : 'Velocidad instantánea de Red (RX/TX KB/s) y Disco I/O (Lectura/Escritura KB/s) calculada por delta en vivo'}
          </Typography>
        </Box>

        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', sm: 'row' },
            alignItems: { xs: 'stretch', sm: 'center' },
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <ToggleButtonGroup
            size='small'
            exclusive
            value={chartView}
            onChange={(_, val) => val && setChartView(val)}
          >
            <ToggleButton value='compute'>CPU &amp; RAM</ToggleButton>
            <ToggleButton value='io'>Red &amp; Disco I/O</ToggleButton>
          </ToggleButtonGroup>

          {chartView === 'compute' && !selectedProject && !selectedContainerId && projectNames.length > 1 && (
            <ToggleButtonGroup
              size='small'
              exclusive
              value={globalMode}
              onChange={(_, val) => val && setGlobalMode(val)}
            >
              <ToggleButton value='projects'>Por Proyecto</ToggleButton>
              <ToggleButton value='containers'>Por Contenedor</ToggleButton>
            </ToggleButtonGroup>
          )}

          <Button
            size='small'
            variant='outlined'
            color={paused ? 'success' : 'warning'}
            startIcon={paused ? <PlayArrowIcon /> : <PauseIcon />}
            onClick={onTogglePaused}
          >
            {paused ? 'Reanudar' : 'Pausar'}
          </Button>

          {chartView === 'compute' && (
            <Box sx={{ overflowX: 'auto', maxWidth: '100%' }}>
              <ToggleButtonGroup
                size='small'
                exclusive
                value={windowMinutes}
                onChange={(_, val) => val && onChangeWindowMinutes(val)}
                sx={{ flexWrap: 'nowrap' }}
              >
                {WINDOW_OPTIONS.map((opt) => (
                  <ToggleButton key={opt.minutes} value={opt.minutes} sx={{ px: { xs: 1.1, sm: 1.35 } }}>
                    {opt.label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Box>
          )}
        </Box>
      </Box>

      <Box sx={{ p: { xs: 1.5, sm: 2.5 } }}>
        {chartView === 'compute' ? (
          <Grid container spacing={{ xs: 2.5, sm: 3 }}>
            <Grid size={{ xs: 12, lg: 6 }}>
              <Typography variant='caption' sx={{ mb: 1.5, display: 'block', color: 'text.secondary', letterSpacing: '0.06em', fontWeight: 700 }}>
                CONSUMO DE PROCESADOR — CPU (%)
              </Typography>
              <Box sx={{ width: '100%', height: { xs: 230, sm: 265, md: 290 } }}>
                <ResponsiveContainer width='100%' height='100%'>
                  <LineChart data={chartData} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray='3 3' stroke='rgba(148,163,184,0.09)' />
                    <XAxis dataKey='time' tick={{ fontSize: 11, fill: '#8da0c2' }} minTickGap={25} />
                    <YAxis
                      width={46}
                      tick={{ fontSize: 11, fill: '#8da0c2' }}
                      unit='%'
                      domain={[0, 100]}
                      ticks={[0, 25, 50, 75, 100]}
                    />
                    <Tooltip
                      formatter={(value: unknown) => [`${Number(value || 0).toFixed(1)}%`]}
                      contentStyle={{
                        backgroundColor: 'rgba(10, 16, 32, 0.96)',
                        border: '1px solid rgba(0, 229, 255, 0.28)',
                        borderRadius: 10,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {!selectedContainerId && (
                      <Line
                        type='monotone'
                        dataKey='scopeCpu'
                        name={totalCpuLabel}
                        stroke='#f8fafc'
                        strokeWidth={2.2}
                        dot={false}
                        isAnimationActive={false}
                      />
                    )}
                    {showProjectSeries
                      ? projectNames.map((pName, idx) => (
                          <Line
                            key={pName}
                            type='monotone'
                            dataKey={`proj_cpu_${idx}`}
                            name={pName}
                            stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                            strokeWidth={2}
                            dot={false}
                            isAnimationActive={false}
                          />
                        ))
                      : trackedContainers.map((c, idx) => (
                          <Line
                            key={c.shortId}
                            type='monotone'
                            dataKey={`cpu_${c.shortId}`}
                            name={c.displayName || c.name}
                            stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                            strokeWidth={2}
                            dot={false}
                            isAnimationActive={false}
                          />
                        ))}
                  </LineChart>
                </ResponsiveContainer>
              </Box>
            </Grid>

            <Grid size={{ xs: 12, lg: 6 }}>
              <Typography variant='caption' sx={{ mb: 1.5, display: 'block', color: 'text.secondary', letterSpacing: '0.06em', fontWeight: 700 }}>
                MEMORIA UTILIZADA — RAM (MB / {ramTopMb >= 2048 ? `${(ramTopMb / 1024).toFixed(1).replace(/\.0$/, '')} GB` : `${ramTopMb} MB`} TOTAL)
              </Typography>
              <Box sx={{ width: '100%', height: { xs: 230, sm: 265, md: 290 } }}>
                <ResponsiveContainer width='100%' height='100%'>
                  <AreaChart data={chartData} margin={{ top: 4, right: 8, left: -4, bottom: 0 }}>
                    <defs>
                      <linearGradient id='ramTotalGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#00e5ff' stopOpacity={0.32} />
                        <stop offset='95%' stopColor='#00e5ff' stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray='3 3' stroke='rgba(148,163,184,0.09)' />
                    <XAxis dataKey='time' tick={{ fontSize: 11, fill: '#8da0c2' }} minTickGap={25} />
                    <YAxis
                      width={58}
                      tick={{ fontSize: 11, fill: '#8da0c2' }}
                      domain={[0, ramTopMb]}
                      ticks={[
                        0,
                        Math.round(ramTopMb * 0.25),
                        Math.round(ramTopMb * 0.5),
                        Math.round(ramTopMb * 0.75),
                        ramTopMb,
                      ]}
                      tickFormatter={(v: number) =>
                        v === 0
                          ? '0'
                          : ramTopMb >= 2048
                            ? `${(v / 1024).toFixed(1).replace(/\.0$/, '')} GB`
                            : `${Math.round(v)} MB`
                      }
                    />
                    <Tooltip
                      formatter={(value: unknown) => {
                        const mb = Number(value || 0)
                        const pct = ramTopMb > 0 ? ((mb / ramTopMb) * 100).toFixed(1) : '0.0'
                        return [`${Math.round(mb)} MB (${pct}%)`]
                      }}
                      contentStyle={{
                        backgroundColor: 'rgba(10, 16, 32, 0.96)',
                        border: '1px solid rgba(0, 229, 255, 0.28)',
                        borderRadius: 10,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {!selectedContainerId && (
                      <Area
                        type='monotone'
                        dataKey='scopeRamMb'
                        name={totalRamLabel}
                        stroke='#00e5ff'
                        fill='url(#ramTotalGrad)'
                        strokeWidth={2.2}
                        isAnimationActive={false}
                      />
                    )}
                    {showProjectSeries
                      ? projectNames.map((pName, idx) => {
                          const color = LINE_COLORS[idx % LINE_COLORS.length]
                          return (
                            <Area
                              key={pName}
                              type='monotone'
                              dataKey={`proj_ram_${idx}`}
                              name={`${pName} (MB)`}
                              stroke={color}
                              fill={`${color}22`}
                              strokeWidth={2}
                              isAnimationActive={false}
                            />
                          )
                        })
                      : trackedContainers.map((c, idx) => {
                          const color = LINE_COLORS[idx % LINE_COLORS.length]
                          return (
                            <Area
                              key={c.shortId}
                              type='monotone'
                              dataKey={`ram_${c.shortId}`}
                              name={`${c.displayName || c.name} (MB)`}
                              stroke={color}
                              fill={`${color}22`}
                              strokeWidth={2}
                              isAnimationActive={false}
                            />
                          )
                        })}
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            </Grid>
          </Grid>
        ) : (
          <Grid container spacing={{ xs: 2.5, sm: 3 }}>
            <Grid size={{ xs: 12, lg: 6 }}>
              <Typography variant='caption' sx={{ mb: 1.5, display: 'block', color: 'text.secondary', letterSpacing: '0.06em', fontWeight: 700 }}>
                VELOCIDAD DE RED — RX / TX (KB/s EN VIVO)
              </Typography>
              <Box sx={{ width: '100%', height: { xs: 230, sm: 265, md: 290 } }}>
                <ResponsiveContainer width='100%' height='100%'>
                  <AreaChart data={ioHistory} margin={{ top: 4, right: 8, left: -4, bottom: 0 }}>
                    <defs>
                      <linearGradient id='netRxGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#00e5ff' stopOpacity={0.35} />
                        <stop offset='95%' stopColor='#00e5ff' stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id='netTxGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#7c5cff' stopOpacity={0.35} />
                        <stop offset='95%' stopColor='#7c5cff' stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray='3 3' stroke='rgba(148,163,184,0.09)' />
                    <XAxis dataKey='time' tick={{ fontSize: 11, fill: '#8da0c2' }} minTickGap={20} />
                    <YAxis width={54} tick={{ fontSize: 11, fill: '#8da0c2' }} unit=' KB/s' />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(10, 16, 32, 0.96)',
                        border: '1px solid rgba(0, 229, 255, 0.28)',
                        borderRadius: 10,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area type='monotone' dataKey='netRxKbSec' name='Descarga RX (KB/s)' stroke='#00e5ff' fill='url(#netRxGrad)' strokeWidth={2} isAnimationActive={false} />
                    <Area type='monotone' dataKey='netTxKbSec' name='Subida TX (KB/s)' stroke='#7c5cff' fill='url(#netTxGrad)' strokeWidth={2} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            </Grid>

            <Grid size={{ xs: 12, lg: 6 }}>
              <Typography variant='caption' sx={{ mb: 1.5, display: 'block', color: 'text.secondary', letterSpacing: '0.06em', fontWeight: 700 }}>
                DISCO BLOCK I/O — READ / WRITE (KB/s EN VIVO)
              </Typography>
              <Box sx={{ width: '100%', height: { xs: 230, sm: 265, md: 290 } }}>
                <ResponsiveContainer width='100%' height='100%'>
                  <AreaChart data={ioHistory} margin={{ top: 4, right: 8, left: -4, bottom: 0 }}>
                    <defs>
                      <linearGradient id='diskRdGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#00e676' stopOpacity={0.32} />
                        <stop offset='95%' stopColor='#00e676' stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id='diskWrGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#ffb300' stopOpacity={0.32} />
                        <stop offset='95%' stopColor='#ffb300' stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray='3 3' stroke='rgba(148,163,184,0.09)' />
                    <XAxis dataKey='time' tick={{ fontSize: 11, fill: '#8da0c2' }} minTickGap={20} />
                    <YAxis width={54} tick={{ fontSize: 11, fill: '#8da0c2' }} unit=' KB/s' />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(10, 16, 32, 0.96)',
                        border: '1px solid rgba(0, 229, 255, 0.28)',
                        borderRadius: 10,
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area type='monotone' dataKey='blockReadKbSec' name='Lectura Disco (KB/s)' stroke='#00e676' fill='url(#diskRdGrad)' strokeWidth={2} isAnimationActive={false} />
                    <Area type='monotone' dataKey='blockWriteKbSec' name='Escritura Disco (KB/s)' stroke='#ffb300' fill='url(#diskWrGrad)' strokeWidth={2} isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            </Grid>
          </Grid>
        )}
      </Box>
    </GlassCard>
  )
}
