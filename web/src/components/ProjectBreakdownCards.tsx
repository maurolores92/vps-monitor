import {
  Box,
  Button,
  Chip,
  Grid,
  LinearProgress,
  Typography,
} from '@mui/material'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import LayersIcon from '@mui/icons-material/Layers'
import MemoryIcon from '@mui/icons-material/Memory'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import SpeedIcon from '@mui/icons-material/Speed'
import SwapVertIcon from '@mui/icons-material/SwapVert'
import type { HostSummary } from '../types/monitor'
import {
  formatMbOrGb,
  getUsageColor,
  type ProjectConsumptionSummary,
} from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { AnimatedNumber } from './hud/OrbitalGauge'
import { LivePulseBadge } from './hud/TelemetryIndicators'

interface BreakdownProps {
  projects: ProjectConsumptionSummary[]
  onSelectProject: (project: string) => void
}

export function ProjectBreakdownSection({ projects, onSelectProject }: BreakdownProps) {
  if (projects.length === 0) return null

  return (
    <GlassCard sx={{ p: { xs: 2, sm: 2.5 } }}>
      <Box sx={{ mb: 2 }}>
        <Typography variant='h6' sx={{ fontWeight: 700 }}>
          Clusters Independientes por Proyecto
        </Typography>
        <Typography variant='caption' color='text.secondary'>
          Seleccioná un proyecto para aislar sus tarjetas, telemetría en tiempo real y contenedores
        </Typography>
      </Box>

      <Grid container spacing={{ xs: 1.5, sm: 2 }}>
        {projects.map((p) => (
          <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={p.project}>
            <GlassCard
              interactive
              onClick={() => onSelectProject(p.project)}
              sx={{
                height: '100%',
                p: 2,
                bgcolor: 'rgba(6, 11, 24, 0.55)',
              }}
            >
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 1.5 }}>
                <Typography variant='subtitle1' noWrap title={p.project} sx={{ fontWeight: 700 }}>
                  {p.project}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Chip
                    size='small'
                    color={p.containersRunning > 0 ? 'success' : 'default'}
                    label={`${p.containersRunning}/${p.containersTotal} activos`}
                    sx={{ height: 22 }}
                  />
                  <OpenInNewIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                </Box>
              </Box>

              <Box sx={{ mb: 1.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography variant='caption' color='text.secondary'>CPU Proyecto</Typography>
                  <Typography className='mono-text' variant='caption' sx={{ fontWeight: 700 }}>
                    {p.cpuPercent.toFixed(1)}% del VPS
                  </Typography>
                </Box>
                <LinearProgress
                  variant='determinate'
                  value={Math.min(100, p.cpuShareOfHostPercent)}
                  color={getUsageColor(p.cpuShareOfHostPercent)}
                  sx={{ height: 6, borderRadius: 3 }}
                />
              </Box>

              <Box sx={{ mb: 1.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography variant='caption' color='text.secondary'>RAM Proyecto</Typography>
                  <Typography className='mono-text' variant='caption' sx={{ fontWeight: 700 }}>
                    {formatMbOrGb(p.ramUsedMb)} ({p.ramShareOfHostPercent.toFixed(1)}%)
                  </Typography>
                </Box>
                <LinearProgress
                  variant='determinate'
                  value={Math.min(100, p.ramShareOfHostPercent)}
                  color={getUsageColor(p.ramShareOfHostPercent)}
                  sx={{ height: 6, borderRadius: 3 }}
                />
              </Box>

              <Box sx={{ display: 'flex', justifyContent: 'space-between', color: 'text.secondary' }}>
                <Typography className='mono-text' variant='caption'>
                  Red: ↓{p.netRxMb.toFixed(1)} / ↑{p.netTxMb.toFixed(1)} MB
                </Typography>
                <Typography className='mono-text' variant='caption'>PIDs: {p.pids}</Typography>
              </Box>
            </GlassCard>
          </Grid>
        ))}
      </Grid>
    </GlassCard>
  )
}

interface ProjectSummaryProps {
  projectSummary: ProjectConsumptionSummary
  host: HostSummary
  connected: boolean
  onBackToAll: () => void
}

export function ProjectSummaryCards({
  projectSummary,
  host,
  connected,
  onBackToAll,
}: ProjectSummaryProps) {
  const shareOfContainerCpu =
    host.cpuPercentTotal > 0
      ? Math.min(100, (projectSummary.cpuPercent / host.cpuPercentTotal) * 100)
      : 0
  const shareOfContainerRam =
    host.ramUsedContainersMb > 0
      ? Math.min(100, (projectSummary.ramUsedMb / host.ramUsedContainersMb) * 100)
      : 0

  return (
    <Grid container spacing={{ xs: 1.5, sm: 2.25 }}>
      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25, borderTop: '2px solid', borderColor: 'primary.main' }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.07em', fontWeight: 700 }}>
              PROYECTO AISLADO
            </Typography>
            <LayersIcon color='primary' fontSize='small' />
          </Box>
          <Typography variant='h6' noWrap title={projectSummary.project} sx={{ fontWeight: 700 }}>
            {projectSummary.project}
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mt: 1, alignItems: 'center' }}>
            <LivePulseBadge connected={connected} />
            <Chip
              size='small'
              variant='outlined'
              label={`${projectSummary.containersRunning}/${projectSummary.containersTotal} cont.`}
              sx={{ height: 22 }}
            />
          </Box>
          <Button size='small' startIcon={<ArrowBackIcon />} onClick={onBackToAll} sx={{ mt: 1, px: 0 }}>
            Ver servidor completo
          </Button>
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              CPU DE {projectSummary.project.toUpperCase()}
            </Typography>
            <SpeedIcon color={getUsageColor(projectSummary.cpuShareOfHostPercent)} fontSize='small' />
          </Box>
          <Typography variant='h4'>
            <AnimatedNumber value={projectSummary.cpuPercent} decimals={1} suffix='%' />
          </Typography>
          <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mb: 1 }}>
            {projectSummary.cpuShareOfHostPercent.toFixed(1)}% del VPS · {shareOfContainerCpu.toFixed(0)}% del uso total
          </Typography>
          <LinearProgress
            variant='determinate'
            value={Math.min(100, projectSummary.cpuShareOfHostPercent)}
            color={getUsageColor(projectSummary.cpuShareOfHostPercent)}
            sx={{ height: 6, borderRadius: 3 }}
          />
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              RAM DE {projectSummary.project.toUpperCase()}
            </Typography>
            <MemoryIcon color={getUsageColor(projectSummary.ramShareOfHostPercent)} fontSize='small' />
          </Box>
          <Typography variant='h4' className='mono-text'>
            {formatMbOrGb(projectSummary.ramUsedMb)}
          </Typography>
          <Typography variant='caption' color='text.secondary' className='mono-text' sx={{ display: 'block', mb: 1 }}>
            {projectSummary.ramShareOfHostPercent.toFixed(1)}% de {formatMbOrGb(host.ramTotalMb)} · {shareOfContainerRam.toFixed(0)}% usada
          </Typography>
          <LinearProgress
            variant='determinate'
            value={Math.min(100, projectSummary.ramShareOfHostPercent)}
            color={getUsageColor(projectSummary.ramShareOfHostPercent)}
            sx={{ height: 6, borderRadius: 3 }}
          />
        </GlassCard>
      </Grid>

      <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
        <GlassCard sx={{ height: '100%', p: 2.25 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.25 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              RED, DISCO &amp; PROCESOS
            </Typography>
            <SwapVertIcon color='info' fontSize='small' />
          </Box>
          <Typography className='mono-text' variant='h6' sx={{ fontWeight: 700 }}>
            ↓ {projectSummary.netRxMb.toFixed(1)} / ↑ {projectSummary.netTxMb.toFixed(1)} MB
          </Typography>
          <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ display: 'block', mt: 1 }}>
            Disco: R {projectSummary.blockReadMb.toFixed(1)} · W {projectSummary.blockWriteMb.toFixed(1)} MB
          </Typography>
          <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ display: 'block' }}>
            PIDs: {projectSummary.pids} · Detenidos: {projectSummary.containersStopped}
          </Typography>
        </GlassCard>
      </Grid>
    </Grid>
  )
}
