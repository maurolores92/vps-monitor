import { useCallback, useEffect, useState } from 'react'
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
  FormControlLabel,
  Grid,
  LinearProgress,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import RefreshIcon from '@mui/icons-material/Refresh'
import BugReportIcon from '@mui/icons-material/BugReport'
import PublicIcon from '@mui/icons-material/Public'
import SecurityIcon from '@mui/icons-material/Security'
import WarningAmberIcon from '@mui/icons-material/WarningAmber'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import { useTelemetry } from '../context/TelemetryContext'
import { monitorApi } from '../services/monitorApi'
import type {
  RemoteCountrySummaryItem,
  RemoteIpSummaryItem,
  RemoteSecurityLogItem,
  RemoteSecurityLogsResponse,
  RemoteSecurityStatus,
  MonitoredProject,
} from '../types/monitor'
import { GlassCard } from './hud/GlassCard'
import { AnimatedNumber } from './hud/OrbitalGauge'
import { WorldThreatMap } from './WorldThreatMap'

/** Ruta con el dominio (en el borde el mismo path puede ir a cualquier sitio). */
function formatRoute(row: { method?: string | null; path?: string | null; host?: string | null }): string {
  const route = `${row.host ? row.host : ''}${row.path || (row.host ? '' : '—')}`
  return `${row.method || ''} ${route}`.trim()
}

function toFlagEmoji(countryCode?: string | null): string {
  const code = String(countryCode || '').trim().toUpperCase()
  if (code === 'LOCAL') return '🏠'
  if (!/^[A-Z]{2}$/.test(code)) return '🌐'
  return String.fromCodePoint(...code.split('').map((c) => 127397 + c.charCodeAt(0)))
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('es-AR', {
      dateStyle: 'short',
      timeStyle: 'medium',
    })
  } catch {
    return iso
  }
}

function parseDetails(raw?: string | null): { message?: string; stack?: string; raw?: string } | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null) {
      return {
        message: typeof parsed.message === 'string' ? parsed.message : JSON.stringify(parsed.message ?? parsed),
        stack: typeof parsed.stack === 'string' ? parsed.stack : undefined,
        raw: JSON.stringify(parsed, null, 2),
      }
    }
    return { raw: String(raw) }
  } catch {
    return { raw: String(raw) }
  }
}

function SingleLineText({
  text,
  tooltip,
  fontWeight,
  color,
  variant = 'body2',
  mono = false,
}: {
  text: string
  tooltip?: string
  fontWeight?: number
  color?: string
  variant?: 'body2' | 'caption'
  mono?: boolean
}) {
  const display = text || '—'
  const tip = tooltip ?? display
  return (
    <Tooltip title={tip} arrow placement='top-start' enterTouchDelay={0}>
      <Typography
        variant={variant}
        className={mono ? 'mono-text' : undefined}
        noWrap
        sx={{
          display: 'block',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontWeight,
          color,
        }}
      >
        {display}
      </Typography>
    </Tooltip>
  )
}

export function RemoteSecurityPage() {
  const { securityProjects } = useTelemetry()

  if (!securityProjects) return <LinearProgress />
  if (securityProjects.length === 0) {
    return (
      <Alert severity='info' sx={{ borderRadius: 2 }}>
        Todavía no hay proyectos conectados. Definí <code>MONITORED_PROJECTS</code> en el archivo <code>.env</code> del
        servidor o activá la lectura de Traefik con <code>EDGE_MONITOR_ENABLED=true</code>.
      </Alert>
    )
  }
  return <SecurityRadar projects={securityProjects} />
}

function SecurityRadar({ projects }: { projects: MonitoredProject[] }) {
  const theme = useTheme()
  const isMobile = useMediaQuery(theme.breakpoints.down('sm'))
  const [target, setTarget] = useState(projects[0].id)
  const meta = projects.find((p) => p.id === target) ?? projects[0]
  const trustedIps = useTelemetry().alertsStatus?.config.trustedIps || []

  const [statusInfo, setStatusInfo] = useState<RemoteSecurityStatus | null>(null)
  const [subTab, setSubTab] = useState<'errors' | 'ips' | 'logs'>('errors')
  const [onlyPublic, setOnlyPublic] = useState(true)
  const [hideIgnored, setHideIgnored] = useState(true)
  const [errorFilter, setErrorFilter] = useState<'ERRORS' | '5XX' | '4XX'>('ERRORS')
  const [search, setSearch] = useState('')
  const [countryFilter, setCountryFilter] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [copied, setCopied] = useState(false)

  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [logsResp, setLogsResp] = useState<RemoteSecurityLogsResponse | null>(null)
  const [ips, setIps] = useState<RemoteIpSummaryItem[]>([])
  const [countries, setCountries] = useState<RemoteCountrySummaryItem[]>([])
  const [selectedDetail, setSelectedDetail] = useState<RemoteSecurityLogItem | null>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const st = await monitorApi.getRemoteSecurityStatus(target)
      setStatusInfo(st)
      if (!st.configured) {
        setLogsResp(null)
        setIps([])
        setCountries([])
        setLoading(false)
        return
      }

      const [logsData, ipData, countryData] = await Promise.all([
        monitorApi.getRemoteSecurityLogs(
          {
            page,
            pageSize,
            onlyPublic,
            statusGroup: subTab === 'errors' ? errorFilter : undefined,
            countryCode: countryFilter || undefined,
            search: search.trim() || undefined,
            excludeIgnored: hideIgnored ? 'true' : 'false',
          },
          target,
        ),
        monitorApi.getRemoteIpSummary(onlyPublic, target),
        monitorApi.getRemoteCountrySummary(onlyPublic, target),
      ])

      setLogsResp(logsData)
      setIps(ipData.data || [])
      setCountries(countryData.data || [])
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : `No se pudo conectar con ${meta.label}`)
    } finally {
      setLoading(false)
    }
  }, [countryFilter, errorFilter, hideIgnored, meta.label, onlyPublic, page, pageSize, search, subTab, target])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const summary = logsResp?.summary
  const logs = logsResp?.data || []
  const maxCountryEvents = countries.reduce((m, c) => Math.max(m, c.totalEvents || 0), 1)

  const handleSwitchTarget = (nextTarget: string) => {
    setTarget(nextTarget)
    setCountryFilter('')
    setSearch('')
    setPage(0)
  }

  return (
    <Stack spacing={2.5}>
      {/* Unified SOC Header + Target Switcher */}
      <GlassCard sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', lg: 'row' },
            justifyContent: 'space-between',
            alignItems: { xs: 'stretch', lg: 'center' },
            gap: 2,
          }}
        >
          <Box sx={{ minWidth: 0 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
              <Typography variant='h5' sx={{ fontSize: { xs: '1.2rem', sm: '1.45rem' }, fontWeight: 700 }}>
                Cyber-SOC &amp; Radar de Seguridad
              </Typography>
              <ToggleButtonGroup
                size='small'
                exclusive
                value={target}
                onChange={(_, val) => val && handleSwitchTarget(val)}
              >
                {projects.map((p) => (
                  <ToggleButton key={p.id} value={p.id}>
                    {p.label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Box>
            <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ mt: 0.5, display: 'block' }}>
              Objetivo activo: {statusInfo?.targetHost || meta.label}
            </Typography>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
            <FormControlLabel
              control={
                <Switch
                  size='small'
                  checked={onlyPublic}
                  onChange={(e) => {
                    setOnlyPublic(e.target.checked)
                    setPage(0)
                  }}
                />
              }
              label={<Typography variant='caption'>Solo IPs públicas</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  size='small'
                  checked={hideIgnored}
                  onChange={(e) => {
                    setHideIgnored(e.target.checked)
                    setPage(0)
                  }}
                />
              }
              label={<Typography variant='caption'>Omitir ruido 4xx</Typography>}
            />
            <Button
              size='small'
              variant='outlined'
              startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />}
              onClick={() => void loadData()}
              disabled={loading}
            >
              Actualizar
            </Button>
          </Box>
        </Box>
      </GlassCard>

      {target === 'edge' && statusInfo?.connection && statusInfo.connection.status !== 'connected' && (
        <Alert severity='warning' sx={{ borderRadius: 2 }}>
          <Typography variant='body2' sx={{ fontWeight: 700, mb: 0.5 }}>
            El access log de Traefik todavía no llega al monitor
          </Typography>
          <Typography variant='body2' sx={{ mb: 1 }}>
            {statusInfo.connection.lastError || 'Sin datos del proxy de Coolify.'}
          </Typography>
          <Typography variant='body2' component='div'>
            En Coolify → Servers → Proxy, agregá al <code>command</code> de Traefik:{' '}
            <code>--accesslog=true</code> · <code>--accesslog.format=json</code> ·{' '}
            <code>--accesslog.filters.statuscodes=400-599</code> ·{' '}
            <code>--accesslog.fields.headers.names.User-Agent=keep</code>
          </Typography>
        </Alert>
      )}

      {statusInfo && !statusInfo.configured ? (
        <GlassCard sx={{ p: 3.5 }}>
          <Typography variant='h6' gutterBottom sx={{ fontWeight: 700 }}>
            Conexión con Backend de {meta.label} no configurada
          </Typography>
          <Typography variant='body2' color='text.secondary' sx={{ mb: 2 }}>
            Para visualizar el mapa mundial de amenazas (con ipinfo.io) y errores 400/500 de {meta.label}, definí estas variables de entorno:
          </Typography>
          <Alert severity='info' sx={{ borderRadius: 2 }}>
            <Typography variant='body2' component='div'>
              <strong>En Monitor:</strong> <code>{meta.apiUrlEnvVar}=https://api.example.com/api</code> ·{' '}
              <code>{meta.monitorKeyEnvVar}=clave-secreta</code>
              <br />
              <strong>En Backend {meta.label}:</strong> <code>MONITOR_BRIDGE_KEY=clave-secreta</code> ·{' '}
              <code>IPINFO_TOKEN=tu-token</code> (opcional)
            </Typography>
          </Alert>
        </GlassCard>
      ) : (
        <>
          {errorMsg && <Alert severity='error'>{errorMsg}</Alert>}

          {/* KPI Strip */}
          {summary && (
            <Grid container spacing={{ xs: 1.5, sm: 2 }}>
              <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
                <GlassCard sx={{ p: 2, height: '100%' }}>
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>IPs PÚBLICAS (24H)</Typography>
                  <Typography variant='h4' color='primary.main' sx={{ mt: 0.4 }}>
                    <AnimatedNumber value={summary.uniquePublicIps24h} />
                  </Typography>
                </GlassCard>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
                <GlassCard sx={{ p: 2, height: '100%' }}>
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>PAÍSES (24H)</Typography>
                  <Typography variant='h4' color='info.main' sx={{ mt: 0.4 }}>
                    <AnimatedNumber value={summary.uniqueCountries24h} />
                  </Typography>
                </GlassCard>
              </Grid>
              <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
                <GlassCard severity={(summary.errors5xx24h ?? 0) > 0 ? 'critical' : 'normal'} sx={{ p: 2, height: '100%' }}>
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>ERRORES 500 (24H)</Typography>
                  <Typography variant='h4' color='error.main' sx={{ mt: 0.4 }}>
                    <AnimatedNumber value={summary.errors5xx24h ?? 0} />
                  </Typography>
                </GlassCard>
              </Grid>
              <Grid size={{ xs: 6, sm: 6, md: 2.4 }}>
                <GlassCard sx={{ p: 2, height: '100%' }}>
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>ERRORES 4XX (24H)</Typography>
                  <Typography variant='h4' color='warning.main' sx={{ mt: 0.4 }}>
                    <AnimatedNumber value={summary.errors4xx24h ?? 0} />
                  </Typography>
                </GlassCard>
              </Grid>
              <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
                <GlassCard severity={summary.failedLogins24h >= 5 ? 'warning' : 'normal'} sx={{ p: 2, height: '100%' }}>
                  <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700 }}>LOGINS FALLIDOS</Typography>
                  <Typography variant='h4' sx={{ mt: 0.4 }}>
                    <AnimatedNumber value={summary.failedLogins24h} />
                  </Typography>
                </GlassCard>
              </Grid>
            </Grid>
          )}

          {/* World Threat Radar Map */}
          <WorldThreatMap
            countries={countries}
            selectedCountryCode={countryFilter}
            onSelectCountry={(code) => {
              setCountryFilter(code)
              if (code) setSubTab('logs')
              setPage(0)
            }}
            targetLabel={meta.label}
          />

          {/* Tabs & Forensic Tables */}
          <GlassCard sx={{ p: 0 }}>
            <Box
              sx={{
                borderBottom: '1px solid rgba(255,255,255,0.06)',
                px: { xs: 1.5, sm: 2 },
                py: { xs: 1, md: 0 },
                display: 'flex',
                flexDirection: { xs: 'column', md: 'row' },
                justifyContent: 'space-between',
                alignItems: { xs: 'stretch', md: 'center' },
                gap: 1.5,
              }}
            >
              <Tabs
                value={subTab}
                onChange={(_, val) => {
                  setSubTab(val)
                  setPage(0)
                }}
                variant='scrollable'
                scrollButtons='auto'
                allowScrollButtonsMobile
              >
                <Tab icon={<BugReportIcon fontSize='small' />} iconPosition='start' value='errors' label='Errores 400 y 500' />
                <Tab icon={<PublicIcon fontSize='small' />} iconPosition='start' value='ips' label='IPs & Países' />
                <Tab icon={<SecurityIcon fontSize='small' />} iconPosition='start' value='logs' label='Todos los Ingresos' />
              </Tabs>

              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', pb: { xs: 0.5, md: 0 }, flexWrap: 'wrap' }}>
                {countryFilter && (
                  <Chip
                    size='small'
                    color='primary'
                    label={`País: ${toFlagEmoji(countryFilter)} ${countryFilter}`}
                    onDelete={() => {
                      setCountryFilter('')
                      setPage(0)
                    }}
                  />
                )}
                <TextField
                  size='small'
                  placeholder='Buscar IP, ruta, usuario...'
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setPage(0)
                  }}
                  sx={{ width: { xs: '100%', md: 230 } }}
                />
              </Box>
            </Box>

            {subTab === 'errors' && (
              <Box>
                <Box sx={{ px: { xs: 1.5, sm: 2 }, py: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                  {(['ERRORS', '5XX', '4XX'] as const).map((f) => (
                    <Chip
                      key={f}
                      clickable
                      color={errorFilter === f ? (f === '5XX' ? 'error' : f === '4XX' ? 'warning' : 'primary') : 'default'}
                      variant={errorFilter === f ? 'filled' : 'outlined'}
                      label={f === 'ERRORS' ? 'Todos 4xx y 5xx' : f === '5XX' ? 'Solo 500+' : 'Solo 400-499'}
                      onClick={() => {
                        setErrorFilter(f)
                        setPage(0)
                      }}
                    />
                  ))}
                  {hideIgnored && (logsResp?.hiddenIgnoredCount ?? 0) > 0 && (
                    <Chip
                      size='small'
                      variant='outlined'
                      label={`${logsResp?.hiddenIgnoredCount} omitidos (ruido)`}
                      sx={{ ml: { xs: 0, sm: 'auto' }, color: 'text.secondary' }}
                    />
                  )}
                </Box>

                <TableContainer>
                  <Table size='small' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ width: 155 }}>Fecha / Hora</TableCell>
                        <TableCell sx={{ width: 88 }}>HTTP</TableCell>
                        <TableCell sx={{ width: '26%' }}>Endpoint</TableCell>
                        <TableCell sx={{ width: '26%' }}>IP / Ubicación</TableCell>
                        <TableCell sx={{ width: '15%' }}>Usuario</TableCell>
                        <TableCell sx={{ width: '20%' }}>Detalle</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {logs.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={6} align='center' sx={{ py: 4 }}>
                            <Typography variant='body2' color='text.secondary'>
                              Sin errores registrados para este filtro.
                            </Typography>
                          </TableCell>
                        </TableRow>
                      ) : (
                        logs.map((row) => {
                          const parsed = parseDetails(row.details)
                          const is5xx = (row.statusCode || 0) >= 500
                          const locParts = [row.city, row.countryName, row.ispOrg].filter(Boolean)
                          const ipLocationText = `${toFlagEmoji(row.countryCode)} ${row.ipAddress}${locParts.length > 0 ? ` · ${locParts.join(' · ')}` : ''}`
                          return (
                            <TableRow key={row.id} hover onClick={() => setSelectedDetail(row)} sx={{ cursor: 'pointer' }}>
                              <TableCell className='mono-text' sx={{ fontSize: '0.74rem' }}>{formatDateTime(row.createdAt)}</TableCell>
                              <TableCell>
                                <Chip
                                  size='small'
                                  color={is5xx ? 'error' : 'warning'}
                                  icon={is5xx ? <BugReportIcon /> : <WarningAmberIcon />}
                                  label={row.statusCode || row.eventType}
                                />
                              </TableCell>
                              <TableCell>
                                <SingleLineText text={formatRoute(row) || '—'} fontWeight={600} mono />
                              </TableCell>
                              <TableCell>
                                <SingleLineText text={ipLocationText} mono />
                              </TableCell>
                              <TableCell>
                                <SingleLineText text={row.usernameAttempted || 'Anónimo'} />
                              </TableCell>
                              <TableCell>
                                <SingleLineText text={parsed?.message || parsed?.raw || '—'} variant='caption' color='text.secondary' />
                              </TableCell>
                            </TableRow>
                          )
                        })
                      )}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component='div'
                  count={logsResp?.total || 0}
                  page={page}
                  rowsPerPage={pageSize}
                  onPageChange={(_, p) => setPage(p)}
                  onRowsPerPageChange={(e) => {
                    setPageSize(Number(e.target.value))
                    setPage(0)
                  }}
                  rowsPerPageOptions={[15, 25, 50]}
                />
              </Box>
            )}

            {subTab === 'ips' && (
              <Grid container spacing={2} sx={{ p: { xs: 1.5, sm: 2 } }}>
                <Grid size={{ xs: 12, lg: 5 }}>
                  <Typography variant='subtitle2' sx={{ mb: 1.5 }}>Países de Origen (ipinfo.io)</Typography>
                  <TableContainer>
                    <Table size='small'>
                      <TableHead>
                        <TableRow>
                          <TableCell>País</TableCell>
                          <TableCell align='right'>IPs</TableCell>
                          <TableCell align='right'>4xx/5xx</TableCell>
                          <TableCell>Actividad</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {countries.map((c) => (
                          <TableRow
                            key={c.countryCode}
                            hover
                            sx={{ cursor: 'pointer' }}
                            onClick={() => {
                              setCountryFilter(c.countryCode)
                              setSubTab('logs')
                              setPage(0)
                            }}
                          >
                            <TableCell>{`${toFlagEmoji(c.countryCode)} ${c.countryName || c.countryCode}`}</TableCell>
                            <TableCell align='right' className='mono-text'>{c.uniqueIps}</TableCell>
                            <TableCell align='right' className='mono-text'>
                              <Typography variant='caption' color={c.serverErrorCount > 0 ? 'error.main' : 'text.secondary'}>
                                {c.clientErrorCount}/{c.serverErrorCount}
                              </Typography>
                            </TableCell>
                            <TableCell sx={{ minWidth: 110 }}>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                                <LinearProgress
                                  variant='determinate'
                                  value={Math.min(100, ((c.totalEvents || 0) / maxCountryEvents) * 100)}
                                  sx={{ height: 5, borderRadius: 3, flex: 1 }}
                                />
                                <Typography className='mono-text' variant='caption'>{c.totalEvents}</Typography>
                              </Box>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>

                <Grid size={{ xs: 12, lg: 7 }}>
                  <Typography variant='subtitle2' sx={{ mb: 1.5 }}>Inteligencia de IPs e ISP</Typography>
                  <TableContainer>
                    <Table size='small'>
                      <TableHead>
                        <TableRow>
                          <TableCell>IP / Riesgo</TableCell>
                          <TableCell>Ubicación / ISP</TableCell>
                          <TableCell align='right'>Login OK/Fail</TableCell>
                          <TableCell align='right'>4xx/5xx</TableCell>
                          <TableCell>Último</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {ips.map((ip) => {
                          const isTrusted = trustedIps.includes(ip.ipAddress)
                          const riskTag = isTrusted
                            ? null
                            : ip.loginFailedCount >= 5
                              ? 'BRUTE'
                              : ip.serverErrorCount > 0
                                ? '5XX'
                                : ip.clientErrorCount >= 10
                                  ? 'SCAN'
                                  : null
                          return (
                            <TableRow
                              key={ip.ipAddress}
                              hover
                              sx={{ cursor: 'pointer' }}
                              onClick={() => {
                                setSearch(ip.ipAddress)
                                setSubTab('logs')
                                setPage(0)
                              }}
                            >
                              <TableCell>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                  <Typography className='mono-text' variant='body2' sx={{ fontWeight: 600 }}>
                                    {ip.ipAddress}
                                  </Typography>
                                  {isTrusted && (
                                    <Chip size='small' color='success' label='CONFIANZA' sx={{ height: 18, fontSize: '0.62rem' }} />
                                  )}
                                  {riskTag && (
                                    <Chip
                                      size='small'
                                      color={riskTag === 'SCAN' ? 'warning' : 'error'}
                                      label={riskTag}
                                      sx={{ height: 18, fontSize: '0.62rem' }}
                                    />
                                  )}
                                </Box>
                              </TableCell>
                              <TableCell sx={{ maxWidth: 240 }}>
                                <SingleLineText
                                  text={`${toFlagEmoji(ip.countryCode)} ${[ip.city, ip.countryName, ip.ispOrg].filter(Boolean).join(' · ') || 'Sin datos'}`}
                                  variant='caption'
                                />
                              </TableCell>
                              <TableCell align='right' className='mono-text'>
                                {ip.loginSuccessCount}/
                                <Box component='span' sx={{ color: ip.loginFailedCount > 0 ? 'error.main' : 'inherit', fontWeight: 700 }}>
                                  {ip.loginFailedCount}
                                </Box>
                              </TableCell>
                              <TableCell align='right' className='mono-text'>
                                {ip.clientErrorCount}/
                                <Box component='span' sx={{ color: ip.serverErrorCount > 0 ? 'error.main' : 'inherit', fontWeight: 700 }}>
                                  {ip.serverErrorCount}
                                </Box>
                              </TableCell>
                              <TableCell className='mono-text' sx={{ fontSize: '0.72rem', whiteSpace: 'nowrap' }}>
                                {formatDateTime(ip.lastSeenAt)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Grid>
              </Grid>
            )}

            {subTab === 'logs' && (
              <Box>
                <TableContainer>
                  <Table size='small' sx={{ tableLayout: 'fixed', width: '100%' }}>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={{ width: 155 }}>Fecha</TableCell>
                        <TableCell sx={{ width: 195 }}>Evento / Origen</TableCell>
                        <TableCell sx={{ width: '25%' }}>IP / País / ISP</TableCell>
                        <TableCell sx={{ width: '26%' }}>Ruta</TableCell>
                        <TableCell sx={{ width: 72 }}>HTTP</TableCell>
                        <TableCell sx={{ width: '15%' }}>Usuario</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {logs.map((row) => {
                        const locParts = [row.city, row.countryName, row.ispOrg].filter(Boolean)
                        return (
                          <TableRow key={row.id} hover onClick={() => setSelectedDetail(row)} sx={{ cursor: 'pointer' }}>
                            <TableCell className='mono-text' sx={{ fontSize: '0.74rem' }}>{formatDateTime(row.createdAt)}</TableCell>
                            <TableCell>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                                <Chip size='small' label={row.eventType} sx={{ flexShrink: 0 }} />
                                <SingleLineText variant='caption' color='text.secondary' text={row.source} />
                              </Box>
                            </TableCell>
                            <TableCell>
                              <SingleLineText
                                text={`${toFlagEmoji(row.countryCode)} ${row.ipAddress}${locParts.length > 0 ? ` · ${locParts.join(' · ')}` : ''}`}
                                mono
                              />
                            </TableCell>
                            <TableCell>
                              <SingleLineText text={formatRoute(row) || '—'} fontWeight={600} mono />
                            </TableCell>
                            <TableCell className='mono-text'>{row.statusCode ?? '—'}</TableCell>
                            <TableCell>
                              <SingleLineText text={row.usernameAttempted || '—'} />
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
                <TablePagination
                  component='div'
                  count={logsResp?.total || 0}
                  page={page}
                  rowsPerPage={pageSize}
                  onPageChange={(_, p) => setPage(p)}
                  onRowsPerPageChange={(e) => {
                    setPageSize(Number(e.target.value))
                    setPage(0)
                  }}
                  rowsPerPageOptions={[15, 25, 50]}
                />
              </Box>
            )}
          </GlassCard>
        </>
      )}

      {/* Forensic Event Inspector Dialog */}
      <Dialog open={Boolean(selectedDetail)} onClose={() => setSelectedDetail(null)} maxWidth='md' fullWidth fullScreen={isMobile}>
        <DialogTitle>
          Inspector Forense · Evento #{selectedDetail?.id} ({selectedDetail?.eventType})
        </DialogTitle>
        <DialogContent dividers>
          {selectedDetail && (
            <Stack spacing={1.5}>
              <Typography variant='body2'>
                <strong>Fecha:</strong> <span className='mono-text'>{formatDateTime(selectedDetail.createdAt)}</span> ·{' '}
                <strong>HTTP:</strong> <span className='mono-text'>{selectedDetail.statusCode ?? '—'}</span>
              </Typography>
              <Typography variant='body2'>
                <strong>Ruta:</strong> <span className='mono-text'>{formatRoute(selectedDetail) || '—'}</span>
              </Typography>
              <Typography variant='body2'>
                <strong>IP:</strong> <span className='mono-text'>{selectedDetail.ipAddress}</span> ·{' '}
                <strong>Ubicación:</strong> {[selectedDetail.city, selectedDetail.region, selectedDetail.countryName].filter(Boolean).join(', ') || '—'}
              </Typography>
              {selectedDetail.ispOrg && (
                <Typography variant='body2'>
                  <strong>ISP / Organización:</strong> {selectedDetail.ispOrg}
                </Typography>
              )}
              {selectedDetail.userAgent && (
                <Typography className='mono-text' variant='caption' color='text.secondary'>
                  <strong>User-Agent:</strong> {selectedDetail.userAgent}
                </Typography>
              )}
              {selectedDetail.details && (
                <Box
                  component='pre'
                  sx={{
                    p: 2,
                    bgcolor: 'rgba(3, 6, 15, 0.9)',
                    border: '1px solid rgba(var(--noc-accent-rgb), 0.22)',
                    borderRadius: 2,
                    overflow: 'auto',
                    fontSize: '0.78rem',
                    maxHeight: 320,
                    m: 0,
                  }}
                >
                  {parseDetails(selectedDetail.details)?.stack ||
                    parseDetails(selectedDetail.details)?.raw ||
                    selectedDetail.details}
                </Box>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {selectedDetail && (
            <Button
              startIcon={<ContentCopyIcon />}
              onClick={() => {
                void navigator.clipboard.writeText(JSON.stringify(selectedDetail, null, 2)).catch(() => {})
                setCopied(true)
                setTimeout(() => setCopied(false), 1800)
              }}
            >
              {copied ? 'JSON Copiado!' : 'Copiar JSON'}
            </Button>
          )}
          <Button onClick={() => setSelectedDetail(null)}>Cerrar</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
