import { useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CardHeader,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  Grid,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive'
import SaveIcon from '@mui/icons-material/Save'
import SecurityIcon from '@mui/icons-material/Security'
import SpeedIcon from '@mui/icons-material/Speed'
import StorageIcon from '@mui/icons-material/Storage'
import { monitorApi } from '../services/monitorApi'
import { AdvancedSecurityRules } from './security/AdvancedSecurityRules'
import { TrustedIpsCard } from './security/TrustedIpsCard'
import type { AlertRulesConfig, AlertSeverity, AlertsStatus } from '../types/monitor'

interface Props {
  liveAlertsStatus: AlertsStatus | null
  onAlertsStatusChange: (next: AlertsStatus) => void
}

function getSeverityChip(severity: AlertSeverity) {
  switch (severity) {
    case 'critical':
      return { color: 'error' as const, label: 'Crítica' }
    case 'warning':
      return { color: 'warning' as const, label: 'Advertencia' }
    case 'resolved':
      return { color: 'success' as const, label: 'Resuelta' }
    default:
      return { color: 'info' as const, label: 'Info' }
  }
}

export function AlertRulesSection({ liveAlertsStatus, onAlertsStatusChange }: Props) {
  const [statusData, setStatusData] = useState<AlertsStatus | null>(liveAlertsStatus)
  const [form, setForm] = useState<AlertRulesConfig | null>(liveAlertsStatus?.config ?? null)
  const [allowedCountriesInput, setAllowedCountriesInput] = useState(
    (liveAlertsStatus?.config.allowedCountries || ['AR']).join(', '),
  )
  const [ignoredPathsInput, setIgnoredPathsInput] = useState(
    (liveAlertsStatus?.config.ignored4xxPaths || []).join(', '),
  )
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; message: string } | null>(null)

  useEffect(() => {
    if (!liveAlertsStatus) return
    setStatusData(liveAlertsStatus)
    setForm((prev) => prev ?? liveAlertsStatus.config)
  }, [liveAlertsStatus])

  useEffect(() => {
    let active = true
    monitorApi
      .getAlertsStatus()
      .then((res) => {
        if (!active) return
        setStatusData(res)
        setForm(res.config)
        setAllowedCountriesInput((res.config.allowedCountries || ['AR']).join(', '))
        setIgnoredPathsInput((res.config.ignored4xxPaths || []).join(', '))
        onAlertsStatusChange(res)
      })
      .catch((err: unknown) => {
        if (active) {
          setFeedback({
            severity: 'error',
            message: err instanceof Error ? err.message : 'No se pudieron cargar las reglas de alertas',
          })
        }
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSave = async () => {
    if (!form) return
    setSaving(true)
    setFeedback(null)
    try {
      const allowedCountries = allowedCountriesInput
        .split(/[,\s;]+/)
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{2}$/.test(c))

      const ignored4xxPaths = ignoredPathsInput
        .split(/[,\n;]+/)
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean)

      const res = await monitorApi.saveAlertsConfig({
        ...form,
        allowedCountries: allowedCountries.length > 0 ? allowedCountries : ['AR'],
        ignored4xxPaths,
      })

      setForm(res.config)
      setAllowedCountriesInput(res.config.allowedCountries.join(', '))
      setIgnoredPathsInput((res.config.ignored4xxPaths || []).join(', '))
      if (statusData) {
        const next: AlertsStatus = { ...statusData, config: res.config }
        setStatusData(next)
        onAlertsStatusChange(next)
      }
      setFeedback({
        severity: 'success',
        message: 'Reglas de alertas automáticas guardadas correctamente.',
      })
    } catch (err: unknown) {
      setFeedback({
        severity: 'error',
        message: err instanceof Error ? err.message : 'No se pudieron guardar las reglas de alertas',
      })
    } finally {
      setSaving(false)
    }
  }

  if (!form) {
    return (
      <Card>
        <CardContent sx={{ py: 4, display: 'flex', justifyContent: 'center' }}>
          <CircularProgress size={28} />
        </CardContent>
      </Card>
    )
  }

  const history = statusData?.history || []

  return (
    <Stack spacing={3}>
      <Card>
        <CardHeader
          avatar={<NotificationsActiveIcon color='primary' />}
          title='Reglas de Alertas Automáticas'
          subheader='Todas las alertas se evalúan en el servidor y se envían al grupo de WhatsApp configurado'
          action={
            <FormControlLabel
              control={
                <Switch
                  checked={form.enabled}
                  onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                />
              }
              label={form.enabled ? 'Motor activo' : 'Motor pausado'}
            />
          }
        />
        <Divider />
        <CardContent>
          <Stack spacing={3}>
            {feedback && (
              <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
                {feedback.message}
              </Alert>
            )}

            <Grid container spacing={3}>
              <Grid size={{ xs: 12, md: 6 }}>
                <Card variant='outlined' sx={{ height: '100%' }}>
                  <CardHeader
                    avatar={<SecurityIcon color='warning' />}
                    title='Seguridad de los proyectos conectados'
                    titleTypographyProps={{ variant: 'subtitle1', fontWeight: 700 }}
                  />
                  <Divider />
                  <CardContent>
                    <Stack spacing={2}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, flexWrap: 'wrap', gap: 1.5 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.bruteForceEnabled}
                              onChange={(e) => setForm({ ...form, bruteForceEnabled: e.target.checked })}
                            />
                          }
                          label='Fuerza bruta (logins fallidos en 5 min)'
                        />
                        <TextField
                          size='small'
                          type='number'
                          label='Mín. fallos/5m'
                          value={form.bruteForceThreshold}
                          onChange={(e) =>
                            setForm({ ...form, bruteForceThreshold: Number(e.target.value) })
                          }
                          sx={{ width: { xs: '100%', sm: 120 } }}
                        />
                      </Box>

                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.unusualCountryEnabled}
                              onChange={(e) =>
                                setForm({ ...form, unusualCountryEnabled: e.target.checked })
                              }
                            />
                          }
                          label='Acceso desde país inusual (fuera de lista permitida)'
                        />
                        <TextField
                          size='small'
                          label='Países permitidos (ISO-2 separados por coma)'
                          value={allowedCountriesInput}
                          onChange={(e) => setAllowedCountriesInput(e.target.value)}
                          helperText='Ej: AR  o  AR, UY, CL'
                          fullWidth
                        />
                      </Box>

                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: { xs: 'stretch', sm: 'center' }, flexWrap: 'wrap', gap: 1.5 }}>
                          <FormControlLabel
                            control={
                              <Switch
                                checked={form.scan4xxEnabled}
                                onChange={(e) => setForm({ ...form, scan4xxEnabled: e.target.checked })}
                              />
                            }
                            label='Escaneo de rutas / bots (ráfaga 4xx en 5 min)'
                          />
                          <TextField
                            size='small'
                            type='number'
                            label='Mín. 4xx/5m'
                            value={form.scan4xxThreshold}
                            onChange={(e) =>
                              setForm({ ...form, scan4xxThreshold: Number(e.target.value) })
                            }
                            sx={{ width: { xs: '100%', sm: 120 } }}
                          />
                        </Box>
                        <FormControlLabel
                          control={
                            <Switch
                              size='small'
                              checked={form.scan4xxIgnore400}
                              onChange={(e) =>
                                setForm({ ...form, scan4xxIgnore400: e.target.checked })
                              }
                            />
                          }
                          label='Ignorar HTTP 400 de validación (alertar solo 401/403/404/429)'
                          sx={{ pl: 2, '& .MuiFormControlLabel-label': { fontSize: '0.82rem', color: 'text.secondary' } }}
                        />
                        <TextField
                          size='small'
                          label='Rutas / extensiones 4xx ignoradas (alertas y vista por defecto)'
                          value={ignoredPathsInput}
                          onChange={(e) => setIgnoredPathsInput(e.target.value)}
                          helperText='Separadas por coma. Ruta exacta (/ o /api/auth/me), prefijo terminado en / (/api/images/) o extensión (.png).'
                          fullWidth
                        />
                      </Box>

                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.errors5xxEnabled}
                            onChange={(e) => setForm({ ...form, errors5xxEnabled: e.target.checked })}
                          />
                        }
                        label='Errores críticos HTTP 500+ nuevos en producción'
                      />

                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.apiDownEnabled}
                            onChange={(e) => setForm({ ...form, apiDownEnabled: e.target.checked })}
                          />
                        }
                        label='Caída o timeout de Backend API (+ aviso de recuperación)'
                      />
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>

              <Grid size={{ xs: 12, md: 6 }}>
                <Card variant='outlined' sx={{ height: '100%' }}>
                  <CardHeader
                    avatar={<SpeedIcon color='info' />}
                    title='Infraestructura & Anti-Spam (VPS / Docker)'
                    titleTypographyProps={{ variant: 'subtitle1', fontWeight: 700 }}
                  />
                  <Divider />
                  <CardContent>
                    <Stack spacing={2}>
                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.containerDownEnabled}
                            onChange={(e) =>
                              setForm({ ...form, containerDownEnabled: e.target.checked })
                            }
                          />
                        }
                        label='Contenedor caído o Unhealthy (+ aviso de recuperación)'
                      />

                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.resourceUsageEnabled}
                            onChange={(e) =>
                              setForm({ ...form, resourceUsageEnabled: e.target.checked })
                            }
                          />
                        }
                        label='Consumo sostenido de CPU / RAM del VPS'
                      />

                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.containerRestartEnabled ?? true}
                            onChange={(e) =>
                              setForm({ ...form, containerRestartEnabled: e.target.checked })
                            }
                          />
                        }
                        label='Reinicio inesperado (crash/OOM) o contenedor eliminado sin reemplazo'
                      />

                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.diskUsageEnabled ?? true}
                              onChange={(e) => setForm({ ...form, diskUsageEnabled: e.target.checked })}
                            />
                          }
                          label='Disco del VPS casi lleno'
                        />
                        <TextField
                          size='small'
                          type='number'
                          label='Umbral disco %'
                          value={form.diskThresholdPercent ?? 85}
                          onChange={(e) =>
                            setForm({ ...form, diskThresholdPercent: Number(e.target.value) })
                          }
                          sx={{ width: { xs: '100%', sm: 130 } }}
                        />
                      </Box>

                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.domainChecksEnabled ?? true}
                              onChange={(e) => setForm({ ...form, domainChecksEnabled: e.target.checked })}
                            />
                          }
                          label='Sitios caídos (HTTPS) y certificados SSL por vencer'
                        />
                        <TextField
                          size='small'
                          type='number'
                          label='Aviso SSL (días)'
                          value={form.certExpiryDays ?? 14}
                          onChange={(e) =>
                            setForm({ ...form, certExpiryDays: Number(e.target.value) })
                          }
                          sx={{ width: { xs: '100%', sm: 130 } }}
                        />
                      </Box>

                      <FormControlLabel
                        control={
                          <Switch
                            checked={form.monitorLoginAlertsEnabled ?? true}
                            onChange={(e) =>
                              setForm({ ...form, monitorLoginAlertsEnabled: e.target.checked })
                            }
                          />
                        }
                        label='Logins fallidos / ingreso desde IP nueva a este Monitor'
                      />

                      <Grid container spacing={2}>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            size='small'
                            type='number'
                            label='Umbral CPU %'
                            value={form.cpuThresholdPercent}
                            onChange={(e) =>
                              setForm({ ...form, cpuThresholdPercent: Number(e.target.value) })
                            }
                            fullWidth
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            size='small'
                            type='number'
                            label='Umbral RAM %'
                            value={form.ramThresholdPercent}
                            onChange={(e) =>
                              setForm({ ...form, ramThresholdPercent: Number(e.target.value) })
                            }
                            fullWidth
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <TextField
                            size='small'
                            type='number'
                            label='Sostenido (seg)'
                            value={form.sustainedSeconds}
                            onChange={(e) =>
                              setForm({ ...form, sustainedSeconds: Number(e.target.value) })
                            }
                            fullWidth
                          />
                        </Grid>
                      </Grid>

                      <Divider />

                      <Grid container spacing={2}>
                        <Grid size={{ xs: 12, sm: 6 }}>
                          <TextField
                            size='small'
                            type='number'
                            label='Cooldown anti-spam (min)'
                            value={form.cooldownMinutes}
                            onChange={(e) =>
                              setForm({ ...form, cooldownMinutes: Number(e.target.value) })
                            }
                            helperText='Espera antes de repetir la misma alerta'
                            fullWidth
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 6 }}>
                          <TextField
                            size='small'
                            type='number'
                            label='Chequeo seguridad (seg)'
                            value={form.securityPollIntervalSeconds}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                securityPollIntervalSeconds: Number(e.target.value),
                              })
                            }
                            helperText='Frecuencia de consulta a proyectos y bases de datos'
                            fullWidth
                          />
                        </Grid>
                      </Grid>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>

              <Grid size={{ xs: 12 }}>
                <Card variant='outlined'>
                  <CardHeader
                    avatar={<StorageIcon color='error' />}
                    title='Bases de Datos PostgreSQL por Proyecto'
                    titleTypographyProps={{ variant: 'subtitle1', fontWeight: 700 }}
                  />
                  <Divider />
                  <CardContent>
                    <Grid container spacing={2} sx={{ alignItems: 'center' }}>
                      <Grid size={{ xs: 12, md: 4 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.dbPublicConnEnabled}
                              onChange={(e) =>
                                setForm({ ...form, dbPublicConnEnabled: e.target.checked })
                              }
                            />
                          }
                          label='Alerta crítica por conexión desde IP pública'
                        />
                      </Grid>
                      <Grid size={{ xs: 12, md: 4 }}>
                        <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
                          <FormControlLabel
                            control={
                              <Switch
                                checked={form.dbHighConnectionsEnabled}
                                onChange={(e) =>
                                  setForm({
                                    ...form,
                                    dbHighConnectionsEnabled: e.target.checked,
                                  })
                                }
                              />
                            }
                            label='Pico conexiones activas'
                          />
                          <TextField
                            size='small'
                            type='number'
                            label='Máx.'
                            value={form.dbConnectionsThreshold}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                dbConnectionsThreshold: Number(e.target.value),
                              })
                            }
                            sx={{ width: { xs: '100%', sm: 95 } }}
                          />
                        </Box>
                      </Grid>
                      <Grid size={{ xs: 12, md: 4 }}>
                        <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
                          <FormControlLabel
                            control={
                              <Switch
                                checked={form.dbSlowQueryEnabled}
                                onChange={(e) =>
                                  setForm({ ...form, dbSlowQueryEnabled: e.target.checked })
                                }
                              />
                            }
                            label='Query lenta/bloqueada'
                          />
                          <TextField
                            size='small'
                            type='number'
                            label='Seg.'
                            value={form.dbSlowQuerySeconds}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                dbSlowQuerySeconds: Number(e.target.value),
                              })
                            }
                            sx={{ width: { xs: '100%', sm: 90 } }}
                          />
                        </Box>
                      </Grid>
                      <Grid size={{ xs: 12 }}>
                        <FormControlLabel
                          control={
                            <Switch
                              checked={form.dbIntegrityEnabled ?? true}
                              onChange={(e) =>
                                setForm({ ...form, dbIntegrityEnabled: e.target.checked })
                              }
                            />
                          }
                          label='Usuarios/roles nuevos o SUPERUSER otorgado en PostgreSQL + deadlocks'
                        />
                      </Grid>
                    </Grid>
                  </CardContent>
                </Card>
              </Grid>
              <Grid size={{ xs: 12 }}>
                <TrustedIpsCard form={form} onChange={setForm} />
              </Grid>
              <Grid size={{ xs: 12 }}>
                <AdvancedSecurityRules form={form} onChange={setForm} />
              </Grid>
            </Grid>

            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
              <Typography variant='caption' color='text.secondary'>
                {form.updatedAt
                  ? `Reglas actualizadas: ${new Date(form.updatedAt).toLocaleString('es-AR')}`
                  : 'Usando configuración predeterminada (todas activas)'}
              </Typography>
              <Button
                variant='contained'
                startIcon={saving ? <CircularProgress size={16} color='inherit' /> : <SaveIcon />}
                onClick={handleSave}
                disabled={saving}
                sx={{ width: { xs: '100%', sm: 'auto' } }}
              >
                Guardar reglas de alertas
              </Button>
            </Box>
          </Stack>
        </CardContent>
      </Card>

      <Card>
        <CardHeader
          title='Historial reciente de alertas disparadas'
          subheader='Últimos eventos evaluados por el motor (máximo 60 en memoria)'
        />
        <Divider />
        <CardContent sx={{ p: 0 }}>
          <Box sx={{ display: { xs: 'block', md: 'none' }, p: 1.5 }}>
            {history.length === 0 ? (
              <Typography variant='body2' color='text.secondary' align='center' sx={{ py: 3 }}>
                Todavía no se dispararon alertas desde el último inicio.
              </Typography>
            ) : (
              <Stack spacing={1.25}>
                {history.map((item) => {
                  const sev = getSeverityChip(item.severity)
                  return (
                    <Card key={item.id} variant='outlined'>
                      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.75, flexWrap: 'wrap' }}>
                          <Box sx={{ display: 'flex', gap: 0.75, alignItems: 'center' }}>
                            <Chip size='small' color={sev.color} label={sev.label} />
                            <Chip size='small' variant='outlined' label={item.source} />
                          </Box>
                          <Chip
                            size='small'
                            variant='outlined'
                            color={item.sentViaWhatsapp ? 'success' : 'default'}
                            label={item.sentViaWhatsapp ? 'WhatsApp OK' : item.whatsappError ? 'Error WA' : item.whatsappSuppressedReason ? 'Filtrada' : 'Solo log'}
                            title={item.whatsappError || item.whatsappSuppressedReason || undefined}
                          />
                        </Box>
                        <Typography variant='subtitle2' sx={{ fontWeight: 700 }}>
                          {item.title}
                        </Typography>
                        <Typography variant='caption' color='text.secondary' sx={{ whiteSpace: 'pre-line', display: 'block', my: 0.5 }}>
                          {item.message}
                        </Typography>
                        <Typography variant='caption' color='text.secondary'>
                          {new Date(item.createdAt).toLocaleString('es-AR')}
                        </Typography>
                      </CardContent>
                    </Card>
                  )
                })}
              </Stack>
            )}
          </Box>

          <TableContainer sx={{ display: { xs: 'none', md: 'block' } }}>
            <Table size='small'>
              <TableHead>
                <TableRow>
                  <TableCell>Fecha / Hora</TableCell>
                  <TableCell>Severidad</TableCell>
                  <TableCell>Origen</TableCell>
                  <TableCell>Alerta</TableCell>
                  <TableCell>WhatsApp</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {history.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} align='center' sx={{ py: 3 }}>
                      <Typography variant='body2' color='text.secondary'>
                        Todavía no se dispararon alertas desde el último inicio.
                      </Typography>
                    </TableCell>
                  </TableRow>
                ) : (
                  history.map((item) => {
                    const sev = getSeverityChip(item.severity)
                    return (
                      <TableRow key={item.id} hover>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          {new Date(item.createdAt).toLocaleString('es-AR')}
                        </TableCell>
                        <TableCell>
                          <Chip size='small' color={sev.color} label={sev.label} />
                        </TableCell>
                        <TableCell>{item.source}</TableCell>
                        <TableCell>
                          <Typography variant='body2' sx={{ fontWeight: 600 }}>
                            {item.title}
                          </Typography>
                          <Typography variant='caption' color='text.secondary' sx={{ whiteSpace: 'pre-line' }}>
                            {item.message}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            size='small'
                            variant='outlined'
                            color={item.sentViaWhatsapp ? 'success' : 'default'}
                            label={
                              item.sentViaWhatsapp
                                ? 'Enviada'
                                : item.whatsappError
                                  ? 'Error envío'
                                  : item.whatsappSuppressedReason
                                    ? 'Filtrada'
                                    : 'Solo log'
                            }
                            title={item.whatsappError || item.whatsappSuppressedReason || undefined}
                          />
                        </TableCell>
                      </TableRow>
                    )
                  })
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>
    </Stack>
  )
}
