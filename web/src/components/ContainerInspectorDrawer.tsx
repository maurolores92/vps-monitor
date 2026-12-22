import { useMemo } from 'react'
import {
  Box,
  Button,
  Chip,
  Divider,
  Drawer,
  Grid,
  IconButton,
  Stack,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import ViewInArIcon from '@mui/icons-material/ViewInAr'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import SwapVertIcon from '@mui/icons-material/SwapVert'
import StorageIcon from '@mui/icons-material/Storage'
import TimelineIcon from '@mui/icons-material/Timeline'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { ContainerMetric, HistoryPoint } from '../types/monitor'
import type { ContainerIoRate } from '../context/TelemetryContext'
import { formatContainerImage, formatMbOrGb } from '../utils/projectMetrics'
import { OrbitalGauge } from './hud/OrbitalGauge'
import { GlassCard } from './hud/GlassCard'

interface ContainerInspectorDrawerProps {
  container: ContainerMetric | null
  onClose: () => void
  history: HistoryPoint[]
  ioRate?: ContainerIoRate
  onIsolateInCharts?: (container: ContainerMetric) => void
}

function formatRate(kbSec: number): string {
  if (kbSec >= 1024) return `${(kbSec / 1024).toFixed(2)} MB/s`
  return `${kbSec.toFixed(1)} KB/s`
}

export function ContainerInspectorDrawer({
  container,
  onClose,
  history,
  ioRate,
  onIsolateInCharts,
}: ContainerInspectorDrawerProps) {
  const series = useMemo(() => {
    if (!container) return []
    return history.slice(-40).map((pt) => {
      const entry = pt.perContainer[container.shortId]
      return {
        time: new Date(pt.timestamp).toLocaleTimeString('es-AR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        cpu: entry ? Number(entry.cpuPercent.toFixed(2)) : 0,
        ram: entry ? Math.round(entry.ramUsedMb) : 0,
      }
    })
  }, [container, history])

  const imageClean = formatContainerImage(container?.image)
  const isRunning = container?.state === 'running'
  const isUnhealthy = (container?.health || '').toLowerCase() === 'unhealthy'

  return (
    <Drawer anchor='right' open={Boolean(container)} onClose={onClose} slotProps={{ paper: {
        sx: {
          width: { xs: '100%', sm: 470 },
          bgcolor: '#080e1d',
          backgroundImage:
            'radial-gradient(ellipse 90% 40% at 90% 0%, rgba(var(--noc-accent-rgb), 0.14), transparent 70%)',
          borderLeft: '1px solid rgba(var(--noc-accent-rgb), 0.22)',
          p: { xs: 2, sm: 3 },
        },
      } }}
    >
      {container && (
        <Stack spacing={2.5} sx={{ height: '100%' }}>
          {/* Header */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1.5 }}>
            <Box sx={{ display: 'flex', gap: 1.5, minWidth: 0 }}>
              <Box
                sx={{
                  width: 42,
                  height: 42,
                  borderRadius: 2,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  bgcolor: isUnhealthy
                    ? 'rgba(255,59,92,0.16)'
                    : isRunning
                      ? 'rgba(var(--noc-accent-rgb), 0.14)'
                      : 'rgba(148,163,184,0.12)',
                  border: `1px solid ${isUnhealthy ? '#ff3b5c66' : 'rgba(var(--noc-accent-rgb), 0.35)'}`,
                  flexShrink: 0,
                }}
              >
                <ViewInArIcon color={isUnhealthy ? 'error' : isRunning ? 'primary' : 'disabled'} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant='h6' noWrap title={container.displayName || container.name} sx={{ fontWeight: 700 }}>
                  {container.displayName || container.name}
                </Typography>
                <Typography className='mono-text' variant='caption' color='text.secondary' noWrap sx={{ display: 'block' }}>
                  {container.shortId} · {container.project}
                </Typography>
              </Box>
            </Box>
            <IconButton onClick={onClose} size='small' aria-label='Cerrar inspector'>
              <CloseIcon />
            </IconButton>
          </Box>

          {/* Status & Domains */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
            <Chip
              size='small'
              color={isRunning ? 'success' : 'error'}
              label={container.state.toUpperCase()}
            />
            {container.health && (
              <Chip
                size='small'
                color={isUnhealthy ? 'error' : 'success'}
                variant='outlined'
                label={`Health: ${container.health}`}
              />
            )}
            <Chip size='small' variant='outlined' label={container.status} />
            <Chip size='small' variant='outlined' label={`${container.pids} PIDs`} className='mono-text' />
          </Box>

          {/* Orbital Gauges */}
          <GlassCard sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-around', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <OrbitalGauge
                value={Math.min(100, container.cpuPercent)}
                size={132}
                label='CPU'
                displayValue={`${container.cpuPercent.toFixed(1)}%`}
                sublabel='Carga actual'
              />
              <OrbitalGauge
                value={Math.min(100, container.ramPercent)}
                size={132}
                label='RAM'
                displayValue={`${container.ramPercent.toFixed(1)}%`}
                sublabel={`${formatMbOrGb(container.ramUsedMb)} / ${formatMbOrGb(container.ramLimitMb)}`}
              />
            </Box>
          </GlassCard>

          {/* Network & Disk I/O Live Rates */}
          <Grid container spacing={1.5}>
            <Grid size={{ xs: 6 }}>
              <GlassCard sx={{ p: 1.75, height: '100%' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1 }}>
                  <SwapVertIcon fontSize='small' color='primary' />
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
                    RED (RX / TX)
                  </Typography>
                </Box>
                <Typography className='mono-text' variant='body2' color='primary.main' sx={{ fontWeight: 700 }}>
                  ↓ {formatRate(ioRate?.netRxKbSec || 0)}
                </Typography>
                <Typography className='mono-text' variant='body2' color='secondary.main' sx={{ fontWeight: 700 }}>
                  ↑ {formatRate(ioRate?.netTxKbSec || 0)}
                </Typography>
                <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ mt: 0.75, display: 'block' }}>
                  Acum: {container.netRxMb.toFixed(1)} / {container.netTxMb.toFixed(1)} MB
                </Typography>
              </GlassCard>
            </Grid>
            <Grid size={{ xs: 6 }}>
              <GlassCard sx={{ p: 1.75, height: '100%' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1 }}>
                  <StorageIcon fontSize='small' color='info' />
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
                    DISCO I/O
                  </Typography>
                </Box>
                <Typography className='mono-text' variant='body2' color='info.main' sx={{ fontWeight: 700 }}>
                  R {formatRate(ioRate?.blockReadKbSec || 0)}
                </Typography>
                <Typography className='mono-text' variant='body2' color='warning.main' sx={{ fontWeight: 700 }}>
                  W {formatRate(ioRate?.blockWriteKbSec || 0)}
                </Typography>
                <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ mt: 0.75, display: 'block' }}>
                  Acum: {container.blockReadMb.toFixed(1)} / {container.blockWriteMb.toFixed(1)} MB
                </Typography>
              </GlassCard>
            </Grid>
          </Grid>

          {/* Mini Live History */}
          {series.length > 1 && (
            <GlassCard sx={{ p: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 1 }}>
                <TimelineIcon fontSize='small' color='primary' />
                <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
                  TELEMETRÍA RECIENTE (CPU % / RAM MB)
                </Typography>
              </Box>
              <Box sx={{ width: '100%', height: 140 }}>
                <ResponsiveContainer width='100%' height='100%'>
                  <AreaChart data={series} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id='inspCpuGrad' x1='0' y1='0' x2='0' y2='1'>
                        <stop offset='5%' stopColor='#00e5ff' stopOpacity={0.35} />
                        <stop offset='95%' stopColor='#00e5ff' stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis dataKey='time' hide />
                    <YAxis tick={{ fontSize: 10, fill: '#8da0c2' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0c1326',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                    />
                    <Area
                      type='monotone'
                      dataKey='cpu'
                      name='CPU %'
                      stroke='#00e5ff'
                      fill='url(#inspCpuGrad)'
                      strokeWidth={2}
                      isAnimationActive={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </Box>
            </GlassCard>
          )}

          {/* Metadata & Domains */}
          <GlassCard sx={{ p: 2 }}>
            <Stack spacing={1}>
              <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
                METADATOS DEL CONTENEDOR
              </Typography>
              <Divider />
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                <Typography variant='caption' color='text.secondary'>Nombre Docker</Typography>
                <Typography className='mono-text' variant='caption' noWrap sx={{ maxWidth: 260 }}>
                  {container.name}
                </Typography>
              </Box>
              {imageClean && (
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant='caption' color='text.secondary'>Imagen</Typography>
                  <Typography className='mono-text' variant='caption' noWrap sx={{ maxWidth: 260 }} title={imageClean}>
                    {imageClean}
                  </Typography>
                </Box>
              )}
              {container.composeProject && (
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant='caption' color='text.secondary'>Compose Stack</Typography>
                  <Typography className='mono-text' variant='caption'>{container.composeProject}</Typography>
                </Box>
              )}
              {container.domains && container.domains.length > 0 && (
                <Box sx={{ pt: 0.5 }}>
                  <Typography variant='caption' color='text.secondary' sx={{ mb: 0.75, display: 'block' }}>
                    Dominios Expuestos
                  </Typography>
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.6 }}>
                    {container.domains.map((domain) => (
                      <Chip
                        key={domain}
                        size='small'
                        color='info'
                        variant='outlined'
                        component='a'
                        clickable
                        href={`https://${domain}`}
                        target='_blank'
                        rel='noopener noreferrer'
                        label={domain}
                        icon={<OpenInNewIcon sx={{ fontSize: 13 }} />}
                        sx={{ fontSize: '0.72rem' }}
                      />
                    ))}
                  </Box>
                </Box>
              )}
            </Stack>
          </GlassCard>

          <Box sx={{ mt: 'auto', pt: 1, display: 'flex', gap: 1.5 }}>
            {onIsolateInCharts && (
              <Button
                variant='contained'
                fullWidth
                onClick={() => {
                  onIsolateInCharts(container)
                  onClose()
                }}
              >
                Aislar en Gráficas VPS
              </Button>
            )}
            <Button variant='outlined' onClick={onClose}>
              Cerrar
            </Button>
          </Box>
        </Stack>
      )}
    </Drawer>
  )
}
