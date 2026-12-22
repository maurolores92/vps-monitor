import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Chip,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import BlockIcon from '@mui/icons-material/Block'
import RefreshIcon from '@mui/icons-material/Refresh'
import { useTelemetry } from '../context/TelemetryContext'
import { monitorApi } from '../services/monitorApi'
import type { IpBlockItem, RemoteSecurityTarget } from '../types/monitor'
import { GlassCard } from './hud/GlassCard'
import { IpActivityDetail } from './security/IpActivityDetail'

interface BlockRow extends IpBlockItem {
  key: string
  target: RemoteSecurityTarget
  targetLabel: string
}

const formatDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-AR') : '—')
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Error inesperado')

const describeExpiry = (expiresAt: string | null) => {
  if (!expiresAt) return 'Permanente'
  return `${Date.parse(expiresAt) <= Date.now() ? 'Venció' : 'Vence'}: ${formatDate(expiresAt)}`
}

/** IPs bloqueadas en todos los proyectos, con lo que intentó cada una para decidir si desbloquearla. */
export function BlockedIpsPage() {
  const { alertsStatus, securityProjects } = useTelemetry()
  const targets = useMemo(() => (securityProjects || []).filter((p) => p.canBlockIps), [securityProjects])
  const trustedIps = alertsStatus?.config.trustedIps || []
  const [rows, setRows] = useState<BlockRow[]>([])
  const [failures, setFailures] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [targetFilter, setTargetFilter] = useState<'ALL' | RemoteSecurityTarget>('ALL')
  const [search, setSearch] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    const results = await Promise.allSettled(targets.map((t) => monitorApi.getIpBlocks(t.id)))
    const nextRows: BlockRow[] = []
    const nextFailures: string[] = []
    results.forEach((result, i) => {
      const { id, label } = targets[i]
      if (result.status === 'rejected') {
        nextFailures.push(`${label}: ${errorText(result.reason)}`)
        return
      }
      for (const block of result.value.data || []) {
        nextRows.push({ ...block, key: `${id}|${block.ipAddress}`, target: id, targetLabel: label })
      }
    })
    nextRows.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))
    setRows(nextRows)
    setFailures(nextFailures)
    setLoading(false)
  }, [targets])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase()
    return rows.filter(
      (r) =>
        (targetFilter === 'ALL' || r.target === targetFilter) &&
        (!term || `${r.ipAddress} ${r.reason || ''} ${r.blockedBy || ''}`.toLowerCase().includes(term)),
    )
  }, [rows, search, targetFilter])

  const unblock = async (row: BlockRow) => {
    setBusyKey(row.key)
    setFeedback(null)
    try {
      await monitorApi.unblockIp(row.target, row.ipAddress)
      setRows((prev) => prev.filter((r) => r.key !== row.key))
      setFeedback({ severity: 'success', text: `${row.ipAddress} fue desbloqueada en ${row.targetLabel}.` })
    } catch (err: unknown) {
      setFeedback({ severity: 'error', text: `No se pudo desbloquear ${row.ipAddress}: ${errorText(err)}` })
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
        <BlockIcon color='error' />
        <Box sx={{ flex: 1, minWidth: 220 }}>
          <Typography variant='h6' sx={{ fontWeight: 700 }}>
            IPs bloqueadas
          </Typography>
          <Typography variant='caption' color='text.secondary'>
            Mirá qué intentó cada IP antes de decidir si la desbloqueás.
          </Typography>
        </Box>
        <Button startIcon={<RefreshIcon />} disabled={loading} onClick={() => void refresh()}>
          Actualizar
        </Button>
      </Box>

      {feedback && (
        <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
          {feedback.text}
        </Alert>
      )}
      {failures.length > 0 && (
        <Alert severity='warning'>La lista está incompleta. No se pudo consultar {failures.join(' · ')}</Alert>
      )}

      <GlassCard sx={{ p: 0, overflow: 'hidden' }}>
        <Box sx={{ p: 2, display: 'flex', gap: 1.25, flexWrap: 'wrap' }}>
          <ToggleButtonGroup
            size='small'
            exclusive
            value={targetFilter}
            onChange={(_, v) => v && setTargetFilter(v)}
            sx={{ flexWrap: 'wrap' }}
          >
            <ToggleButton value='ALL'>Todos ({rows.length})</ToggleButton>
            {targets.map((t) => (
              <ToggleButton key={t.id} value={t.id}>
                {t.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <TextField
            size='small'
            placeholder='Buscar IP o motivo...'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Box>
        {loading && <LinearProgress />}
        <TableContainer>
          <Table size='small'>
            <TableHead>
              <TableRow>
                <TableCell>IP</TableCell>
                <TableCell>Proyecto</TableCell>
                <TableCell>Motivo</TableCell>
                <TableCell>Bloqueada</TableCell>
                <TableCell align='right'>Acciones</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {!loading && visible.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} align='center' sx={{ py: 5 }}>
                    No hay IPs bloqueadas para mostrar.
                  </TableCell>
                </TableRow>
              )}
              {visible.map((row) => {
                const isOpen = openKey === row.key
                return (
                  <Fragment key={row.key}>
                    <TableRow hover>
                      <TableCell className='mono-text' sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {row.ipAddress}
                        {trustedIps.includes(row.ipAddress) && (
                          <Chip size='small' color='success' label='De confianza' sx={{ ml: 1 }} />
                        )}
                      </TableCell>
                      <TableCell>{row.targetLabel}</TableCell>
                      <TableCell sx={{ maxWidth: 320, overflowWrap: 'anywhere' }}>{row.reason || 'Sin motivo'}</TableCell>
                      <TableCell>
                        <Typography variant='body2'>{formatDate(row.createdAt)}</Typography>
                        <Typography variant='caption' color='text.secondary'>
                          {describeExpiry(row.expiresAt)}
                          {row.blockedBy ? ` · por ${row.blockedBy}` : ''}
                        </Typography>
                      </TableCell>
                      <TableCell align='right' sx={{ whiteSpace: 'nowrap' }}>
                        <Button size='small' aria-expanded={isOpen} onClick={() => setOpenKey(isOpen ? null : row.key)}>
                          {isOpen ? 'Ocultar' : 'Ver intentos'}
                        </Button>
                        <Button
                          size='small'
                          color='warning'
                          variant='outlined'
                          disabled={busyKey !== null}
                          onClick={() => void unblock(row)}
                          sx={{ ml: 1 }}
                        >
                          Desbloquear
                        </Button>
                      </TableCell>
                    </TableRow>
                    {isOpen && (
                      <TableRow>
                        <TableCell colSpan={5}>
                          <IpActivityDetail
                            ip={row.ipAddress}
                            target={row.target}
                            targetLabel={row.targetLabel}
                            blockedAt={row.createdAt}
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </GlassCard>
    </Stack>
  )
}
