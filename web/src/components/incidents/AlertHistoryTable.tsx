import { useState } from 'react'
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from '@mui/material'
import VisibilityIcon from '@mui/icons-material/Visibility'
import { useTelemetry } from '../../context/TelemetryContext'
import type { AlertEventItem, AlertSeverity } from '../../types/monitor'
import { IpBlockButton } from '../security/IpBlockButton'

interface Props {
  items: AlertEventItem[]
  trustedIps: string[]
  /** Muestra solo las alertas de esa IP. */
  onFilterIp: (ip: string) => void
}

/** Texto que se corta con "…" al pasar de `lines` renglones. */
const clamp = (lines: number) => ({
  display: '-webkit-box',
  WebkitLineClamp: lines,
  WebkitBoxOrient: 'vertical' as const,
  overflow: 'hidden',
  overflowWrap: 'anywhere' as const,
})

function getSeverityMeta(severity: AlertSeverity) {
  switch (severity) {
    case 'critical':
      return { color: 'error' as const, label: 'Crítica', hex: '#ff3b5c' }
    case 'warning':
      return { color: 'warning' as const, label: 'Advertencia', hex: '#ffb300' }
    case 'resolved':
      return { color: 'success' as const, label: 'Resuelta', hex: '#00e676' }
    default:
      return { color: 'info' as const, label: 'Info', hex: '#38bdf8' }
  }
}

function getDeliveryStatus(item: AlertEventItem) {
  if (item.sentViaWhatsapp) return { color: 'success' as const, label: 'Enviada', reason: 'Enviada por WhatsApp' }
  if (item.whatsappError) return { color: 'error' as const, label: 'Error WA', reason: item.whatsappError }
  if (item.whatsappSuppressedReason) {
    return { color: 'default' as const, label: 'Filtrada', reason: item.whatsappSuppressedReason }
  }
  return { color: 'default' as const, label: 'Solo log', reason: 'Solo quedó registrada en el panel' }
}

/** Los mensajes usan *negrita* de WhatsApp: en el panel se muestran sin asteriscos. */
const toPlainText = (message: string) => message.replace(/\*([^*\n]+)\*/g, '$1')

function AlertDetailDialog({ item, onClose }: { item: AlertEventItem; onClose: () => void }) {
  const sev = getSeverityMeta(item.severity)
  const status = getDeliveryStatus(item)
  const facts: Array<[string, string]> = [
    ['Fecha', new Date(item.createdAt).toLocaleString('es-AR')],
    ['Origen', `${item.source} · ${item.category === 'security' ? 'Seguridad' : 'Infraestructura'}`],
    ['IP', item.ip || '—'],
    ['WhatsApp', status.reason],
  ]

  return (
    <Dialog open onClose={onClose} maxWidth='sm' fullWidth>
      <DialogTitle sx={{ display: 'flex', gap: 1, alignItems: 'center', pr: 3 }}>
        <Chip size='small' color={sev.color} label={sev.label} />
        <Box component='span' sx={{ overflowWrap: 'anywhere' }}>
          {item.title}
        </Box>
      </DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 2, rowGap: 0.75, mb: 2 }}>
          {facts.map(([label, value]) => (
            <Box key={label} sx={{ display: 'contents' }}>
              <Typography variant='caption' color='text.secondary'>
                {label}
              </Typography>
              <Typography variant='body2' sx={{ overflowWrap: 'anywhere' }}>
                {value}
              </Typography>
            </Box>
          ))}
        </Box>
        <Typography variant='body2' sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
          {toPlainText(item.message)}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cerrar</Button>
      </DialogActions>
    </Dialog>
  )
}

/** Historial de alertas: cada fila ocupa como máximo dos renglones; el mensaje completo va en un modal. */
export function AlertHistoryTable({ items, trustedIps, onFilterIp }: Props) {
  const { securityProjects } = useTelemetry()
  const [detail, setDetail] = useState<AlertEventItem | null>(null)

  return (
    <>
      <TableContainer>
        <Table size='small' sx={{ '& td': { verticalAlign: 'middle' } }}>
          <TableHead>
            <TableRow>
              <TableCell>Fecha / Hora</TableCell>
              <TableCell>Severidad</TableCell>
              <TableCell>Origen</TableCell>
              <TableCell>Evento</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell align='right'>Acciones</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} align='center' sx={{ py: 5 }}>
                  <Typography variant='body2' color='text.secondary'>
                    No hay alertas registradas para los filtros seleccionados.
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              items.map((item) => {
                const sev = getSeverityMeta(item.severity)
                const status = getDeliveryStatus(item)
                const date = new Date(item.createdAt)
                const canBlock =
                  Boolean(item.ip) &&
                  !trustedIps.includes(String(item.ip)) &&
                  Boolean(securityProjects?.some((p) => p.id === item.targetId && p.canBlockIps))
                return (
                  <TableRow key={item.id} hover>
                    <TableCell className='mono-text' sx={{ whiteSpace: 'nowrap', fontSize: '0.76rem' }}>
                      <div>{date.toLocaleDateString('es-AR')}</div>
                      <Box sx={{ color: 'text.secondary' }}>{date.toLocaleTimeString('es-AR')}</Box>
                    </TableCell>
                    <TableCell>
                      <Chip size='small' color={sev.color} label={sev.label} />
                    </TableCell>
                    <TableCell sx={{ maxWidth: 200 }}>
                      <Typography variant='body2' noWrap sx={{ fontWeight: 600 }}>
                        {item.source}
                      </Typography>
                      <Typography variant='caption' color='text.secondary' noWrap component='div'>
                        {item.category === 'security' ? 'Seguridad' : 'Infraestructura'}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ minWidth: 220 }}>
                      <Typography
                        variant='body2'
                        title={item.title}
                        sx={{ fontWeight: 600, ...clamp(item.ip ? 1 : 2) }}
                      >
                        {item.title}
                      </Typography>
                      {item.ip && (
                        <Tooltip title='Ver solo las alertas de esta IP'>
                          <Box
                            component='button'
                            type='button'
                            className='mono-text'
                            onClick={() => onFilterIp(String(item.ip))}
                            sx={{
                              p: 0,
                              border: 0,
                              background: 'none',
                              cursor: 'pointer',
                              color: 'text.secondary',
                              fontSize: '0.75rem',
                              '&:hover': { color: 'primary.main', textDecoration: 'underline' },
                            }}
                          >
                            IP {item.ip}
                          </Box>
                        </Tooltip>
                      )}
                    </TableCell>
                    <TableCell>
                      <Tooltip title={status.reason}>
                        <Chip size='small' variant='outlined' color={status.color} label={status.label} />
                      </Tooltip>
                    </TableCell>
                    <TableCell align='right' sx={{ whiteSpace: 'nowrap' }}>
                      <Tooltip title='Ver detalle del evento'>
                        <IconButton size='small' aria-label='Ver detalle del evento' onClick={() => setDetail(item)}>
                          <VisibilityIcon fontSize='small' />
                        </IconButton>
                      </Tooltip>
                      {canBlock && (
                        <IpBlockButton
                          ip={String(item.ip)}
                          target={String(item.targetId)}
                          defaultReason={item.title}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>
      {detail && <AlertDetailDialog item={detail} onClose={() => setDetail(null)} />}
    </>
  )
}
