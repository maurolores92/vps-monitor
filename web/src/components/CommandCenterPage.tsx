import { useMemo } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  LinearProgress,
  Stack,
  Typography,
} from '@mui/material'
import HubIcon from '@mui/icons-material/Hub'
import SpeedIcon from '@mui/icons-material/Speed'
import StorageIcon from '@mui/icons-material/Storage'
import SecurityIcon from '@mui/icons-material/Security'
import CrisisAlertIcon from '@mui/icons-material/CrisisAlert'
import WhatsAppIcon from '@mui/icons-material/WhatsApp'
import TerminalIcon from '@mui/icons-material/Terminal'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import SwapVertIcon from '@mui/icons-material/SwapVert'
import MemoryIcon from '@mui/icons-material/Memory'
import ViewInArIcon from '@mui/icons-material/ViewInAr'
import SdStorageIcon from '@mui/icons-material/SdStorage'
import { useTelemetry } from '../context/TelemetryContext'
import type { ContainerMetric } from '../types/monitor'
import type { NocRouteId } from './CommandPalette'
import { formatMbOrGb, getUsageColor } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { AnimatedNumber, OrbitalGauge } from './hud/OrbitalGauge'
import { SparklineMini } from './hud/TelemetryIndicators'

interface CommandCenterPageProps {
  onNavigate: (route: NocRouteId) => void
  onInspectContainer: (container: ContainerMetric) => void
}

function formatRate(kbSec: number): string {
  if (kbSec >= 1024) return `${(kbSec / 1024).toFixed(2)} MB/s`
  return `${kbSec.toFixed(1)} KB/s`
}

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400)
  const hrs = Math.floor((totalSec % 86400) / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  if (days > 0) return `${days}d ${hrs}h ${mins}m`
  if (hrs > 0) return `${hrs}h ${mins}m`
  return `${mins}m ${totalSec % 60}s`
}

export function CommandCenterPage({
  onNavigate,
  onInspectContainer,
}: CommandCenterPageProps) {
  const {
    snapshot,
    history,
    projectSummaries,
    securityProjects,
    databasesStatus,
    alertsStatus,
    whatsappStatus,
    totalNetKbSec,
    totalDiskKbSec,
    ioHistory,
    healthScore,
    healthLabel,
    hasCriticalState,
    eventFeed,
    anomalies,
  } = useTelemetry()

  const cpuSpark = useMemo(() => history.slice(-24).map((h) => h.hostCpuPercent), [history])
  const ramSpark = useMemo(
    () =>
      history
        .slice(-24)
        .map((h) => (h.hostRamTotalMb > 0 ? (h.hostRamUsedMb / h.hostRamTotalMb) * 100 : 0)),
    [history],
  )
  const netSpark = useMemo(
    () => ioHistory.slice(-24).map((p) => p.netRxKbSec + p.netTxKbSec),
    [ioHistory],
  )

  const disk = useMemo(() => {
    const host = snapshot?.host
    const totalGb = host?.diskTotalGb ?? null
    const usedGb = host?.diskUsedGb ?? null
    const percent =
      host?.diskPercent ?? (totalGb && usedGb !== null ? (usedGb / totalGb) * 100 : null)
    const freeGb = totalGb !== null && usedGb !== null ? Math.max(0, totalGb - usedGb) : null
    return { totalGb, usedGb, freeGb, percent }
  }, [snapshot])

  const topConsumers = useMemo(() => {
    if (!snapshot) return []
    return [...snapshot.containers]
      .sort((a, b) => b.ramUsedMb - a.ramUsedMb)
      .slice(0, 6)
  }, [snapshot])

  const dbStats = useMemo(() => {
    const list = databasesStatus?.projects || []
    const reachable = list.filter((p) => p.sqlMetrics?.reachable).length
    const configured = list.filter((p) => p.sqlMetrics !== null).length
    const publicConns = list.reduce((sum, p) => sum + (p.sqlMetrics?.publicConnections || 0), 0)
    const activeConns = list.reduce((sum, p) => sum + (p.sqlMetrics?.activeConnections || 0), 0)
    return { total: list.length, reachable, configured, publicConns, activeConns }
  }, [databasesStatus])

  const activeIncidents = alertsStatus?.activeIncidents || []
  const recentAlerts = alertsStatus?.history || []

  if (!snapshot) {
    return (
      <GlassCard sx={{ p: 4, textAlign: 'center' }}>
        <Typography variant='body1' color='text.secondary'>
          Sincronizando telemetría inicial con el nodo VPS...
        </Typography>
      </GlassCard>
    )
  }

  const healthColor =
    healthScore >= 88 && !hasCriticalState
      ? '#00e676'
      : healthScore >= 70 && !hasCriticalState
        ? '#00e5ff'
        : healthScore >= 45
          ? '#ffb300'
          : '#ff3b5c'

  return (
    <Stack spacing={2.5}>
      {/* Active Incidents Alert Banner */}
      {(activeIncidents.length > 0 || dbStats.publicConns > 0) && (
        <Box className='noc-view-enter'>
          <Alert
            severity='error'
            icon={<CrisisAlertIcon className='noc-beacon-blink' />}
            action={
              <Button color='inherit' size='small' onClick={() => onNavigate('incidents')}>
                Abrir War-Room
              </Button>
            }
            sx={{
              bgcolor: 'rgba(255, 59, 92, 0.14)',
              border: '1px solid rgba(255, 59, 92, 0.45)',
              borderRadius: 2.5,
            }}
          >
            <strong>Atención NOC:</strong>{' '}
            {activeIncidents.length > 0
              ? `${activeIncidents.length} incidente(s) activo(s) en curso (${activeIncidents.slice(0, 3).join(', ')})`
              : `${dbStats.publicConns} conexión(es) pública(s) detectadas en PostgreSQL`}
          </Alert>
        </Box>
      )}

      {/* Hero Mission Control Row */}
      <Grid container spacing={2.25}>
        <Grid size={{ xs: 12, lg: 5 }}>
          <GlassCard
            severity={hasCriticalState ? 'critical' : 'normal'}
            sx={{
              p: { xs: 2.25, sm: 3 },
              height: '100%',
              display: 'flex',
              flexDirection: { xs: 'column', sm: 'row' },
              alignItems: 'center',
              gap: 3,
            }}
          >
            <OrbitalGauge
              value={healthScore}
              size={168}
              strokeWidth={11}
              label={healthLabel}
              displayValue={`${healthScore}`}
              sublabel='HEALTH INDEX'
              color={healthColor}
            />
            <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
              <Typography
                className='mono-text'
                variant='caption'
                sx={{ color: 'primary.main', letterSpacing: '0.14em', fontWeight: 700 }}
              >
                MISSION CONTROL // {snapshot.host.hostname.toUpperCase()}
              </Typography>
              <Typography variant='h5' sx={{ mt: 0.4, mb: 1, fontWeight: 700 }}>
                Estado del Ecosistema
              </Typography>
              <Stack spacing={0.65} sx={{ mb: 2 }}>
                <Typography variant='caption' color='text.secondary'>
                  Modo: <strong style={{ color: '#edf3ff' }}>{snapshot.host.mode === 'docker' ? `Docker ${snapshot.host.dockerVersion || ''}` : 'Host Fallback'}</strong> · {snapshot.host.cpuCount} vCPU
                </Typography>
                <Typography variant='caption' color='text.secondary'>
                  Uptime: <span className='mono-text' style={{ color: '#edf3ff' }}>{formatUptime(snapshot.host.uptimeSec)}</span> · Load 1m:{' '}
                  <span className='mono-text' style={{ color: '#edf3ff' }}>{snapshot.host.loadAvg1m}</span>
                </Typography>
                <Typography variant='caption' color='text.secondary'>
                  Proyectos activos: <strong style={{ color: '#edf3ff' }}>{projectSummaries.length}</strong> · Anomalías sesión:{' '}
                  <strong style={{ color: anomalies.length > 0 ? '#ffb300' : '#00e676' }}>{anomalies.length}</strong>
                </Typography>
              </Stack>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                <Button
                  size='small'
                  variant='contained'
                  startIcon={<HubIcon />}
                  onClick={() => onNavigate('topology')}
                >
                  Topología Viva
                </Button>
                <Button
                  size='small'
                  variant='outlined'
                  endIcon={<ArrowForwardIcon />}
                  onClick={() => onNavigate('vps')}
                >
                  Ver Consumos
                </Button>
              </Box>
            </Box>
          </GlassCard>
        </Grid>

        {/* 4 Live HUD Telemetry KPIs */}
        <Grid size={{ xs: 12, lg: 7 }}>
          <Grid container spacing={2} sx={{ height: '100%' }}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <GlassCard interactive onClick={() => onNavigate('vps')} sx={{ p: 2.25, height: '100%' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                  <Box>
                    <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.06em', fontWeight: 700 }}>
                      CPU TOTAL VPS
                    </Typography>
                    <Typography variant='h4' sx={{ mt: 0.4 }}>
                      <AnimatedNumber value={Math.min(100, snapshot.host.cpuPercentTotal)} decimals={1} suffix='%' />
                    </Typography>
                  </Box>
                  <SpeedIcon color={getUsageColor(snapshot.host.cpuPercentTotal)} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, mt: 1 }}>
                  <Typography variant='caption' color='text.secondary'>
                    {snapshot.host.cpuCount} vCPU · Load {snapshot.host.loadAvg1m}
                  </Typography>
                  <SparklineMini values={cpuSpark} max={100} color='#00e5ff' />
                </Box>
              </GlassCard>
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <GlassCard interactive onClick={() => onNavigate('vps')} sx={{ p: 2.25, height: '100%' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                  <Box>
                    <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.06em', fontWeight: 700 }}>
                      MEMORIA RAM
                    </Typography>
                    <Typography variant='h4' sx={{ mt: 0.4 }}>
                      <AnimatedNumber value={snapshot.host.ramPercentContainers} decimals={1} suffix='%' />
                    </Typography>
                  </Box>
                  <MemoryIcon color={getUsageColor(snapshot.host.ramPercentContainers)} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, mt: 1 }}>
                  <Typography variant='caption' color='text.secondary' className='mono-text'>
                    {formatMbOrGb(snapshot.host.ramUsedContainersMb)} / {formatMbOrGb(snapshot.host.ramTotalMb)}
                  </Typography>
                  <SparklineMini values={ramSpark} max={100} color='#7c5cff' />
                </Box>
              </GlassCard>
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <GlassCard
                interactive
                severity={disk.percent !== null && disk.percent >= 90 ? 'critical' : 'normal'}
                onClick={() => onNavigate('vps')}
                sx={{ p: 2.25, height: '100%' }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                  <Box>
                    <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.06em', fontWeight: 700 }}>
                      DISCO VPS
                    </Typography>
                    <Typography variant='h4' sx={{ mt: 0.4 }}>
                      {disk.percent !== null ? (
                        <AnimatedNumber value={disk.percent} decimals={1} suffix='%' />
                      ) : (
                        'N/D'
                      )}
                    </Typography>
                  </Box>
                  <SdStorageIcon color={disk.percent !== null ? getUsageColor(disk.percent) : 'disabled'} />
                </Box>
                <LinearProgress
                  variant='determinate'
                  value={disk.percent ?? 0}
                  color={disk.percent === null ? 'inherit' : getUsageColor(disk.percent)}
                  sx={{ height: 6, borderRadius: 3, mt: 1.5 }}
                />
                <Typography variant='caption' color='text.secondary' className='mono-text' sx={{ display: 'block', mt: 0.75 }}>
                  {disk.usedGb !== null && disk.totalGb !== null
                    ? `${disk.usedGb.toFixed(1)} / ${disk.totalGb.toFixed(1)} GB · Libre ${disk.freeGb?.toFixed(1)} GB`
                    : 'Sin datos de disco'}
                </Typography>
              </GlassCard>
            </Grid>

            <Grid size={{ xs: 12, sm: 6 }}>
              <GlassCard interactive onClick={() => onNavigate('vps')} sx={{ p: 2.25, height: '100%' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
                  <Box>
                    <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.06em', fontWeight: 700 }}>
                      TRÁFICO RED LIVE
                    </Typography>
                    <Typography variant='h5' className='mono-text' sx={{ mt: 0.6, fontWeight: 700 }}>
                      ↓ {formatRate(totalNetKbSec.rx)}
                    </Typography>
                  </Box>
                  <SwapVertIcon color='primary' />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mt: 1 }}>
                  <Typography variant='caption' color='text.secondary' className='mono-text'>
                    ↑ {formatRate(totalNetKbSec.tx)} · Disk {formatRate(totalDiskKbSec.read + totalDiskKbSec.write)}
                  </Typography>
                  <SparklineMini values={netSpark} color='#00e676' />
                </Box>
              </GlassCard>
            </Grid>
          </Grid>
        </Grid>
      </Grid>

      {/* Cross-System Status Matrix */}
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <GlassCard
            interactive
            severity={dbStats.publicConns > 0 ? 'critical' : 'normal'}
            onClick={() => onNavigate('databases')}
            sx={{ p: 2, height: '100%' }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <StorageIcon color={dbStats.publicConns > 0 ? 'error' : 'info'} fontSize='small' />
                <Typography variant='subtitle2'>PostgreSQL</Typography>
              </Box>
              <Chip
                size='small'
                color={dbStats.publicConns > 0 ? 'error' : 'success'}
                label={dbStats.publicConns > 0 ? `${dbStats.publicConns} IP Púb!` : `${dbStats.total} inst.`}
                sx={{ height: 22 }}
              />
            </Box>
            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
              {dbStats.configured > 0
                ? `${dbStats.reachable}/${dbStats.configured} SQL online · ${dbStats.activeConns} sesiones activas`
                : `${dbStats.total} contenedor(es) PostgreSQL detectados`}
            </Typography>
          </GlassCard>
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <GlassCard
            interactive
            severity={activeIncidents.length > 0 ? 'critical' : 'normal'}
            onClick={() => onNavigate('incidents')}
            sx={{ p: 2, height: '100%' }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CrisisAlertIcon color={activeIncidents.length > 0 ? 'error' : 'success'} fontSize='small' />
                <Typography variant='subtitle2'>Incidentes NOC</Typography>
              </Box>
              <Chip
                size='small'
                color={activeIncidents.length > 0 ? 'error' : 'success'}
                label={activeIncidents.length > 0 ? `${activeIncidents.length} activos` : '0 activos'}
                sx={{ height: 22 }}
              />
            </Box>
            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
              {recentAlerts.length} evento(s) en memoria · Motor {alertsStatus?.config.enabled ? 'ON' : 'OFF'}
            </Typography>
          </GlassCard>
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <GlassCard interactive onClick={() => onNavigate('security')} sx={{ p: 2, height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <SecurityIcon color='warning' fontSize='small' />
                <Typography variant='subtitle2'>Cyber-SOC Radar</Typography>
              </Box>
              <Chip size='small' variant='outlined' color='info' label={`${securityProjects?.length ?? 0} orígenes`} sx={{ height: 22 }} />
            </Box>
            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>
              Proyectos conectados &amp; Borde (Traefik) · Mapa mundial, IPs y errores 4xx/5xx
            </Typography>
          </GlassCard>
        </Grid>

        <Grid size={{ xs: 12, sm: 6, lg: 3 }}>
          <GlassCard interactive onClick={() => onNavigate('settings')} sx={{ p: 2, height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <WhatsAppIcon
                  color={whatsappStatus?.status === 'connected' ? 'success' : 'disabled'}
                  fontSize='small'
                />
                <Typography variant='subtitle2'>WhatsApp Bot</Typography>
              </Box>
              <Chip
                size='small'
                color={whatsappStatus?.status === 'connected' ? 'success' : 'warning'}
                label={whatsappStatus?.status === 'connected' ? 'Conectado' : whatsappStatus?.status || 'Offline'}
                sx={{ height: 22 }}
              />
            </Box>
            <Typography variant='caption' color='text.secondary' noWrap sx={{ display: 'block' }}>
              {whatsappStatus?.config.selectedGroupName
                ? `Grupo: ${whatsappStatus.config.selectedGroupName}`
                : 'Configurá grupo destino de alertas'}
            </Typography>
          </GlassCard>
        </Grid>
      </Grid>

      {/* Bottom Split: Top Consumers + Live Telemetry Terminal */}
      <Grid container spacing={2.25}>
        <Grid size={{ xs: 12, lg: 7 }}>
          <GlassCard sx={{ p: { xs: 2, sm: 2.5 }, height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
              <Box>
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                  Top Consumidores en Tiempo Real
                </Typography>
                <Typography variant='caption' color='text.secondary'>
                  Hacé clic en cualquier contenedor para abrir el Inspector Deep-Dive
                </Typography>
              </Box>
              <Button size='small' onClick={() => onNavigate('vps')}>
                Ver todos
              </Button>
            </Box>
            <Stack spacing={1.25}>
              {topConsumers.map((c) => {
                const cSpark = history.slice(-18).map((pt) => pt.perContainer[c.shortId]?.cpuPercent || 0)
                return (
                  <Box
                    key={c.id}
                    onClick={() => onInspectContainer(c)}
                    sx={{
                      p: 1.35,
                      borderRadius: 2,
                      border: '1px solid rgba(255,255,255,0.06)',
                      bgcolor: 'rgba(6, 11, 24, 0.55)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1.5,
                      cursor: 'pointer',
                      transition: 'all 0.18s ease',
                      '&:hover': {
                        borderColor: 'rgba(var(--noc-accent-rgb), 0.4)',
                        bgcolor: 'rgba(var(--noc-accent-rgb), 0.06)',
                      },
                    }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box
                          sx={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            bgcolor: c.state === 'running' ? '#00e676' : '#ff3b5c',
                            boxShadow: c.state === 'running' ? '0 0 8px #00e676' : '0 0 8px #ff3b5c',
                            flexShrink: 0,
                          }}
                        />
                        <Typography variant='body2' noWrap sx={{ fontWeight: 700 }}>
                          {c.displayName || c.name}
                        </Typography>
                        <Chip size='small' variant='outlined' label={c.project} sx={{ height: 20, fontSize: '0.68rem' }} />
                      </Box>
                      <Typography variant='caption' color='text.secondary' className='mono-text' sx={{ ml: 2 }}>
                        CPU {c.cpuPercent.toFixed(1)}% · RAM {formatMbOrGb(c.ramUsedMb)} ({c.ramPercent.toFixed(1)}%) · {c.pids} PIDs
                      </Typography>
                    </Box>
                    <Box sx={{ display: { xs: 'none', sm: 'block' }, flexShrink: 0 }}>
                      <SparklineMini values={cSpark} width={76} height={24} />
                    </Box>
                  </Box>
                )
              })}
            </Stack>
          </GlassCard>
        </Grid>

        <Grid size={{ xs: 12, lg: 5 }} sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
          <GlassCard interactive onClick={() => onNavigate('topology')} sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                <ViewInArIcon color={snapshot.host.containersStopped > 0 ? 'warning' : 'success'} />
                <Box>
                  <Typography variant='caption' color='text.secondary' sx={{ letterSpacing: '0.06em', fontWeight: 700, display: 'block' }}>
                    CONTENEDORES
                  </Typography>
                  <Typography variant='h5' sx={{ lineHeight: 1.2 }}>
                    <AnimatedNumber value={snapshot.host.containersRunning} />
                    <Typography component='span' variant='body1' color='text.secondary' className='mono-text'>
                      {' '}/ {snapshot.host.containersTotal}
                    </Typography>
                  </Typography>
                </Box>
              </Box>
              <Typography variant='caption' color='text.secondary' sx={{ textAlign: 'right' }}>
                {snapshot.host.containersRunning} activos · {snapshot.host.containersStopped} detenidos
              </Typography>
            </Box>
            <LinearProgress
              variant='determinate'
              value={
                snapshot.host.containersTotal > 0
                  ? (snapshot.host.containersRunning / snapshot.host.containersTotal) * 100
                  : 0
              }
              color={snapshot.host.containersStopped > 0 ? 'warning' : 'success'}
              sx={{ height: 5, borderRadius: 3, mt: 1.25 }}
            />
          </GlassCard>

          <GlassCard sx={{ p: { xs: 2, sm: 2.5 }, flex: 1, display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <TerminalIcon fontSize='small' color='primary' />
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                  Live Telemetry Stream
                </Typography>
              </Box>
              <Chip size='small' variant='outlined' label={`${eventFeed.length} ev`} className='mono-text' sx={{ height: 22 }} />
            </Box>
            <Box
              sx={{
                flex: 1,
                minHeight: 280,
                maxHeight: 370,
                overflowY: 'auto',
                p: 1.5,
                borderRadius: 2,
                bgcolor: 'rgba(3, 6, 14, 0.82)',
                border: '1px solid rgba(255,255,255,0.06)',
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: '0.73rem',
              }}
            >
              {eventFeed.length === 0 ? (
                <Typography className='mono-text' variant='caption' color='text.secondary'>
                  &gt; Escuchando telemetría del servidor...
                </Typography>
              ) : (
                <Stack spacing={1}>
                  {eventFeed.slice(0, 28).map((ev) => {
                    const color =
                      ev.level === 'critical'
                        ? '#ff3b5c'
                        : ev.level === 'warning'
                          ? '#ffb300'
                          : ev.level === 'success'
                            ? '#00e676'
                            : '#00e5ff'
                    return (
                      <Box key={ev.id} sx={{ display: 'flex', gap: 1, alignItems: 'flex-start', lineHeight: 1.45 }}>
                        <span style={{ color: '#64748b', flexShrink: 0 }}>
                          {new Date(ev.timestamp).toLocaleTimeString('es-AR', {
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                        <span style={{ color, fontWeight: 700, flexShrink: 0 }}>[{ev.source}]</span>
                        <span style={{ color: '#d8e3f8', wordBreak: 'break-word' }}>{ev.message}</span>
                      </Box>
                    )
                  })}
                </Stack>
              )}
            </Box>
          </GlassCard>
        </Grid>
      </Grid>
    </Stack>
  )
}
