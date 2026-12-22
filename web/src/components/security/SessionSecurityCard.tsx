import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, Stack, Typography } from '@mui/material'
import LockResetIcon from '@mui/icons-material/LockReset'
import RefreshIcon from '@mui/icons-material/Refresh'
import SendIcon from '@mui/icons-material/Send'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import { monitorApi } from '../../services/monitorApi'
import type { TlsCertStatus } from '../../types/monitor'
import { GlassCard } from '../hud/GlassCard'

type Feedback = { severity: 'success' | 'error'; message: string } | null

const certColor = (c: TlsCertStatus) => {
  if (c.error || c.daysLeft === null) return 'default' as const
  if (c.daysLeft <= 7) return 'error' as const
  if (c.daysLeft <= 14) return 'warning' as const
  return 'success' as const
}

/** Acciones de seguridad del propio monitor: sesiones, certificados y resumen diario. */
export function SessionSecurityCard() {
  const [certs, setCerts] = useState<TlsCertStatus[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)

  useEffect(() => {
    monitorApi
      .getTlsStatus()
      .then((r) => setCerts(r.certificates))
      .catch(() => {})
  }, [])

  const run = async (action: string, fn: () => Promise<string>) => {
    setBusy(action)
    setFeedback(null)
    try {
      setFeedback({ severity: 'success', message: await fn() })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', message: err instanceof Error ? err.message : 'Error' })
    } finally {
      setBusy(null)
    }
  }

  const revokeSessions = () =>
    run('revoke', async () => {
      if (!window.confirm('¿Cerrar TODAS las sesiones del monitor? Esta pestaña seguirá conectada.')) {
        return 'Operación cancelada.'
      }
      await monitorApi.revokeAllSessions()
      return 'Se cerraron todas las demás sesiones. Cualquier token robado dejó de servir.'
    })

  const checkTls = () =>
    run('tls', async () => {
      const r = await monitorApi.runTlsCheck()
      setCerts(r.certificates)
      return `Se verificaron ${r.certificates.length} certificado(s).`
    })

  const sendSummary = () =>
    run('summary', async () => {
      await monitorApi.sendDailySummaryNow()
      return 'Resumen enviado al grupo de WhatsApp.'
    })

  return (
    <GlassCard sx={{ p: 2.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <VerifiedUserIcon color='primary' />
        <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
          Seguridad del Monitor
        </Typography>
      </Box>

      {feedback && (
        <Alert severity={feedback.severity} sx={{ mb: 2 }} onClose={() => setFeedback(null)}>
          {feedback.message}
        </Alert>
      )}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mb: 2.5 }}>
        <Button color='error' variant='outlined' startIcon={<LockResetIcon />} disabled={busy !== null} onClick={() => void revokeSessions()}>
          Cerrar todas las sesiones
        </Button>
        <Button variant='outlined' startIcon={<SendIcon />} disabled={busy !== null} onClick={() => void sendSummary()}>
          Enviar resumen diario ahora
        </Button>
        <Button variant='outlined' startIcon={<RefreshIcon />} disabled={busy !== null} onClick={() => void checkTls()}>
          Verificar certificados
        </Button>
      </Stack>

      <Typography variant='caption' color='text.secondary' sx={{ fontWeight: 700, letterSpacing: '0.07em' }}>
        CERTIFICADOS HTTPS
      </Typography>
      {certs.length === 0 ? (
        <Typography variant='body2' color='text.secondary' sx={{ mt: 0.75 }}>
          Sin datos todavía (los certificados se verifican junto con el chequeo de dominios, cada 6 h).
        </Typography>
      ) : (
        <Stack spacing={0.75} sx={{ mt: 1 }}>
          {certs.map((c) => (
            <Box key={c.domain} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography className='mono-text' variant='body2' sx={{ flex: 1, minWidth: 0 }} noWrap>
                {c.domain}
              </Typography>
              <Chip
                size='small'
                color={certColor(c)}
                label={c.error ? 'Sin verificar' : c.daysLeft !== null && c.daysLeft < 0 ? 'Vencido' : `${c.daysLeft} días`}
                title={c.error || c.issuer || undefined}
              />
            </Box>
          ))}
        </Stack>
      )}
    </GlassCard>
  )
}
