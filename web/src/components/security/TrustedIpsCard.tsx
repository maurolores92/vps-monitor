import { useState } from 'react'
import { Box, Button, Card, CardContent, CardHeader, Chip, TextField, Typography } from '@mui/material'
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser'
import { monitorApi } from '../../services/monitorApi'
import type { AlertRulesConfig } from '../../types/monitor'

interface Props {
  form: AlertRulesConfig
  onChange: (next: AlertRulesConfig) => void
}

const looksLikeIp = (value: string) => {
  const octets = value.split('.')
  if (octets.length === 4) return octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) <= 255)
  return value.includes(':') && /^[0-9a-f:]+$/i.test(value)
}

/** IPs propias: no generan avisos por WhatsApp ni se ofrecen para bloquear. */
export function TrustedIpsCard({ form, onChange }: Props) {
  const [input, setInput] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const trustedIps = form.trustedIps || []

  const add = (rawIp: string) => {
    const ip = rawIp.trim().toLowerCase()
    if (!looksLikeIp(ip)) {
      setMessage(`"${rawIp}" no es una IP válida.`)
      return
    }
    if (!trustedIps.includes(ip)) onChange({ ...form, trustedIps: [...trustedIps, ip] })
    setInput('')
    setMessage(`${ip} está en la lista. Tocá "Guardar reglas de alertas" para aplicarlo.`)
  }

  const addMine = async () => {
    try {
      add((await monitorApi.getMyIp()).ip)
    } catch (err: unknown) {
      setMessage(err instanceof Error ? err.message : 'No se pudo detectar tu IP')
    }
  }

  return (
    <Card variant='outlined'>
      <CardHeader
        avatar={<VerifiedUserIcon color='success' />}
        title='IPs de confianza'
        subheader='Tus propias IPs públicas (oficina, casa)'
      />
      <CardContent>
        <Typography variant='body2' color='text.secondary' sx={{ mb: 1.5 }}>
          La actividad de estas IPs no manda WhatsApp ni se marca como riesgo, y no se pueden bloquear desde acá. Queda
          registrada en el historial. Los errores 500 se siguen avisando, porque son fallas del sistema.
        </Typography>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 1.5 }}>
          {trustedIps.length === 0 && <Typography variant='caption'>Todavía no hay ninguna.</Typography>}
          {trustedIps.map((ip) => (
            <Chip
              key={ip}
              className='mono-text'
              label={ip}
              onDelete={() => onChange({ ...form, trustedIps: trustedIps.filter((x) => x !== ip) })}
            />
          ))}
        </Box>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <TextField
            size='small'
            label='Agregar IP'
            placeholder='190.10.20.30'
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              add(input)
            }}
          />
          <Button variant='outlined' disabled={!input.trim()} onClick={() => add(input)}>
            Agregar
          </Button>
          <Button variant='outlined' color='success' onClick={() => void addMine()}>
            Agregar mi IP actual
          </Button>
        </Box>
        {message && (
          <Typography variant='caption' sx={{ display: 'block', mt: 1 }}>
            {message}
          </Typography>
        )}
      </CardContent>
    </Card>
  )
}
