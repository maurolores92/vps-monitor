import { type FormEvent, useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from '@mui/material'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import RadarIcon from '@mui/icons-material/Radar'
import ShieldIcon from '@mui/icons-material/Shield'
import ArrowForwardIcon from '@mui/icons-material/ArrowForward'
import { IS_DEMO, monitorApi } from '../services/monitorApi'
import type { HealthInfo, MonitorUser } from '../types/monitor'
import { GlassCard } from '../components/hud/GlassCard'
import { LivePulseBadge } from '../components/hud/TelemetryIndicators'
import { NocFooter } from '../components/hud/NocFooter'

interface Props {
  onSuccess: (user: MonitorUser) => void
}

export function LoginPage({ onSuccess }: Props) {
  const [username, setUsername] = useState(IS_DEMO ? 'demo' : '')
  const [password, setPassword] = useState(IS_DEMO ? 'demo' : '')
  const [otp, setOtp] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [health, setHealth] = useState<HealthInfo | null>(null)

  useEffect(() => {
    let active = true
    monitorApi
      .getHealth()
      .then((data) => {
        if (active && data.ok) setHealth(data)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const res = await monitorApi.login(username, password, otp.trim() || undefined)
      onSuccess(res.user)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error al iniciar sesión')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <Box className='noc-backdrop' />

      {/* Decorative rotating orbital ring behind gateway */}
      <Box
        aria-hidden='true'
        sx={{
          position: 'fixed',
          top: '50%',
          left: '50%',
          width: { xs: 360, sm: 580 },
          height: { xs: 360, sm: 580 },
          transform: 'translate(-50%, -50%)',
          borderRadius: '50%',
          border: '1px dashed rgba(var(--noc-accent-rgb), 0.14)',
          pointerEvents: 'none',
          zIndex: 1,
        }}
      >
        <Box
          className='noc-radar-sweep'
          sx={{
            position: 'absolute',
            inset: 0,
            borderRadius: '50%',
            background:
              'conic-gradient(from 0deg, rgba(var(--noc-accent-rgb), 0.14) 0deg, transparent 70deg, transparent 360deg)',
          }}
        />
      </Box>

      {/* Top micro status bar */}
      <Box
        sx={{
          position: 'relative',
          zIndex: 2,
          px: { xs: 2, sm: 4 },
          py: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1,
          flexWrap: 'wrap',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <RadarIcon sx={{ color: 'primary.main', fontSize: 22 }} />
          <Typography className='mono-text' variant='caption' sx={{ letterSpacing: '0.16em', fontWeight: 700 }}>
            VPS MONITOR // ACCESO
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <LivePulseBadge
            connected={Boolean(health?.ok)}
            label={health?.ok ? `NODO ONLINE · ${health.mode.toUpperCase()}` : 'VERIFICANDO NODO'}
          />
        </Box>
      </Box>

      {/* Center Gateway Card */}
      <Box
        sx={{
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          px: 2,
          py: 3,
          flex: 1,
        }}
      >
        <Box className='noc-card-pop' sx={{ width: '100%', maxWidth: 448 }}>
          <GlassCard
            sx={{
              p: { xs: 3, sm: 4 },
              borderColor: 'rgba(var(--noc-accent-rgb), 0.24)',
              boxShadow:
                '0 24px 64px -16px rgba(0, 0, 0, 0.8), 0 0 42px -16px rgba(var(--noc-accent-rgb), 0.28)',
            }}
          >
            {/* Top accent bar */}
            <Box
              sx={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: 3,
                background:
                  'linear-gradient(90deg, transparent 0%, var(--noc-accent) 45%, var(--noc-secondary) 85%, transparent 100%)',
              }}
            />

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.75, mb: 3 }}>
              <Box
                sx={{
                  width: 48,
                  height: 48,
                  borderRadius: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background:
                    'linear-gradient(135deg, rgba(var(--noc-accent-rgb), 0.22), rgba(var(--noc-secondary-rgb), 0.22))',
                  border: '1px solid rgba(var(--noc-accent-rgb), 0.4)',
                  boxShadow: '0 0 24px -6px rgba(var(--noc-accent-rgb), 0.5)',
                  flexShrink: 0,
                }}
              >
                <ShieldIcon sx={{ color: 'primary.main', fontSize: 26 }} />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography variant='h5' sx={{ fontWeight: 700, lineHeight: 1.15 }}>
                  VPS Monitor
                </Typography>
                <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 0.3 }}>
                  Centro de Operaciones &amp; Telemetría en Tiempo Real
                </Typography>
              </Box>
            </Box>

            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 3 }}>
              <Chip size='small' variant='outlined' label='Docker Telemetry' sx={{ fontSize: '0.7rem' }} />
              <Chip size='small' variant='outlined' label='PostgreSQL SOC' sx={{ fontSize: '0.7rem' }} />
              <Chip size='small' variant='outlined' label='Cyber-Threat Radar' sx={{ fontSize: '0.7rem' }} />
            </Box>

            {IS_DEMO && (
              <Alert severity='info' sx={{ mb: 2.5, borderRadius: 2 }}>
                Demo con datos inventados. Entrá con el usuario y la clave ya cargados.
              </Alert>
            )}

            {error && (
              <Alert severity='error' sx={{ mb: 2.5, borderRadius: 2 }}>
                {error}
              </Alert>
            )}

            <Box component='form' onSubmit={handleSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2.25 }}>
              <TextField
                label='Operador SuperAdmin'
                fullWidth
                autoFocus
                required
                autoComplete='username'
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <TextField label='Clave de Acceso' type={showPassword ? 'text' : 'password'} fullWidth required autoComplete='current-password' value={password} onChange={(e) => setPassword(e.target.value)} slotProps={{ input: {
                  endAdornment: (
                    <InputAdornment position='end'>
                      <IconButton
                        onClick={() => setShowPassword((p) => !p)}
                        edge='end'
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      >
                        {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                      </IconButton>
                    </InputAdornment>
                  ),
                } }}
              />
              {health?.otpRequired && (
                <TextField
                  label='Código de verificación (2FA)'
                  fullWidth
                  required
                  autoComplete='one-time-code'
                  slotProps={{ htmlInput: { inputMode: 'numeric', pattern: '[0-9]{6}', maxLength: 6 } }}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  helperText='Código de 6 dígitos de Google Authenticator / Authy'
                />
              )}
              <Button
                type='submit'
                variant='contained'
                size='large'
                fullWidth
                disabled={loading}
                endIcon={loading ? <CircularProgress size={18} color='inherit' /> : <ArrowForwardIcon />}
                sx={{ py: 1.3, mt: 0.5, fontSize: '0.95rem' }}
              >
                {loading ? 'Autenticando enlace...' : 'Ingresar al Centro NOC'}
              </Button>
            </Box>
          </GlassCard>
        </Box>
      </Box>

      <NocFooter compact />
    </Box>
  )
}
