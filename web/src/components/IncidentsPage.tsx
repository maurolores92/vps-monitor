import { useMemo, useState } from 'react'
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  Grid,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import CrisisAlertIcon from '@mui/icons-material/CrisisAlert'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import SettingsIcon from '@mui/icons-material/Settings'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import SecurityIcon from '@mui/icons-material/Security'
import SpeedIcon from '@mui/icons-material/Speed'
import DoneAllIcon from '@mui/icons-material/DoneAll'
import { useTelemetry } from '../context/TelemetryContext'
import { monitorApi } from '../services/monitorApi'
import { AlertHistoryTable } from './incidents/AlertHistoryTable'
import type { AlertSeverity } from '../types/monitor'
import { GlassCard } from './hud/GlassCard'
import { AnimatedNumber } from './hud/OrbitalGauge'

interface IncidentsPageProps {
  onOpenSettings: () => void
}

export function IncidentsPage({ onOpenSettings }: IncidentsPageProps) {
  const { alertsStatus, setAlertsStatus, anomalies } = useTelemetry()
  const [ackBusy, setAckBusy] = useState<string | null>(null)
  const [ackError, setAckError] = useState<string | null>(null)

  const handleAck = async (key?: string) => {
    setAckBusy(key ?? '*')
    setAckError(null)
    try {
      setAlertsStatus(await monitorApi.acknowledgeIncident(key))
    } catch (err: unknown) {
      setAckError(err instanceof Error ? err.message : 'No se pudo normalizar el incidente')
    } finally {
      setAckBusy(null)
    }
  }
  const [severityFilter, setSeverityFilter] = useState<'ALL' | AlertSeverity>('ALL')
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | 'security' | 'infrastructure'>('ALL')
  const [search, setSearch] = useState('')
  const [ipFilter, setIpFilter] = useState<string | null>(null)

  const activeIncidents = alertsStatus?.activeIncidents || []
  const history = alertsStatus?.history || []

  const counts = useMemo(() => {
    let critical = 0
    let warning = 0
    let resolved = 0
    let sentWa = 0
    for (const h of history) {
      if (h.severity === 'critical') critical += 1
      if (h.severity === 'warning') warning += 1
      if (h.severity === 'resolved') resolved += 1
      if (h.sentViaWhatsapp) sentWa += 1
    }
    return { critical, warning, resolved, sentWa }
  }, [history])

  /** IPs del historial, de la que más alertas tiene a la que menos. */
  const ipOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const h of history) if (h.ip) counts.set(h.ip, (counts.get(h.ip) || 0) + 1)
    return Array.from(counts, ([ip, count]) => ({ ip, count })).sort((a, b) => b.count - a.count)
  }, [history])

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase()
    return history.filter((item) => {
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false
      if (ipFilter && item.ip !== ipFilter) return false
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.message.toLowerCase().includes(q) &&
        !item.source.toLowerCase().includes(q) &&
        !(item.ip || '').includes(q)
      ) {
        return false
      }
      return true
    })
  }, [categoryFilter, history, ipFilter, search, severityFilter])

  return (
    <Stack spacing={2.5}>
      {/* Header */}
      <Box
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', sm: 'center' },
          gap: 1.5,
        }}
      >
        <Box>
          <Typography variant='h5' sx={{ fontWeight: 700 }}>
            Centro de Incidentes &amp; Anomalías NOC
          </Typography>
          <Typography variant='body2' color='text.secondary'>
            Sala de crisis unificada: incidentes activos en el servidor, anomalías detectadas en vivo y timeline de alertas WhatsApp.
          </Typography>
        </Box>
        <Button variant='outlined' startIcon={<SettingsIcon />} onClick={onOpenSettings}>
          Configurar Reglas
        </Button>
      </Box>

      {/* Summary Metrics */}
      <Grid container spacing={2}>
        <Grid size={{ xs: 6, md: 3 }}>
          <GlassCard severity={activeIncidents.length > 0 ? 'critical' : 'normal'} sx={{ p: 2 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              INCIDENTES ACTIVOS
            </Typography>
            <Typography variant='h4' color={activeIncidents.length > 0 ? 'error.main' : 'success.main'} sx={{ mt: 0.5 }}>
              <AnimatedNumber value={activeIncidents.length} />
            </Typography>
            <Typography variant='caption' color='text.secondary'>
              Motor: {alertsStatus?.config.enabled ? 'Activo' : 'Pausado'}
            </Typography>
          </GlassCard>
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <GlassCard severity={anomalies.length > 0 ? 'warning' : 'normal'} sx={{ p: 2 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              ANOMALÍAS EN SESIÓN
            </Typography>
            <Typography variant='h4' color={anomalies.length > 0 ? 'warning.main' : 'primary.main'} sx={{ mt: 0.5 }}>
              <AnimatedNumber value={anomalies.length} />
            </Typography>
            <Typography variant='caption' color='text.secondary'>
              Detección heurística en vivo
            </Typography>
          </GlassCard>
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <GlassCard sx={{ p: 2 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              CRÍTICAS / ADV. (MEM)
            </Typography>
            <Typography variant='h4' sx={{ mt: 0.5 }}>
              <span className='mono-text' style={{ color: '#ff3b5c' }}>{counts.critical}</span>
              <span className='mono-text' style={{ color: '#64748b' }}> / </span>
              <span className='mono-text' style={{ color: '#ffb300' }}>{counts.warning}</span>
            </Typography>
            <Typography variant='caption' color='text.secondary'>
              {counts.resolved} resueltas
            </Typography>
          </GlassCard>
        </Grid>
        <Grid size={{ xs: 6, md: 3 }}>
          <GlassCard sx={{ p: 2 }}>
            <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>
              DESPACHADAS WHATSAPP
            </Typography>
            <Typography variant='h4' color='success.main' sx={{ mt: 0.5 }}>
              <AnimatedNumber value={counts.sentWa} />
            </Typography>
            <Typography variant='caption' color='text.secondary'>
              de {history.length} alerta(s) totales
            </Typography>
          </GlassCard>
        </Grid>
      </Grid>

      {/* Active Incidents + Live Session Anomalies */}
      <Grid container spacing={2.25}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <GlassCard severity={activeIncidents.length > 0 ? 'critical' : 'normal'} sx={{ p: 2.25, height: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.75 }}>
              <CrisisAlertIcon color={activeIncidents.length > 0 ? 'error' : 'success'} />
              <Typography variant='subtitle1' sx={{ fontWeight: 700, flex: 1 }}>
                Radar de Incidentes Activos (Backend)
              </Typography>
              {activeIncidents.length > 1 && (
                <Button
                  size='small'
                  color='success'
                  startIcon={<DoneAllIcon />}
                  disabled={ackBusy !== null}
                  onClick={() => void handleAck()}
                >
                  Normalizar todos
                </Button>
              )}
            </Box>
            {ackError && (
              <Typography variant='caption' color='error.main' sx={{ display: 'block', mb: 1 }}>
                {ackError}
              </Typography>
            )}
            {activeIncidents.length === 0 ? (
              <Box
                sx={{
                  py: 4,
                  px: 2,
                  textAlign: 'center',
                  borderRadius: 2,
                  bgcolor: 'rgba(0, 230, 118, 0.06)',
                  border: '1px solid rgba(0, 230, 118, 0.2)',
                }}
              >
                <CheckCircleIcon color='success' sx={{ fontSize: 36, mb: 1 }} />
                <Typography variant='subtitle2' color='success.main'>
                  Todos los sistemas operando sin incidentes activos
                </Typography>
                <Typography variant='caption' color='text.secondary'>
                  El motor de reglas monitorea Docker, PostgreSQL y APIs cada {alertsStatus?.config.securityPollIntervalSeconds ?? 30}s.
                </Typography>
              </Box>
            ) : (
              <Stack spacing={1.25}>
                {activeIncidents.map((key) => (
                  <Box
                    key={key}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: 'rgba(255, 59, 92, 0.12)',
                      border: '1px solid rgba(255, 59, 92, 0.42)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 1.5,
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                      <Box
                        className='noc-beacon-blink'
                        sx={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          bgcolor: '#ff3b5c',
                          boxShadow: '0 0 10px #ff3b5c',
                          flexShrink: 0,
                        }}
                      />
                      <Typography className='mono-text' variant='body2' noWrap sx={{ fontWeight: 700 }}>
                        {key}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                      <Chip size='small' color='error' label='ACTIVO' />
                      <Button
                        size='small'
                        color='success'
                        variant='outlined'
                        startIcon={<DoneAllIcon />}
                        disabled={ackBusy !== null}
                        onClick={() => void handleAck(key)}
                      >
                        Normalizado
                      </Button>
                    </Box>
                  </Box>
                ))}
              </Stack>
            )}
          </GlassCard>
        </Grid>

        <Grid size={{ xs: 12, lg: 6 }}>
          <GlassCard severity={anomalies.length > 0 ? 'warning' : 'normal'} sx={{ p: 2.25, height: '100%' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.75 }}>
              <WarningAmberIcon color={anomalies.length > 0 ? 'warning' : 'primary'} />
              <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                Detector Heurístico de Anomalías (En Vivo)
              </Typography>
            </Box>
            {anomalies.length === 0 ? (
              <Box
                sx={{
                  py: 4,
                  px: 2,
                  textAlign: 'center',
                  borderRadius: 2,
                  bgcolor: 'rgba(var(--noc-accent-rgb), 0.05)',
                  border: '1px solid rgba(var(--noc-accent-rgb), 0.18)',
                }}
              >
                <Typography variant='subtitle2' color='primary.main'>
                  Sin anomalías de telemetría detectadas
                </Typography>
                <Typography variant='caption' color='text.secondary'>
                  Umbrales preventivos de CPU, RAM, contenedores unhealthy, slow queries e IPs públicas en rango nominal.
                </Typography>
              </Box>
            ) : (
              <Stack spacing={1.25}>
                {anomalies.map((a) => (
                  <Box
                    key={a.id}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: a.severity === 'critical' ? 'rgba(255,59,92,0.1)' : 'rgba(255,179,0,0.1)',
                      border: `1px solid ${a.severity === 'critical' ? 'rgba(255,59,92,0.38)' : 'rgba(255,179,0,0.35)'}`,
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.4 }}>
                      <Typography variant='body2' sx={{ fontWeight: 700 }}>
                        {a.title}
                      </Typography>
                      <Chip size='small' color={a.severity === 'critical' ? 'error' : 'warning'} label={a.source} sx={{ height: 20 }} />
                    </Box>
                    <Typography variant='caption' color='text.secondary'>
                      {a.detail}
                    </Typography>
                  </Box>
                ))}
              </Stack>
            )}
          </GlassCard>
        </Grid>
      </Grid>

      {/* Historical Alert Timeline */}
      <GlassCard sx={{ p: 0, overflow: 'hidden' }}>
        <Box
          sx={{
            p: { xs: 2, sm: 2.5 },
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            flexDirection: { xs: 'column', lg: 'row' },
            justifyContent: 'space-between',
            alignItems: { xs: 'stretch', lg: 'center' },
            gap: 1.5,
          }}
        >
          <Box>
            <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
              Timeline de Alertas Disparadas
            </Typography>
            <Typography variant='caption' color='text.secondary'>
              Últimos {history.length} eventos registrados en memoria del servidor
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            <ToggleButtonGroup
              size='small'
              exclusive
              value={severityFilter}
              onChange={(_, v) => v && setSeverityFilter(v)}
            >
              <ToggleButton value='ALL'>Todas</ToggleButton>
              <ToggleButton value='critical'>Críticas</ToggleButton>
              <ToggleButton value='warning'>Adv.</ToggleButton>
              <ToggleButton value='resolved'>Resueltas</ToggleButton>
            </ToggleButtonGroup>
            <ToggleButtonGroup
              size='small'
              exclusive
              value={categoryFilter}
              onChange={(_, v) => v && setCategoryFilter(v)}
            >
              <ToggleButton value='ALL'>Todo</ToggleButton>
              <ToggleButton value='security'>
                <SecurityIcon sx={{ fontSize: 15, mr: 0.5 }} /> Sec
              </ToggleButton>
              <ToggleButton value='infrastructure'>
                <SpeedIcon sx={{ fontSize: 15, mr: 0.5 }} /> Infra
              </ToggleButton>
            </ToggleButtonGroup>
            <Autocomplete
              size='small'
              options={ipOptions}
              value={ipOptions.find((o) => o.ip === ipFilter) ?? (ipFilter ? { ip: ipFilter, count: 0 } : null)}
              onChange={(_, option) => setIpFilter(option?.ip ?? null)}
              getOptionLabel={(o) => o.ip}
              isOptionEqualToValue={(a, b) => a.ip === b.ip}
              renderOption={(props, o) => (
                <li {...props} key={o.ip}>
                  <Box component='span' className='mono-text' sx={{ flex: 1 }}>
                    {o.ip}
                  </Box>
                  <Typography variant='caption' color='text.secondary'>
                    {o.count} {o.count === 1 ? 'alerta' : 'alertas'}
                  </Typography>
                </li>
              )}
              renderInput={(params) => <TextField {...params} placeholder='Filtrar por IP...' />}
              noOptionsText='No hay alertas con esa IP'
              sx={{ minWidth: { xs: '100%', sm: 210 } }}
            />
            <TextField
              size='small'
              placeholder='Filtrar alerta u origen...'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              sx={{ minWidth: { xs: '100%', sm: 210 } }}
            />
          </Box>
        </Box>

        <AlertHistoryTable
          items={filteredHistory}
          trustedIps={alertsStatus?.config.trustedIps || []}
          onFilterIp={setIpFilter}
        />
      </GlassCard>
    </Stack>
  )
}
