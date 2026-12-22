import { useState } from 'react'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import BlockIcon from '@mui/icons-material/Block'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import { monitorApi } from '../../services/monitorApi'
import type { RemoteSecurityTarget } from '../../types/monitor'

interface Props {
  ip: string
  target: RemoteSecurityTarget
  defaultReason?: string
  onBlocked?: () => void
}

const DURATIONS = [
  { value: 24, label: '24 horas' },
  { value: 24 * 7, label: '7 días' },
  { value: 24 * 30, label: '30 días' },
  { value: 0, label: 'Permanente' },
]

/** Bloquea una IP en el backend remoto previa confirmación. */
export function IpBlockButton({ ip, target, defaultReason, onBlocked }: Props) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState(defaultReason || '')
  const [hours, setHours] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const handleConfirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await monitorApi.blockIp(target, {
        ipAddress: ip,
        reason: reason.trim() || undefined,
        durationHours: hours || undefined,
      })
      setDone(true)
      setOpen(false)
      onBlocked?.()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'No se pudo bloquear la IP')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Tooltip title={done ? `${ip} bloqueada` : `Bloquear IP ${ip}`}>
        {/* span: el tooltip necesita un elemento habilitado para funcionar con el botón deshabilitado */}
        <span>
          <IconButton
            size='small'
            color={done ? 'success' : 'error'}
            aria-label={`Bloquear IP ${ip}`}
            disabled={done}
            onClick={() => setOpen(true)}
          >
            {done ? <CheckCircleIcon fontSize='small' /> : <BlockIcon fontSize='small' />}
          </IconButton>
        </span>
      </Tooltip>
      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth='xs' fullWidth>
        <DialogTitle>Bloquear IP {ip}</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '8px !important' }}>
          <Typography variant='body2' color='text.secondary'>
            El backend de <b>{target}</b> responderá 403 a todo pedido desde esta IP. Las IPs privadas no se
            pueden bloquear.
          </Typography>
          <TextField
            select
            label='Duración'
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
          >
            {DURATIONS.map((d) => (
              <MenuItem key={d.value} value={d.value}>
                {d.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label='Motivo'
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
          />
          {error && (
            <Typography variant='caption' color='error.main'>
              {error}
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={busy}>
            Cancelar
          </Button>
          <Button color='error' variant='contained' onClick={() => void handleConfirm()} disabled={busy}>
            Bloquear
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
