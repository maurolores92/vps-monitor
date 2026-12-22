import { useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  Grid,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import GroupsIcon from '@mui/icons-material/Groups'
import LinkOffIcon from '@mui/icons-material/LinkOff'
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive'
import QrCode2Icon from '@mui/icons-material/QrCode2'
import RefreshIcon from '@mui/icons-material/Refresh'
import SaveIcon from '@mui/icons-material/Save'
import SendIcon from '@mui/icons-material/Send'
import WhatsAppIcon from '@mui/icons-material/WhatsApp'
import PaletteIcon from '@mui/icons-material/Palette'
import VolumeUpIcon from '@mui/icons-material/VolumeUp'
import TuneIcon from '@mui/icons-material/Tune'
import DownloadIcon from '@mui/icons-material/Download'
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined'
import { monitorApi } from '../services/monitorApi'
import type { AlertsStatus, WhatsappGroup, WhatsappStatus } from '../types/monitor'
import type { AccentPresetId, UiPreferences } from '../hooks/useUiPreferences'
import { ACCENT_PRESETS } from '../theme/cyberTheme'
import { playCriticalAlertTone, playTelemetryPing } from '../utils/soundEngine'
import { AlertRulesSection } from './AlertRulesSection'
import { SessionSecurityCard } from './security/SessionSecurityCard'
import { GlassCard } from './hud/GlassCard'
import { InstallPwaModal } from './InstallPwaModal'
import { usePwaInstall } from '../hooks/usePwaInstall'

interface Props {
  liveStatus: WhatsappStatus | null
  onStatusChange: (next: WhatsappStatus) => void
  liveAlertsStatus: AlertsStatus | null
  onAlertsStatusChange: (next: AlertsStatus) => void
  prefs?: UiPreferences
  onUpdatePrefs?: (patch: Partial<UiPreferences>) => void
}

function getStatusChip(status: WhatsappStatus['status']) {
  switch (status) {
    case 'connected':
      return { color: 'success' as const, label: 'Conectado' }
    case 'qr_ready':
      return { color: 'warning' as const, label: 'Esperando escaneo QR' }
    case 'connecting':
      return { color: 'info' as const, label: 'Conectando...' }
    case 'error':
      return { color: 'error' as const, label: 'Error de conexión' }
    default:
      return { color: 'default' as const, label: 'Desconectado' }
  }
}

export function SettingsPage({
  liveStatus,
  onStatusChange,
  liveAlertsStatus,
  onAlertsStatusChange,
  prefs,
  onUpdatePrefs,
}: Props) {
  const [settingsTab, setSettingsTab] = useState<'whatsapp' | 'rules' | 'ui'>('whatsapp')
  const [statusData, setStatusData] = useState<WhatsappStatus | null>(liveStatus)
  const [loadingInit, setLoadingInit] = useState(!liveStatus)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error' | 'info'; message: string } | null>(null)

  const [alertsEnabled, setAlertsEnabled] = useState(liveStatus?.config.alertsEnabled ?? false)
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(
    liveStatus?.config.selectedGroupId ?? null,
  )
  const [testMessage, setTestMessage] = useState(
    '[VPS Monitor] Alerta de prueba: conexión de WhatsApp configurada correctamente.',
  )
  const [installModalOpen, setInstallModalOpen] = useState(false)
  const { isInstalled, canInstall } = usePwaInstall()

  useEffect(() => {
    if (!liveStatus) return
    setStatusData(liveStatus)
    setAlertsEnabled(liveStatus.config.alertsEnabled)
    setSelectedGroupId(liveStatus.config.selectedGroupId)
    setLoadingInit(false)
  }, [liveStatus])

  useEffect(() => {
    let active = true
    const fetchStatus = async () => {
      try {
        const res = await monitorApi.getWhatsappStatus()
        if (!active) return
        setStatusData(res)
        setAlertsEnabled(res.config.alertsEnabled)
        setSelectedGroupId(res.config.selectedGroupId)
        onStatusChange(res)
      } catch (err: unknown) {
        if (active) {
          setFeedback({
            severity: 'error',
            message: err instanceof Error ? err.message : 'No se pudo cargar la configuración de WhatsApp',
          })
        }
      } finally {
        if (active) setLoadingInit(false)
      }
    }
    void fetchStatus()
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const groups = useMemo<WhatsappGroup[]>(() => {
    const base = statusData?.groups || []
    if (
      statusData?.config.selectedGroupId &&
      !base.some((g) => g.id === statusData.config.selectedGroupId)
    ) {
      return [
        {
          id: statusData.config.selectedGroupId,
          subject: statusData.config.selectedGroupName || statusData.config.selectedGroupId,
          participantsCount: 0,
        },
        ...base,
      ]
    }
    return base
  }, [statusData])

  const selectedGroupOption = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || null,
    [groups, selectedGroupId],
  )

  const handleConnect = async () => {
    setBusyAction('connect')
    setFeedback(null)
    try {
      const next = await monitorApi.connectWhatsapp()
      setStatusData(next)
      onStatusChange(next)
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'Error al conectar WhatsApp' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleDisconnect = async (logout: boolean) => {
    setBusyAction('disconnect')
    setFeedback(null)
    try {
      const next = await monitorApi.disconnectWhatsapp(logout)
      setStatusData(next)
      onStatusChange(next)
      setFeedback({
        severity: 'info',
        message: logout ? 'Sesión de WhatsApp desvinculada y eliminada.' : 'Conexión pausada.',
      })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'Error al desconectar' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleRefreshGroups = async () => {
    setBusyAction('groups')
    setFeedback(null)
    try {
      const res = await monitorApi.refreshWhatsappGroups()
      if (statusData) {
        const updated: WhatsappStatus = { ...statusData, groups: res.groups }
        setStatusData(updated)
        onStatusChange(updated)
      }
      setFeedback({ severity: 'success', message: `Se cargaron ${res.groups.length} grupo(s) desde WhatsApp.` })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'No se pudieron actualizar grupos' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleSaveConfig = async () => {
    setBusyAction('save')
    setFeedback(null)
    try {
      const res = await monitorApi.saveWhatsappConfig({
        alertsEnabled,
        selectedGroupId,
        selectedGroupName: selectedGroupOption?.subject ?? null,
      })
      if (statusData) {
        const updated: WhatsappStatus = { ...statusData, config: res.config }
        setStatusData(updated)
        onStatusChange(updated)
      }
      setFeedback({
        severity: 'success',
        message: res.config.selectedGroupId
          ? `Configuración guardada. Grupo destino: "${res.config.selectedGroupName || res.config.selectedGroupId}".`
          : 'Configuración guardada.',
      })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'Error al guardar' })
    } finally {
      setBusyAction(null)
    }
  }

  const handleSendTest = async () => {
    setBusyAction('test')
    setFeedback(null)
    try {
      await monitorApi.sendWhatsappTest({ groupId: selectedGroupId, message: testMessage })
      setFeedback({ severity: 'success', message: 'Mensaje de prueba enviado al grupo de WhatsApp.' })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'Error al enviar prueba' })
    } finally {
      setBusyAction(null)
    }
  }

  if (loadingInit) {
    return (
      <Box sx={{ py: 8, display: 'flex', justifyContent: 'center' }}>
        <CircularProgress />
      </Box>
    )
  }

  const status = statusData?.status || 'disconnected'
  const chip = getStatusChip(status)
  const isConnected = status === 'connected'

  return (
    <Stack spacing={2.5}>
      <GlassCard sx={{ p: { xs: 2, sm: 2.5 }, pb: 0 }}>
        <Box sx={{ mb: 1.5 }}>
          <Typography variant='h5' sx={{ fontWeight: 700 }}>
            Configuración &amp; Automatización NOC
          </Typography>
          <Typography variant='body2' color='text.secondary'>
            Gestioná el gateway de WhatsApp, las reglas automáticas del servidor y la personalización visual/sonora del panel.
          </Typography>
        </Box>
        <Tabs
          value={settingsTab}
          onChange={(_, val) => setSettingsTab(val)}
          variant='scrollable'
          scrollButtons='auto'
        >
          <Tab icon={<WhatsAppIcon fontSize='small' />} iconPosition='start' value='whatsapp' label='WhatsApp Gateway' />
          <Tab icon={<TuneIcon fontSize='small' />} iconPosition='start' value='rules' label='Reglas de Alertas' />
          <Tab icon={<PaletteIcon fontSize='small' />} iconPosition='start' value='ui' label='Apariencia & Sonido NOC' />
        </Tabs>
      </GlassCard>

      {settingsTab === 'whatsapp' && (
        <Stack spacing={2.5}>
          {feedback && (
            <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
              {feedback.message}
            </Alert>
          )}
          {statusData?.lastError && <Alert severity='warning'>{statusData.lastError}</Alert>}

          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, md: 5 }}>
              <GlassCard sx={{ height: '100%', p: 2.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <WhatsAppIcon color={isConnected ? 'success' : 'primary'} />
                    <Box>
                      <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>Vinculación QR</Typography>
                      <Typography variant='caption' color='text.secondary'>Sesión persistente Baileys</Typography>
                    </Box>
                  </Box>
                  <Chip size='small' color={chip.color} label={chip.label} />
                </Box>
                <Divider sx={{ mb: 2.5 }} />

                <Stack spacing={2.5} sx={{ alignItems: 'center', textAlign: 'center' }}>
                  {status === 'qr_ready' && statusData?.qrDataUrl ? (
                    <>
                      {/* Futuristic Holographic QR Scanner Frame */}
                      <Box
                        sx={{
                          position: 'relative',
                          p: 2,
                          bgcolor: '#ffffff',
                          borderRadius: 2.5,
                          display: 'inline-flex',
                          overflow: 'hidden',
                          boxShadow: '0 0 32px -4px rgba(var(--noc-accent-rgb), 0.55)',
                          border: '2px solid var(--noc-accent)',
                        }}
                      >
                        <img
                          src={statusData.qrDataUrl}
                          alt='Código QR de WhatsApp'
                          style={{ width: '100%', maxWidth: 220, height: 'auto', display: 'block' }}
                        />
                        <Box
                          className='noc-scan-beam'
                          aria-hidden='true'
                          sx={{
                            position: 'absolute',
                            left: 0,
                            right: 0,
                            top: 0,
                            height: 4,
                            background: 'linear-gradient(90deg, transparent, #00e5ff, transparent)',
                            boxShadow: '0 0 14px 3px rgba(0, 229, 255, 0.85)',
                            pointerEvents: 'none',
                          }}
                        />
                      </Box>
                      <Typography variant='body2' color='text.secondary'>
                        Abrí <strong>WhatsApp</strong> → <strong>Dispositivos vinculados</strong> → escaneá el QR.
                      </Typography>
                    </>
                  ) : isConnected && statusData?.connectedUser ? (
                    <Box
                      sx={{
                        width: '100%',
                        p: 2.5,
                        borderRadius: 2.5,
                        bgcolor: 'rgba(0, 230, 118, 0.08)',
                        border: '1px solid rgba(0, 230, 118, 0.32)',
                      }}
                    >
                      <CheckCircleIcon color='success' sx={{ fontSize: 42, mb: 1 }} />
                      <Typography variant='h6' sx={{ fontWeight: 700 }}>
                        {statusData.connectedUser.name || 'WhatsApp Vinculado'}
                      </Typography>
                      {statusData.connectedUser.phone && (
                        <Typography className='mono-text' variant='body2' color='text.secondary'>
                          +{statusData.connectedUser.phone}
                        </Typography>
                      )}
                      <Typography variant='caption' color='text.secondary' sx={{ mt: 1, display: 'block' }}>
                        {groups.length} grupo(s) disponibles
                      </Typography>
                    </Box>
                  ) : status === 'connecting' ? (
                    <Box sx={{ py: 4 }}>
                      <CircularProgress size={36} sx={{ mb: 1.5 }} />
                      <Typography variant='body2' color='text.secondary'>
                        Iniciando enlace seguro con WhatsApp Web...
                      </Typography>
                    </Box>
                  ) : (
                    <Box sx={{ py: 3 }}>
                      <QrCode2Icon sx={{ fontSize: 56, color: 'text.secondary', mb: 1 }} />
                      <Typography variant='body2' color='text.secondary'>
                        Hacé clic en <strong>Conectar / Generar QR</strong> para vincular tu cuenta.
                      </Typography>
                    </Box>
                  )}

                  <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', justifyContent: 'center', width: '100%' }}>
                    {!isConnected && (
                      <Button
                        variant='contained'
                        color='success'
                        startIcon={busyAction === 'connect' ? <CircularProgress size={16} color='inherit' /> : <QrCode2Icon />}
                        onClick={() => void handleConnect()}
                        disabled={busyAction !== null || status === 'connecting'}
                      >
                        {status === 'qr_ready' ? 'Regenerar QR' : 'Conectar / Generar QR'}
                      </Button>
                    )}
                    {(isConnected || status === 'qr_ready' || status === 'connecting' || statusData?.hasSavedSession) && (
                      <Button
                        variant='outlined'
                        color='error'
                        startIcon={<LinkOffIcon />}
                        onClick={() => void handleDisconnect(true)}
                        disabled={busyAction !== null}
                      >
                        Desvincular sesión
                      </Button>
                    )}
                  </Box>
                </Stack>
              </GlassCard>
            </Grid>

            <Grid size={{ xs: 12, md: 7 }}>
              <Stack spacing={2.5}>
                <GlassCard sx={{ p: 2.5 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5, flexWrap: 'wrap', gap: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <GroupsIcon color='primary' />
                      <Box>
                        <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>Grupo destino para Alertas</Typography>
                        <Typography variant='caption' color='text.secondary'>Grupo de WhatsApp receptor del NOC</Typography>
                      </Box>
                    </Box>
                    <Button
                      size='small'
                      variant='outlined'
                      startIcon={busyAction === 'groups' ? <CircularProgress size={14} /> : <RefreshIcon />}
                      onClick={() => void handleRefreshGroups()}
                      disabled={!isConnected || busyAction !== null}
                    >
                      Actualizar grupos
                    </Button>
                  </Box>
                  <Divider sx={{ mb: 2 }} />
                  <Stack spacing={2}>
                    <FormControlLabel
                      control={<Switch checked={alertsEnabled} onChange={(e) => setAlertsEnabled(e.target.checked)} />}
                      label='Habilitar envío de alertas por WhatsApp'
                    />
                    <Autocomplete
                      options={groups}
                      value={selectedGroupOption}
                      onChange={(_, value) => setSelectedGroupId(value?.id ?? null)}
                      getOptionLabel={(option) =>
                        option.participantsCount > 0
                          ? `${option.subject} (${option.participantsCount} participantes)`
                          : option.subject
                      }
                      isOptionEqualToValue={(option, value) => option.id === value.id}
                      renderInput={(params) => (
                        <TextField
                          {...params}
                          label='Grupo de WhatsApp'
                          placeholder='Buscá y seleccioná un grupo...'
                          helperText={selectedGroupId ? `JID: ${selectedGroupId}` : 'Sin grupo seleccionado'}
                        />
                      )}
                    />
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                      <Typography variant='caption' color='text.secondary'>
                        {statusData?.config.updatedAt
                          ? `Actualizado: ${new Date(statusData.config.updatedAt).toLocaleString('es-AR')}`
                          : 'Sin guardar aún'}
                      </Typography>
                      <Button
                        variant='contained'
                        startIcon={busyAction === 'save' ? <CircularProgress size={16} color='inherit' /> : <SaveIcon />}
                        onClick={() => void handleSaveConfig()}
                        disabled={busyAction !== null}
                      >
                        Guardar configuración
                      </Button>
                    </Box>
                  </Stack>
                </GlassCard>

                <GlassCard sx={{ p: 2.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                    <NotificationsActiveIcon color='warning' />
                    <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>Transmisor de Prueba</Typography>
                  </Box>
                  <Divider sx={{ mb: 2 }} />
                  <Stack spacing={2}>
                    <TextField
                      label='Mensaje de prueba'
                      multiline
                      minRows={2}
                      value={testMessage}
                      onChange={(e) => setTestMessage(e.target.value)}
                      fullWidth
                    />
                    <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button
                        variant='outlined'
                        color='success'
                        startIcon={busyAction === 'test' ? <CircularProgress size={16} /> : <SendIcon />}
                        onClick={() => void handleSendTest()}
                        disabled={!isConnected || !selectedGroupId || busyAction !== null}
                      >
                        Enviar mensaje de prueba
                      </Button>
                    </Box>
                  </Stack>
                </GlassCard>
              </Stack>
            </Grid>
          </Grid>
        </Stack>
      )}

      {settingsTab === 'rules' && (
        <Stack spacing={2.5}>
          <SessionSecurityCard />
          <AlertRulesSection
            liveAlertsStatus={liveAlertsStatus}
            onAlertsStatusChange={onAlertsStatusChange}
          />
        </Stack>
      )}

      {settingsTab === 'ui' && prefs && onUpdatePrefs && (
        <Grid container spacing={2.5}>
          <Grid size={{ xs: 12, md: 6 }}>
            <GlassCard sx={{ p: 2.5, height: '100%' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                <PaletteIcon color='primary' />
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                  Paleta de Acento HUD (Obsidian Telemetry)
                </Typography>
              </Box>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={1.5}>
                {(Object.keys(ACCENT_PRESETS) as AccentPresetId[]).map((id) => {
                  const preset = ACCENT_PRESETS[id]
                  const active = prefs.accentPreset === id
                  return (
                    <Box
                      key={id}
                      onClick={() => onUpdatePrefs({ accentPreset: id })}
                      sx={{
                        p: 1.75,
                        borderRadius: 2,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 1.5,
                        border: '1px solid',
                        borderColor: active ? preset.primary : 'rgba(255,255,255,0.08)',
                        bgcolor: active ? `rgba(${preset.primaryRgb}, 0.1)` : 'rgba(6,11,24,0.5)',
                        transition: 'all 0.2s ease',
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Box
                          sx={{
                            width: 28,
                            height: 28,
                            borderRadius: '8px',
                            background: `linear-gradient(135deg, ${preset.primary}, ${preset.secondary})`,
                            boxShadow: `0 0 14px -2px ${preset.primary}`,
                          }}
                        />
                        <Box>
                          <Typography variant='body2' sx={{ fontWeight: 700 }}>{preset.label}</Typography>
                          <Typography variant='caption' color='text.secondary'>{preset.description}</Typography>
                        </Box>
                      </Box>
                      {active && <Chip size='small' color='primary' label='Activo' />}
                    </Box>
                  )
                })}
              </Stack>
            </GlassCard>
          </Grid>

          <Grid size={{ xs: 12, md: 6 }}>
            <GlassCard sx={{ p: 2.5, height: '100%' }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
                <VolumeUpIcon color='primary' />
                <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
                  Alertas Sonoras, Animaciones y Telemetría
                </Typography>
              </Box>
              <Divider sx={{ mb: 2 }} />
              <Stack spacing={2.5}>
                <Box>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={prefs.soundAlertsEnabled}
                        onChange={(e) => {
                          onUpdatePrefs({ soundAlertsEnabled: e.target.checked })
                          if (e.target.checked) playTelemetryPing()
                        }}
                      />
                    }
                    label='Activar sintetizador sonoro ante incidentes críticos'
                  />
                  <Typography variant='caption' color='text.secondary' sx={{ ml: 6, mb: 1, display: 'block' }}>
                    Usa Web Audio API (sin archivos externos). Emite un pulso NOC sutil si cae un contenedor o ingresa un incidente nuevo.
                  </Typography>
                  <Box sx={{ ml: 6, display: 'flex', gap: 1 }}>
                    <Button size='small' variant='outlined' onClick={playTelemetryPing}>
                      Probar Ping
                    </Button>
                    <Button size='small' variant='outlined' color='error' onClick={playCriticalAlertTone}>
                      Probar Alerta Crítica
                    </Button>
                  </Box>
                </Box>

                <Divider />

                <Box>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={prefs.reducedEffects}
                        onChange={(e) => onUpdatePrefs({ reducedEffects: e.target.checked })}
                      />
                    }
                    label='Modo rendimiento / Animaciones reducidas'
                  />
                  <Typography variant='caption' color='text.secondary' sx={{ ml: 6, display: 'block' }}>
                    Desactiva animaciones ambientales continuas (radar, flujos SVG y pulsos) respetando también la preferencia del sistema operativo.
                  </Typography>
                </Box>

                <Divider />

                <Box>
                  <Typography variant='caption' color='text.secondary' sx={{ mb: 1, fontWeight: 700, display: 'block' }}>
                    VENTANA TEMPORAL POR DEFECTO EN GRÁFICAS
                  </Typography>
                  <ToggleButtonGroup
                    size='small'
                    exclusive
                    value={prefs.defaultWindowMinutes}
                    onChange={(_, v) => v && onUpdatePrefs({ defaultWindowMinutes: v })}
                  >
                    {[5, 15, 30, 60, 360].map((m) => (
                      <ToggleButton key={m} value={m}>
                        {m >= 60 ? `${m / 60}h` : `${m}m`}
                      </ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                </Box>
              </Stack>
            </GlassCard>
          </Grid>

          {/* Card de Instalación PWA (Standalone sin URL bar) */}
          <Grid size={{ xs: 12 }}>
            <GlassCard
              sx={{
                p: 2.5,
                borderRadius: 2.5,
                background:
                  'linear-gradient(135deg, rgba(0,229,255,0.05) 0%, rgba(124,92,255,0.05) 100%), rgba(10,15,29,0.7)',
                border: '1px solid rgba(0,229,255,0.2)',
              }}
            >
              <Stack
                direction={{ xs: 'column', sm: 'row' }}
                spacing={2}
                sx={{
                  alignItems: { xs: 'flex-start', sm: 'center' },
                  justifyContent: 'space-between',
                }}
              >
                <Stack direction='row' spacing={2} sx={{ alignItems: 'center' }}>
                  <Box
                    component='img'
                    src='/icons/icon.svg'
                    alt='NOC Icon'
                    sx={{
                      width: 48,
                      height: 48,
                      borderRadius: 2,
                      p: 0.5,
                      bgcolor: 'rgba(0,229,255,0.1)',
                      border: '1px solid rgba(0,229,255,0.3)',
                    }}
                  />
                  <Box>
                    <Typography variant='subtitle1' sx={{ fontWeight: 700, color: '#fff' }}>
                      Descargar e Instalar VPS Monitor
                    </Typography>
                    <Typography variant='body2' sx={{ color: 'text.secondary', fontSize: '0.84rem' }}>
                      Instala la aplicación como ejecutable web independiente (PWA) para eliminar la barra de direcciones URL de Chrome y correr como monitor dedicado.
                    </Typography>
                  </Box>
                </Stack>
                <Button
                  variant='contained'
                  color={canInstall ? 'primary' : 'inherit'}
                  startIcon={isInstalled ? <CheckCircleOutlineIcon /> : <DownloadIcon />}
                  onClick={() => setInstallModalOpen(true)}
                  sx={{
                    whiteSpace: 'nowrap',
                    fontWeight: 700,
                    ...(canInstall && {
                      boxShadow: '0 0 16px rgba(0,229,255,0.4)',
                      background: 'linear-gradient(135deg, #00e5ff 0%, #7c5cff 100%)',
                      color: '#020408',
                    }),
                  }}
                >
                  {isInstalled ? 'App Instalada' : 'Descargar / Instalar App'}
                </Button>
              </Stack>
            </GlassCard>
          </Grid>
        </Grid>
      )}

      {/* Modal de Instalación PWA */}
      <InstallPwaModal open={installModalOpen} onClose={() => setInstallModalOpen(false)} />
    </Stack>
  )
}
