import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import RefreshIcon from '@mui/icons-material/Refresh'
import SecurityIcon from '@mui/icons-material/Security'
import StorageIcon from '@mui/icons-material/Storage'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import { monitorApi } from '../services/monitorApi'
import type {
  DatabasesStatusResponse,
  DbSessionItem,
  ProjectDatabaseOverview,
} from '../types/monitor'
import { formatContainerImage, formatMbOrGb, getUsageColor } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { OrbitalGauge } from './hud/OrbitalGauge'

interface Props {
  liveData: DatabasesStatusResponse | null
  onDataChange: (next: DatabasesStatusResponse) => void
}

export function DatabasesPage({ liveData, onDataChange }: Props) {
  const [data, setData] = useState<DatabasesStatusResponse | null>(liveData)
  const [selectedProject, setSelectedProject] = useState<string | null>(null)
  const [sessionFilter, setSessionFilter] = useState<'ALL' | 'ACTIVE' | 'WAITING' | 'PUBLIC'>('ALL')
  const [inspectedQuery, setInspectedQuery] = useState<DbSessionItem | null>(null)
  const [copied, setCopied] = useState(false)
  const [loading, setLoading] = useState(!liveData)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!liveData) return
    setData(liveData)
    setLoading(false)
  }, [liveData])

  const loadDatabases = useCallback(
    async (refresh = false) => {
      if (refresh) setRefreshing(true)
      else setLoading(true)
      setError(null)
      try {
        const res = await monitorApi.getDatabasesStatus(refresh)
        setData(res)
        onDataChange(res)
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'No se pudieron consultar las bases de datos')
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [onDataChange],
  )

  useEffect(() => {
    void loadDatabases(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const projects = data?.projects || []
  const focusedProject: ProjectDatabaseOverview | null =
    projects.find((p) => p.project === selectedProject) ||
    projects.find((p) => p.sqlMetrics !== null) ||
    projects[0] ||
    null

  const anySqlConfigured = projects.some((p) => p.sqlMetrics !== null)

  const filteredSessions = useMemo(() => {
    const sessions = focusedProject?.sqlMetrics?.sessions || []
    return sessions.filter((s) => {
      if (sessionFilter === 'ACTIVE') return s.state === 'active'
      if (sessionFilter === 'WAITING') return Boolean(s.waitEventType)
      if (sessionFilter === 'PUBLIC') return s.isPublicIp
      return true
    })
  }, [focusedProject, sessionFilter])

  const handleCopySql = async (sql: string) => {
    try {
      await navigator.clipboard.writeText(sql)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Ignore clipboard failures
    }
  }

  if (loading) {
    return (
      <Box sx={{ py: 8, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    )
  }

  return (
    <Stack spacing={2.5}>
      <Box
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', sm: 'center' },
          gap: 2,
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant='h5' sx={{ fontSize: { xs: '1.25rem', sm: '1.5rem' }, fontWeight: 700 }}>
            Telemetría PostgreSQL por Proyecto
          </Typography>
          <Typography variant='body2' color='text.secondary'>
            Pool de conexiones orbital, latencia SQL en vivo, escudo contra IPs públicas y auditoría de queries.
          </Typography>
        </Box>
        <Button
          variant='outlined'
          startIcon={refreshing ? <CircularProgress size={16} /> : <RefreshIcon />}
          onClick={() => void loadDatabases(true)}
          disabled={refreshing}
          sx={{ width: { xs: '100%', sm: 'auto' }, flexShrink: 0 }}
        >
          Actualizar SQL &amp; Estado
        </Button>
      </Box>

      {error && <Alert severity='error'>{error}</Alert>}

      {!anySqlConfigured && (
        <Alert severity='info' sx={{ borderRadius: 2.5 }}>
          Mostrando métricas de contenedores PostgreSQL por proyecto. Para inspeccionar además{' '}
          <strong>conexiones activas, IPs públicas conectadas y queries en vivo (`pg_stat_activity`)</strong>{' '}
          definí en Coolify / <code>.env</code> las URLs de solo lectura:{' '}
          <code>DB_MONITORS</code> o <code>&lt;PROYECTO&gt;_DB_URL</code>.
        </Alert>
      )}

      {projects.length === 0 ? (
        <GlassCard sx={{ py: 5, px: 3, textAlign: 'center' }}>
          <Typography variant='body2' color='text.secondary'>
            No se detectaron contenedores ni instancias PostgreSQL todavía.
          </Typography>
        </GlassCard>
      ) : (
        <Grid container spacing={2.25}>
          {projects.map((item) => {
            const sql = item.sqlMetrics
            const cont = item.container
            const displayImage = formatContainerImage(cont?.image)
            const isSelected = focusedProject?.project === item.project
            const hasPublicRisk = Boolean(sql && sql.publicConnections > 0)
            const isDown = Boolean(sql && !sql.reachable)
            const connPct =
              sql && sql.maxConnections > 0
                ? Math.min(100, (sql.totalConnections / sql.maxConnections) * 100)
                : 0

            return (
              <Grid size={{ xs: 12, sm: 6, lg: 4 }} key={item.project}>
                <GlassCard
                  interactive
                  severity={hasPublicRisk || isDown ? 'critical' : 'normal'}
                  onClick={() => setSelectedProject(item.project)}
                  sx={{
                    height: '100%',
                    p: 2.25,
                    borderColor: isSelected ? 'primary.main' : undefined,
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                      {hasPublicRisk || isDown ? (
                        <WarningAmberIcon color='error' className='noc-beacon-blink' />
                      ) : (
                        <StorageIcon color='primary' />
                      )}
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant='h6' noWrap sx={{ fontWeight: 700 }}>
                          {item.project}
                        </Typography>
                        <Typography className='mono-text' variant='caption' color='text.secondary' noWrap sx={{ display: 'block' }}>
                          {cont ? [cont.name, displayImage].filter(Boolean).join(' · ') : sql?.targetHost || 'PostgreSQL'}
                        </Typography>
                      </Box>
                    </Box>
                    {sql ? (
                      <Chip
                        size='small'
                        color={!sql.reachable || sql.publicConnections > 0 ? 'error' : 'success'}
                        label={
                          !sql.reachable
                            ? 'SQL Caída'
                            : sql.publicConnections > 0
                              ? `${sql.publicConnections} IP Pública!`
                              : 'Red Privada'
                        }
                      />
                    ) : cont ? (
                      <Chip
                        size='small'
                        color={cont.state === 'running' ? 'success' : 'error'}
                        label={cont.state}
                      />
                    ) : null}
                  </Box>

                  <Divider sx={{ mb: 1.75 }} />

                  <Stack spacing={1.5}>
                    {sql && sql.reachable ? (
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                        <OrbitalGauge
                          value={connPct}
                          size={96}
                          strokeWidth={8}
                          label='POOL'
                          displayValue={`${sql.totalConnections}/${sql.maxConnections}`}
                          showTicks={false}
                        />
                        <Grid container spacing={0.75} sx={{ flex: 1 }}>
                          <Grid size={{ xs: 6 }}>
                            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>Activas</Typography>
                            <Typography className='mono-text' variant='body2' color='primary.main' sx={{ fontWeight: 700 }}>
                              {sql.activeConnections}
                            </Typography>
                          </Grid>
                          <Grid size={{ xs: 6 }}>
                            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>Latencia</Typography>
                            <Typography className='mono-text' variant='body2' sx={{ fontWeight: 700 }}>
                              {sql.latencyMs ?? 0}ms
                            </Typography>
                          </Grid>
                          <Grid size={{ xs: 6 }}>
                            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>Tamaño BD</Typography>
                            <Typography className='mono-text' variant='body2' sx={{ fontWeight: 700 }}>
                              {formatMbOrGb(sql.totalSizeMb)}
                            </Typography>
                          </Grid>
                          <Grid size={{ xs: 6 }}>
                            <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>Locks / Dead</Typography>
                            <Typography className='mono-text' variant='body2' color={sql.deadlocks > 0 ? 'error.main' : 'inherit'} sx={{ fontWeight: 700 }}>
                              {sql.waitingConnections} / {sql.deadlocks}
                            </Typography>
                          </Grid>
                        </Grid>
                      </Box>
                    ) : sql && !sql.reachable ? (
                      <Alert severity='error' sx={{ py: 0.5 }}>
                        <strong>Error SQL:</strong> {sql.error}
                      </Alert>
                    ) : null}

                    {cont && (
                      <Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                          <Typography variant='caption' color='text.secondary'>Contenedor</Typography>
                          <Typography className='mono-text' variant='caption' sx={{ fontWeight: 700 }}>
                            {cont.cpuPercent.toFixed(1)}% CPU · {formatMbOrGb(cont.ramUsedMb)} · {cont.pids} PIDs
                          </Typography>
                        </Box>
                        <LinearProgress
                          variant='determinate'
                          value={Math.min(100, cont.ramPercent)}
                          color={getUsageColor(cont.ramPercent)}
                          sx={{ height: 5, borderRadius: 3 }}
                        />
                      </Box>
                    )}

                    {sql?.publicClientIps && sql.publicClientIps.length > 0 && (
                      <Alert severity='error' sx={{ py: 0.25 }}>
                        IPs públicas conectadas: <span className='mono-text'>{sql.publicClientIps.join(', ')}</span>
                      </Alert>
                    )}
                  </Stack>
                </GlassCard>
              </Grid>
            )
          })}
        </Grid>
      )}

      {focusedProject?.sqlMetrics && focusedProject.sqlMetrics.reachable && (
        <GlassCard sx={{ p: 0 }}>
          <Box
            sx={{
              p: { xs: 2, sm: 2.5 },
              borderBottom: '1px solid rgba(255,255,255,0.06)',
              display: 'flex',
              flexDirection: { xs: 'column', md: 'row' },
              justifyContent: 'space-between',
              alignItems: { xs: 'stretch', md: 'center' },
              gap: 1.5,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
              <SecurityIcon color={focusedProject.sqlMetrics.publicConnections > 0 ? 'error' : 'primary'} />
              <Box>
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                  Sesiones &amp; Queries en Vivo · {focusedProject.project}
                </Typography>
                <Typography className='mono-text' variant='caption' color='text.secondary'>
                  {focusedProject.sqlMetrics.targetHost} · Latencia {focusedProject.sqlMetrics.latencyMs}ms · Commits {focusedProject.sqlMetrics.commits.toLocaleString()} · Rollbacks {focusedProject.sqlMetrics.rollbacks.toLocaleString()}
                </Typography>
              </Box>
            </Box>

            <ToggleButtonGroup
              size='small'
              exclusive
              value={sessionFilter}
              onChange={(_, v) => v && setSessionFilter(v)}
            >
              <ToggleButton value='ALL'>Todas ({focusedProject.sqlMetrics.sessions.length})</ToggleButton>
              <ToggleButton value='ACTIVE'>Activas</ToggleButton>
              <ToggleButton value='WAITING'>Locks</ToggleButton>
              <ToggleButton value='PUBLIC'>IP Pública</ToggleButton>
            </ToggleButtonGroup>
          </Box>

          <TableContainer>
            <Table size='small'>
              <TableHead>
                <TableRow>
                  <TableCell>PID</TableCell>
                  <TableCell>IP Cliente</TableCell>
                  <TableCell>Base / Usuario</TableCell>
                  <TableCell>Aplicación</TableCell>
                  <TableCell>Estado</TableCell>
                  <TableCell align='right'>Duración</TableCell>
                  <TableCell>Query (clic para inspeccionar)</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredSessions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} align='center' sx={{ py: 4 }}>
                      <Typography variant='body2' color='text.secondary'>
                        Sin sesiones activas para este filtro.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredSessions.map((s) => (
                    <TableRow
                      key={`${s.pid}-${s.database}`}
                      hover
                      onClick={() => s.queryPreview && setInspectedQuery(s)}
                      sx={{ cursor: s.queryPreview ? 'pointer' : 'default' }}
                    >
                      <TableCell className='mono-text'>{s.pid}</TableCell>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Typography className='mono-text' variant='body2' sx={{ fontWeight: s.isPublicIp ? 700 : 400 }}>
                            {s.clientAddr || 'local'}
                          </Typography>
                          <Chip
                            size='small'
                            color={s.isPublicIp ? 'error' : 'default'}
                            variant={s.isPublicIp ? 'filled' : 'outlined'}
                            label={s.isPublicIp ? 'Pública' : 'Interna'}
                            sx={{ height: 20, fontSize: '0.68rem' }}
                          />
                        </Box>
                      </TableCell>
                      <TableCell>
                        {s.database} · {s.username}
                      </TableCell>
                      <TableCell>{s.applicationName || '—'}</TableCell>
                      <TableCell>
                        <Chip
                          size='small'
                          color={s.waitEventType ? 'warning' : s.state === 'active' ? 'success' : 'default'}
                          label={s.waitEventType ? `${s.state} (${s.waitEventType})` : s.state}
                        />
                      </TableCell>
                      <TableCell align='right' className='mono-text'>
                        <Typography className='mono-text' variant='body2' color={s.durationSec >= 5 ? 'warning.main' : 'inherit'} sx={{ fontWeight: s.durationSec >= 5 ? 700 : 400 }}
                        >
                          {s.durationSec.toFixed(1)}s
                        </Typography>
                      </TableCell>
                      <TableCell sx={{ maxWidth: 340 }}>
                        <Typography className='mono-text' variant='caption' noWrap title={s.queryPreview} sx={{ display: 'block' }}>
                          {s.queryPreview || '—'}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </GlassCard>
      )}

      {/* SQL Query Inspector Dialog */}
      <Dialog open={Boolean(inspectedQuery)} onClose={() => setInspectedQuery(null)} maxWidth='md' fullWidth>
        <DialogTitle>
          Inspector SQL · PID {inspectedQuery?.pid} ({inspectedQuery?.database})
        </DialogTitle>
        <DialogContent dividers>
          {inspectedQuery && (
            <Stack spacing={1.5}>
              <Typography variant='body2'>
                <strong>Cliente:</strong> <span className='mono-text'>{inspectedQuery.clientAddr || 'local'}</span> ·{' '}
                <strong>Usuario:</strong> {inspectedQuery.username} ·{' '}
                <strong>Duración:</strong> <span className='mono-text'>{inspectedQuery.durationSec.toFixed(2)}s</span>
              </Typography>
              <Box
                component='pre'
                sx={{
                  p: 2,
                  borderRadius: 2,
                  bgcolor: 'rgba(3, 6, 15, 0.9)',
                  border: '1px solid rgba(var(--noc-accent-rgb), 0.24)',
                  color: '#7dd3fc',
                  overflowX: 'auto',
                  fontSize: '0.82rem',
                  m: 0,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {inspectedQuery.queryPreview}
              </Box>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {inspectedQuery?.queryPreview && (
            <Button
              startIcon={<ContentCopyIcon />}
              onClick={() => void handleCopySql(inspectedQuery.queryPreview)}
            >
              {copied ? 'Copiado!' : 'Copiar SQL'}
            </Button>
          )}
          <Button onClick={() => setInspectedQuery(null)}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
