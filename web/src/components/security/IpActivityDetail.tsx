import { useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Chip,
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
import { monitorApi } from '../../services/monitorApi'
import type { IpActivity, RemoteSecurityTarget } from '../../types/monitor'

interface Props {
  ip: string
  target: RemoteSecurityTarget
  targetLabel: string
  blockedAt: string | null
}

interface Source {
  id: RemoteSecurityTarget
  label: string
  activity: IpActivity | null
  error: string | null
}

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR') : '—')
const statusColor = (status: number) => (status >= 500 ? 'error' : status >= 400 ? 'warning' : 'success')

const load = async (id: RemoteSecurityTarget, label: string, ip: string): Promise<Source> => {
  try {
    return { id, label, activity: await monitorApi.getIpActivity(id, ip), error: null }
  } catch (err: unknown) {
    return { id, label, activity: null, error: err instanceof Error ? err.message : 'No se pudo consultar' }
  }
}

function ActivityTables({ activity, blockedAt }: { activity: IpActivity; blockedAt: string | null }) {
  const [view, setView] = useState<'urls' | 'recent'>('urls')
  const blockedMs = blockedAt ? Date.parse(blockedAt) : null
  const facts = [
    ['Primer registro', formatDate(activity.firstSeenAt)],
    ['Último registro', formatDate(activity.lastSeenAt)],
    ['Logins fallidos / correctos', `${activity.loginFailedCount} / ${activity.loginSuccessCount}`],
    ['Ubicación', [activity.location, activity.ispOrg].filter(Boolean).join(' · ') || '—'],
    ['Usuarios que probó', activity.usernames.join(', ') || 'Ninguno'],
    ['Navegador / herramienta', activity.userAgents.join(' | ') || '—'],
  ]

  return (
    <Stack spacing={1.5}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1fr' }, gap: 1.25 }}>
        {facts.map(([label, value]) => (
          <Box key={label} sx={{ minWidth: 0 }}>
            <Typography variant='caption' color='text.secondary'>
              {label}
            </Typography>
            <Typography variant='body2' sx={{ overflowWrap: 'anywhere' }}>
              {value}
            </Typography>
          </Box>
        ))}
      </Box>

      <ToggleButtonGroup size='small' exclusive value={view} onChange={(_, v) => v && setView(v)}>
        <ToggleButton value='urls'>URLs ({activity.urls.length})</ToggleButton>
        <ToggleButton value='recent'>Intentos ({activity.recent.length})</ToggleButton>
      </ToggleButtonGroup>

      <TableContainer sx={{ maxHeight: 360 }}>
        {view === 'urls' ? (
          <Table size='small' stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>URL</TableCell>
                <TableCell>Respuesta</TableCell>
                <TableCell align='right'>Veces</TableCell>
                <TableCell>Última vez</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {activity.urls.map((u) => (
                <TableRow key={u.path}>
                  <TableCell className='mono-text' sx={{ overflowWrap: 'anywhere' }}>
                    {u.methods.join('/')} {u.path}
                  </TableCell>
                  <TableCell>
                    {u.statusCodes.map((s) => (
                      <Chip key={s} size='small' color={statusColor(s)} label={s} sx={{ mr: 0.5 }} />
                    ))}
                  </TableCell>
                  <TableCell align='right'>{u.count}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(u.lastSeenAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Table size='small' stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>Fecha</TableCell>
                <TableCell>Pedido</TableCell>
                <TableCell>Respuesta</TableCell>
                <TableCell>Usuario</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {activity.recent.map((e, i) => (
                <TableRow key={`${e.createdAt}-${i}`}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {formatDate(e.createdAt)}
                    {blockedMs !== null && Date.parse(e.createdAt) > blockedMs && (
                      <Chip size='small' variant='outlined' label='tras el bloqueo' sx={{ ml: 0.75 }} />
                    )}
                  </TableCell>
                  <TableCell className='mono-text' sx={{ overflowWrap: 'anywhere' }}>
                    {[e.method, `${e.host || ''}${e.path || ''}`].filter(Boolean).join(' ') || e.eventType}
                  </TableCell>
                  <TableCell>
                    {e.statusCode ? <Chip size='small' color={statusColor(e.statusCode)} label={e.statusCode} /> : '—'}
                  </TableCell>
                  <TableCell>{e.usernameAttempted || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </TableContainer>
    </Stack>
  )
}

/** Qué hizo una IP: en el proyecto que la bloqueó y en el borde (todos los dominios). */
export function IpActivityDetail({ ip, target, targetLabel, blockedAt }: Props) {
  const [sources, setSources] = useState<Source[] | null>(null)

  useEffect(() => {
    let active = true
    setSources(null)
    void Promise.all([
      load(target, `Registros de ${targetLabel}`, ip),
      load('edge', 'Registros del borde (todos los dominios, incluye lo posterior al bloqueo)', ip),
    ]).then((next) => {
      if (active) setSources(next)
    })
    return () => {
      active = false
    }
  }, [ip, target, targetLabel])

  if (!sources) return <LinearProgress />

  return (
    <Stack spacing={3} sx={{ py: 1.5 }}>
      {sources.map((s) => (
        <Box key={s.id}>
          <Typography variant='subtitle2' sx={{ mb: 1 }}>
            {s.label}
            {s.activity && ` · ${s.activity.truncated ? 'más de ' : ''}${s.activity.total} registros`}
          </Typography>
          {s.error && <Alert severity='warning'>{s.error}</Alert>}
          {s.activity?.total === 0 && (
            <Typography variant='body2' color='text.secondary'>
              No hay registros guardados de esta IP. Los más viejos se borran con el tiempo.
            </Typography>
          )}
          {s.activity && s.activity.total > 0 && <ActivityTables activity={s.activity} blockedAt={blockedAt} />}
        </Box>
      ))}
    </Stack>
  )
}
