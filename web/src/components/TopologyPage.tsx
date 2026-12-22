import { useMemo, useState } from 'react'
import {
  Box,
  Chip,
  IconButton,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import ZoomInIcon from '@mui/icons-material/ZoomIn'
import ZoomOutIcon from '@mui/icons-material/ZoomOut'
import RestartAltIcon from '@mui/icons-material/RestartAlt'
import HubIcon from '@mui/icons-material/Hub'
import { useTelemetry } from '../context/TelemetryContext'
import type { ContainerMetric, ProjectDatabaseOverview } from '../types/monitor'
import { formatMbOrGb } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'

type HeatMode = 'status' | 'cpu' | 'ram' | 'net'

interface TopologyPageProps {
  onInspectContainer: (container: ContainerMetric) => void
  onOpenDatabases: () => void
}

function heatColor(ratio: number): string {
  if (ratio >= 0.8) return '#ff3b5c'
  if (ratio >= 0.5) return '#ffb300'
  if (ratio >= 0.2) return '#00e5ff'
  return '#00e676'
}

export function TopologyPage({ onInspectContainer, onOpenDatabases }: TopologyPageProps) {
  const { snapshot, databasesStatus, projectSummaries, containerIoRates } = useTelemetry()
  const [heatMode, setHeatMode] = useState<HeatMode>('status')
  const [projectFilter, setProjectFilter] = useState<string>('ALL')
  const [zoom, setZoom] = useState(1)

  const filteredContainers = useMemo(() => {
    if (!snapshot) return []
    const base =
      projectFilter === 'ALL'
        ? snapshot.containers
        : snapshot.containers.filter((c) => c.project === projectFilter)
    return base.slice(0, 14)
  }, [projectFilter, snapshot])

  const domainsList = useMemo(() => {
    const set = new Set<string>()
    for (const c of filteredContainers) {
      for (const d of c.domains || []) {
        set.add(d)
      }
    }
    const arr = Array.from(set).slice(0, 6)
    return arr.length > 0 ? arr : ['HTTPS Ingress / VPS']
  }, [filteredContainers])

  const filteredDbs = useMemo<ProjectDatabaseOverview[]>(() => {
    const all = databasesStatus?.projects || []
    if (projectFilter === 'ALL') return all.slice(0, 6)
    return all.filter((d) => d.project === projectFilter)
  }, [databasesStatus, projectFilter])

  const svgHeight = Math.max(480, filteredContainers.length * 64 + 80)
  const svgWidth = 1120

  if (!snapshot) {
    return (
      <GlassCard sx={{ p: 4, textAlign: 'center' }}>
        <Typography color='text.secondary'>Construyendo mapa de topología...</Typography>
      </GlassCard>
    )
  }

  const getContainerNodeColor = (c: ContainerMetric) => {
    if (c.state !== 'running' || (c.health || '').toLowerCase() === 'unhealthy') return '#ff3b5c'
    if (heatMode === 'status') return '#00e676'
    if (heatMode === 'cpu') return heatColor(Math.min(1, c.cpuPercent / 100))
    if (heatMode === 'ram') return heatColor(Math.min(1, c.ramPercent / 100))
    const io = containerIoRates[c.shortId]
    const totalKb = (io?.netRxKbSec || 0) + (io?.netTxKbSec || 0)
    return heatColor(Math.min(1, totalKb / 400))
  }

  const hostX = 330
  const hostY = svgHeight / 2

  return (
    <Stack spacing={2.5}>
      {/* Controls Bar */}
      <GlassCard sx={{ p: { xs: 1.75, sm: 2.25 } }}>
        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', lg: 'row' },
            justifyContent: 'space-between',
            alignItems: { xs: 'stretch', lg: 'center' },
            gap: 2,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <HubIcon color='primary' />
            <Box>
              <Typography variant='h6' sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                Topología Viva &amp; Flujo de Infraestructura
              </Typography>
              <Typography variant='caption' color='text.secondary'>
                Mapa interactivo en tiempo real · Tocá cualquier contenedor para abrir el Inspector Deep-Dive
              </Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
            <ToggleButtonGroup
              size='small'
              exclusive
              value={heatMode}
              onChange={(_, v) => v && setHeatMode(v)}
            >
              <ToggleButton value='status'>Estado</ToggleButton>
              <ToggleButton value='cpu'>Calor CPU</ToggleButton>
              <ToggleButton value='ram'>Calor RAM</ToggleButton>
              <ToggleButton value='net'>Tráfico Red</ToggleButton>
            </ToggleButtonGroup>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25, border: '1px solid rgba(255,255,255,0.1)', borderRadius: 2, px: 0.5 }}>
              <Tooltip title='Alejar'>
                <IconButton size='small' onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.1).toFixed(2))))}>
                  <ZoomOutIcon fontSize='small' />
                </IconButton>
              </Tooltip>
              <Typography className='mono-text' variant='caption' sx={{ px: 0.5 }}>
                {Math.round(zoom * 100)}%
              </Typography>
              <Tooltip title='Acercar'>
                <IconButton size='small' onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}>
                  <ZoomInIcon fontSize='small' />
                </IconButton>
              </Tooltip>
              <Tooltip title='Restablecer zoom'>
                <IconButton size='small' onClick={() => setZoom(1)}>
                  <RestartAltIcon fontSize='small' />
                </IconButton>
              </Tooltip>
            </Box>
          </Box>
        </Box>

        {/* Project Filter Pills */}
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mt: 1.75 }}>
          <Chip
            size='small'
            label={`Todos (${snapshot.containers.length})`}
            color={projectFilter === 'ALL' ? 'primary' : 'default'}
            variant={projectFilter === 'ALL' ? 'filled' : 'outlined'}
            onClick={() => setProjectFilter('ALL')}
          />
          {projectSummaries.map((p) => (
            <Chip
              key={p.project}
              size='small'
              label={`${p.project} (${p.containersRunning}/${p.containersTotal})`}
              color={projectFilter === p.project ? 'primary' : 'default'}
              variant={projectFilter === p.project ? 'filled' : 'outlined'}
              onClick={() => setProjectFilter(p.project)}
            />
          ))}
        </Box>
      </GlassCard>

      {/* Interactive SVG Topology Canvas */}
      <GlassCard sx={{ p: 0, overflow: 'hidden' }}>
        <Box
          sx={{
            width: '100%',
            overflowX: 'auto',
            overflowY: 'auto',
            maxHeight: 680,
            bgcolor: 'rgba(3, 6, 15, 0.72)',
            backgroundImage:
              'radial-gradient(circle at 50% 50%, rgba(var(--noc-accent-rgb), 0.06), transparent 70%)',
          }}
        >
          <Box
            sx={{
              width: svgWidth * zoom,
              height: svgHeight * zoom,
              minWidth: '100%',
              display: 'flex',
              justifyContent: 'center',
            }}
          >
            <svg
              width={svgWidth * zoom}
              height={svgHeight * zoom}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              style={{ display: 'block' }}
            >
              <defs>
                <filter id='topoGlow' x='-30%' y='-30%' width='160%' height='160%'>
                  <feGaussianBlur stdDeviation='4' result='blur' />
                  <feMerge>
                    <feMergeNode in='blur' />
                    <feMergeNode in='SourceGraphic' />
                  </feMerge>
                </filter>
                <linearGradient id='edgeGradCyan' x1='0%' y1='0%' x2='100%' y2='0%'>
                  <stop offset='0%' stopColor='#00e5ff' stopOpacity='0.25' />
                  <stop offset='50%' stopColor='#00e5ff' stopOpacity='0.85' />
                  <stop offset='100%' stopColor='#7c5cff' stopOpacity='0.45' />
                </linearGradient>
              </defs>

              {/* Column Headers */}
              <text x='95' y='28' fill='#64748b' fontSize='11' fontWeight='700' textAnchor='middle' fontFamily='JetBrains Mono, monospace'>
                EDGE / DOMINIOS
              </text>
              <text x={hostX} y='28' fill='#64748b' fontSize='11' fontWeight='700' textAnchor='middle' fontFamily='JetBrains Mono, monospace'>
                VPS CORE
              </text>
              <text x='655' y='28' fill='#64748b' fontSize='11' fontWeight='700' textAnchor='middle' fontFamily='JetBrains Mono, monospace'>
                CONTENEDORES DOCKER
              </text>
              <text x='980' y='28' fill='#64748b' fontSize='11' fontWeight='700' textAnchor='middle' fontFamily='JetBrains Mono, monospace'>
                POSTGRESQL
              </text>

              {/* Edges: Domains -> Host */}
              {domainsList.map((domain, idx) => {
                const y = ((idx + 1) / (domainsList.length + 1)) * (svgHeight - 80) + 45
                const dPath = `M 178 ${y} C 235 ${y}, 240 ${hostY}, ${hostX - 66} ${hostY}`
                return (
                  <g key={`edge-dom-${domain}`}>
                    <path d={dPath} fill='none' stroke='rgba(0, 229, 255, 0.16)' strokeWidth='2' />
                    <path d={dPath} fill='none' stroke='#00e5ff' strokeWidth='1.7' className='noc-dash-flow' opacity='0.85' />
                  </g>
                )
              })}

              {/* Edges: Host -> Containers */}
              {filteredContainers.map((c, idx) => {
                const cy = 62 + idx * 58
                const color = getContainerNodeColor(c)
                const isHighLoad = c.cpuPercent >= 35 || ((containerIoRates[c.shortId]?.netRxKbSec || 0) > 120)
                const dPath = `M ${hostX + 66} ${hostY} C 450 ${hostY}, 475 ${cy}, 532 ${cy}`
                return (
                  <g key={`edge-c-${c.shortId}`}>
                    <path d={dPath} fill='none' stroke={`${color}30`} strokeWidth='2' />
                    {c.state === 'running' && (
                      <path
                        d={dPath}
                        fill='none'
                        stroke={color}
                        strokeWidth={isHighLoad ? '2.2' : '1.4'}
                        className={isHighLoad ? 'noc-dash-flow-fast' : 'noc-dash-flow'}
                        opacity='0.85'
                      />
                    )}
                  </g>
                )
              })}

              {/* Edges: Containers -> Databases (matched by project) */}
              {filteredDbs.map((db, dbIdx) => {
                const dbY = ((dbIdx + 1) / (filteredDbs.length + 1)) * (svgHeight - 90) + 50
                const matchedIdx = filteredContainers.findIndex((c) => c.project === db.project)
                const sourceY = matchedIdx >= 0 ? 62 + matchedIdx * 58 : hostY
                const sourceX = matchedIdx >= 0 ? 780 : hostX + 66
                const hasRisk = Boolean(db.sqlMetrics && (db.sqlMetrics.publicConnections > 0 || !db.sqlMetrics.reachable))
                const strokeCol = hasRisk ? '#ff3b5c' : '#7c5cff'
                const dPath = `M ${sourceX} ${sourceY} C 835 ${sourceY}, 845 ${dbY}, 890 ${dbY}`
                return (
                  <g key={`edge-db-${db.project}`}>
                    <path d={dPath} fill='none' stroke={`${strokeCol}38`} strokeWidth='2' />
                    <path d={dPath} fill='none' stroke={strokeCol} strokeWidth='1.7' className='noc-dash-flow' />
                  </g>
                )
              })}

              {/* Nodes: Domains */}
              {domainsList.map((domain, idx) => {
                const y = ((idx + 1) / (domainsList.length + 1)) * (svgHeight - 80) + 45
                return (
                  <g key={`dom-${domain}`} transform={`translate(18, ${y - 20})`}>
                    <rect
                      width='160'
                      height='40'
                      rx='10'
                      fill='rgba(12, 20, 38, 0.92)'
                      stroke='rgba(0, 229, 255, 0.38)'
                      strokeWidth='1.2'
                    />
                    <circle cx='16' cy='20' r='4' fill='#00e5ff' />
                    <text
                      x='28'
                      y='24'
                      fill='#e6eefc'
                      fontSize='11'
                      fontWeight='600'
                      fontFamily='JetBrains Mono, monospace'
                    >
                      {domain.length > 18 ? `${domain.slice(0, 17)}…` : domain}
                    </text>
                  </g>
                )
              })}

              {/* Node: VPS Core */}
              <g transform={`translate(${hostX}, ${hostY})`}>
                <circle r='68' fill='rgba(0, 229, 255, 0.05)' stroke='rgba(0, 229, 255, 0.22)' strokeDasharray='4 6' />
                <circle
                  r='56'
                  fill='rgba(11, 18, 36, 0.96)'
                  stroke='#00e5ff'
                  strokeWidth='2.2'
                  filter='url(#topoGlow)'
                />
                <text y='-14' textAnchor='middle' fill='#00e5ff' fontSize='10' fontWeight='700' fontFamily='JetBrains Mono, monospace'>
                  VPS NODE
                </text>
                <text y='4' textAnchor='middle' fill='#f8fafc' fontSize='13' fontWeight='700'>
                  {snapshot.host.hostname.slice(0, 14)}
                </text>
                <text y='22' textAnchor='middle' fill='#94a3b8' fontSize='10.5' fontFamily='JetBrains Mono, monospace'>
                  CPU {snapshot.host.cpuPercentTotal.toFixed(0)}% · RAM {snapshot.host.ramPercentContainers.toFixed(0)}%
                </text>
              </g>

              {/* Nodes: Containers */}
              {filteredContainers.map((c, idx) => {
                const cy = 62 + idx * 58
                const color = getContainerNodeColor(c)
                const title = c.displayName || c.name
                return (
                  <g
                    key={`node-c-${c.shortId}`}
                    transform={`translate(532, ${cy - 22})`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onInspectContainer(c)}
                  >
                    <rect
                      width='248'
                      height='44'
                      rx='10'
                      fill='rgba(13, 21, 40, 0.94)'
                      stroke={`${color}88`}
                      strokeWidth='1.35'
                    />
                    <rect width='4' height='44' rx='2' fill={color} />
                    <circle cx='18' cy='22' r='4.5' fill={color} filter='url(#topoGlow)' />
                    <text x='30' y='18' fill='#f1f5f9' fontSize='11.5' fontWeight='700'>
                      {title.length > 22 ? `${title.slice(0, 21)}…` : title}
                    </text>
                    <text x='30' y='34' fill='#94a3b8' fontSize='10' fontFamily='JetBrains Mono, monospace'>
                      {c.project.slice(0, 11)} · {c.cpuPercent.toFixed(1)}% CPU · {formatMbOrGb(c.ramUsedMb)}
                    </text>
                  </g>
                )
              })}

              {/* Nodes: PostgreSQL Databases */}
              {filteredDbs.length === 0 ? (
                <g transform={`translate(890, ${hostY - 22})`}>
                  <rect width='196' height='44' rx='10' fill='rgba(13,21,40,0.6)' stroke='rgba(148,163,184,0.2)' strokeDasharray='4 4' />
                  <text x='98' y='26' textAnchor='middle' fill='#64748b' fontSize='11'>
                    Sin BDs PostgreSQL
                  </text>
                </g>
              ) : (
                filteredDbs.map((db, dbIdx) => {
                  const dbY = ((dbIdx + 1) / (filteredDbs.length + 1)) * (svgHeight - 90) + 50
                  const sql = db.sqlMetrics
                  const hasRisk = Boolean(sql && (sql.publicConnections > 0 || !sql.reachable))
                  const strokeCol = hasRisk ? '#ff3b5c' : '#7c5cff'
                  return (
                    <g
                      key={`node-db-${db.project}`}
                      transform={`translate(890, ${dbY - 26})`}
                      style={{ cursor: 'pointer' }}
                      onClick={onOpenDatabases}
                    >
                      <rect
                        width='204'
                        height='52'
                        rx='12'
                        fill='rgba(15, 22, 44, 0.96)'
                        stroke={strokeCol}
                        strokeWidth='1.6'
                        filter={hasRisk ? 'url(#topoGlow)' : undefined}
                      />
                      <circle cx='18' cy='26' r='5' fill={hasRisk ? '#ff3b5c' : '#00e676'} />
                      <text x='31' y='21' fill='#f8fafc' fontSize='12' fontWeight='700'>
                        PG · {db.project.slice(0, 15)}
                      </text>
                      <text x='31' y='38' fill={hasRisk ? '#ff8fa3' : '#94a3b8'} fontSize='10' fontFamily='JetBrains Mono, monospace'>
                        {sql
                          ? !sql.reachable
                            ? 'SQL INACCESIBLE'
                            : sql.publicConnections > 0
                              ? `${sql.publicConnections} IP PÚBLICA!`
                              : `${sql.activeConnections}/${sql.maxConnections} conn · ${sql.latencyMs ?? 0}ms`
                          : db.container
                            ? `${db.container.state} · ${formatMbOrGb(db.container.ramUsedMb)}`
                            : 'Sin métricas'}
                      </text>
                    </g>
                  )
                })
              )}
            </svg>
          </Box>
        </Box>

        {/* Legend Footer */}
        <Box
          sx={{
            px: 2,
            py: 1.25,
            borderTop: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1.5,
          }}
        >
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            {[
              { color: '#00e676', label: 'Nominal / Online' },
              { color: '#00e5ff', label: 'Flujo Activo' },
              { color: '#ffb300', label: 'Carga Elevada' },
              { color: '#ff3b5c', label: 'Crítico / Detenido / IP Pública' },
            ].map((item) => (
              <Box key={item.label} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: item.color, boxShadow: `0 0 8px ${item.color}` }} />
                <Typography variant='caption' color='text.secondary'>
                  {item.label}
                </Typography>
              </Box>
            ))}
          </Box>
          <Typography className='mono-text' variant='caption' color='text.secondary'>
            Mostrando {filteredContainers.length} nodo(s) contenedor · {filteredDbs.length} BD(s)
          </Typography>
        </Box>
      </GlassCard>
    </Stack>
  )
}
