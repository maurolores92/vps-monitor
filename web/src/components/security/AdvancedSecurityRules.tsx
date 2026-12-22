import { Box, Card, CardContent, CardHeader, FormControlLabel, Grid, Switch, TextField } from '@mui/material'
import ShieldIcon from '@mui/icons-material/Shield'
import type { AlertRulesConfig } from '../../types/monitor'

interface Props {
  form: AlertRulesConfig
  onChange: (next: AlertRulesConfig) => void
}

type BoolKey = 'remoteLoginWatchEnabled' | 'dockerChangesEnabled' | 'groupAlertsByIp' | 'dailySummaryEnabled'

const TOGGLES: Array<{ key: BoolKey; label: string }> = [
  { key: 'remoteLoginWatchEnabled', label: 'Logins sospechosos en los proyectos (admin desde IP nueva, éxito tras fallos, país no permitido)' },
  { key: 'dockerChangesEnabled', label: 'Cambios en Docker (contenedor fuera de Coolify, privilegiado, puerto público)' },
  { key: 'groupAlertsByIp', label: 'Agrupar en un solo WhatsApp las alertas de una misma IP' },
  { key: 'dailySummaryEnabled', label: 'Resumen diario por WhatsApp' },
]

const toInt = (value: string, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** Reglas de seguridad avanzadas (detecciones sobre los proyectos, Docker y reportes). */
export function AdvancedSecurityRules({ form, onChange }: Props) {
  return (
    <Card variant='outlined'>
      <CardHeader avatar={<ShieldIcon color='primary' />} title='Detección avanzada y reportes' />
      <CardContent>
        <Grid container spacing={1.5}>
          {TOGGLES.map(({ key, label }) => (
            <Grid size={{ xs: 12, md: 6 }} key={key}>
              <FormControlLabel
                control={
                  <Switch checked={Boolean(form[key])} onChange={(e) => onChange({ ...form, [key]: e.target.checked })} />
                }
                label={label}
              />
            </Grid>
          ))}
          <Grid size={{ xs: 12 }}>
            <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
              <TextField
                size='small'
                type='number'
                label='Accesos sin permiso / 10 min'
                value={form.permissionDenyThreshold}
                onChange={(e) => onChange({ ...form, permissionDenyThreshold: toInt(e.target.value, form.permissionDenyThreshold) })}
                sx={{ width: { xs: '100%', sm: 220 } }}
              />
              <TextField
                size='small'
                type='number'
                label='Hora del resumen (0-23)'
                value={form.dailySummaryHour}
                disabled={!form.dailySummaryEnabled}
                onChange={(e) => onChange({ ...form, dailySummaryHour: toInt(e.target.value, form.dailySummaryHour) })}
                sx={{ width: { xs: '100%', sm: 190 } }}
              />
            </Box>
          </Grid>
        </Grid>
      </CardContent>
    </Card>
  )
}
