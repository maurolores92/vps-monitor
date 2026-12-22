import { Box, Chip, Grid, LinearProgress, Typography } from '@mui/material'
import MemoryIcon from '@mui/icons-material/Memory'
import SpeedIcon from '@mui/icons-material/Speed'
import DnsIcon from '@mui/icons-material/Dns'
import ViewInArIcon from '@mui/icons-material/ViewInAr'
import type { HostSummary } from '../types/monitor'
import { formatMbOrGb, getUsageColor } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { AnimatedNumber, OrbitalGauge } from './hud/OrbitalGauge'
import { LivePulseBadge } from './hud/TelemetryIndicators'

interface Props {
  host: HostSummary
  connected: boolean
}

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400)
  const hrs = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (days > 0) return `${days}d ${hrs}h ${mins}m`
  if (hrs > 0) return `${hrs}h ${mins}m`
  return `${mins}m ${totalSec % 60}s`
}

export function VpsSummaryCards({ host, connected }: Props) {
  const cpuRelativeHostPct = Math.min(100, host.cpuPercentTotal)

  return (
    <Grid container spacing={{ xs: 1.5, sm: 2.25 }}>
      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25, borderTop: '2px solid', borderColor: connected ? '#00e676' : '#ffb300' }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
            <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.07em', fontWeight: 700 }}>
              SERVIDOR VPS
            </Typography>
            <DnsIcon color='primary' fontSize='small' />
          </Box>
          <Typography variant='h6' noWrap title={host.hostname} sx={{ fontWeight: 700 }}>
            {host.hostname}
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1.25, alignItems: 'center' }}>
            <LivePulseBadge connected={connected} />
            <Chip
              size='small'
              variant='outlined'
              color={host.mode === 'docker' ? 'info' : 'default'}
              label={host.mode === 'docker' ? `Docker ${host.dockerVersion || ''}` : 'Fallback Local'}
              sx={{ height: 22, fontSize: '0.68rem' }}
            />
          </Box>
          <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ display: 'block', mt: 1.25 }}>
            Uptime: {formatUptime(host.uptimeSec)} · Load 1m: {host.loadAvg1m}
          </Typography>
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.75 }}>
              <SpeedIcon color={getUsageColor(cpuRelativeHostPct)} fontSize='small' />
              <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.07em', fontWeight: 700 }}>
                CPU CONTENEDORES
              </Typography>
            </Box>
            <Typography variant='h4' sx={{ fontSize: { xs: '1.65rem', sm: '2rem' } }}>
              <AnimatedNumber value={cpuRelativeHostPct} decimals={1} suffix='%' />
            </Typography>
            <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 0.5 }}>
              Capacidad total ({host.cpuCount} vCPU)
            </Typography>
          </Box>
          <OrbitalGauge
            value={cpuRelativeHostPct}
            size={84}
            strokeWidth={7}
            label='CPU'
            displayValue={`${Math.round(cpuRelativeHostPct)}%`}
            showTicks={false}
          />
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5 }}>
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.75 }}>
              <MemoryIcon color={getUsageColor(host.ramPercentContainers)} fontSize='small' />
              <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.07em', fontWeight: 700 }}>
                RAM CONTENEDORES
              </Typography>
            </Box>
            <Typography variant='h4' className='mono-text' sx={{ fontSize: { xs: '1.5rem', sm: '1.85rem' } }}>
              {formatMbOrGb(host.ramUsedContainersMb)}
            </Typography>
            <Typography variant='caption' color='text.secondary' className='mono-text' sx={{ display: 'block', mt: 0.5 }}>
              de {formatMbOrGb(host.ramTotalMb)} ({host.ramPercentContainers.toFixed(1)}%)
            </Typography>
          </Box>
          <OrbitalGauge
            value={Math.min(100, host.ramPercentContainers)}
            size={84}
            strokeWidth={7}
            label='RAM'
            displayValue={`${Math.round(host.ramPercentContainers)}%`}
            color={host.ramPercentContainers >= 85 ? '#ff3b5c' : host.ramPercentContainers >= 65 ? '#ffb300' : '#7c5cff'}
            showTicks={false}
          />
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
            <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.07em', fontWeight: 700 }}>
              CONTENEDORES
            </Typography>
            <ViewInArIcon color='info' fontSize='small' />
          </Box>
          <Typography variant='h4' sx={{ fontSize: { xs: '1.65rem', sm: '2rem' } }}>
            <AnimatedNumber value={host.containersRunning} />{' '}
            <Typography component='span' variant='body1' color='text.secondary' className='mono-text'>
              / {host.containersTotal}
            </Typography>
          </Typography>
          <LinearProgress
            variant='determinate'
            value={host.containersTotal > 0 ? (host.containersRunning / host.containersTotal) * 100 : 0}
            color={host.containersStopped > 0 ? 'warning' : 'success'}
            sx={{ height: 6, borderRadius: 3, mt: 1.25 }}
          />
          <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 0.75 }}>
            {host.containersRunning} corriendo · {host.containersStopped} detenidos
          </Typography>
          {host.diskPercent !== null && host.diskPercent !== undefined && (
            <Typography
              variant='caption'
              sx={{ display: 'block', mt: 0.25 }}
              color={host.diskPercent >= 85 ? 'error.main' : 'text.secondary'}
            >
              Disco: {host.diskPercent.toFixed(0)}% ({host.diskUsedGb ?? '?'} / {host.diskTotalGb ?? '?'} GB)
            </Typography>
          )}
        </GlassCard>
      </Grid>
    </Grid>
  )
}
