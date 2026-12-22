import { useMemo, useState } from 'react'
import {
  Box,
  Chip,
  IconButton,
  LinearProgress,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import VisibilityIcon from '@mui/icons-material/Visibility'
import type { ContainerMetric, HistoryPoint } from '../types/monitor'
import { formatContainerImage } from '../utils/projectMetrics'
import { GlassCard } from './hud/GlassCard'
import { SparklineMini } from './hud/TelemetryIndicators'

interface Props {
  containers: ContainerMetric[]
  history?: HistoryPoint[]
  lockedProject?: string | null
  selectedContainerId: string | null
  onSelectContainer: (shortId: string | null) => void
  onInspectContainer?: (container: ContainerMetric) => void
}

type SortField = 'cpuPercent' | 'ramUsedMb' | 'name'

function getBarColor(pct: number): 'success' | 'warning' | 'error' {
  if (pct >= 85) return 'error'
  if (pct >= 65) return 'warning'
  return 'success'
}

export function ContainersTable({
  containers,
  history = [],
  lockedProject = null,
  selectedContainerId,
  onSelectContainer,
  onInspectContainer,
}: Props) {
  const [search, setSearch] = useState('')
  const [projectFilter, setProjectFilter] = useState('ALL')
  const [stateFilter, setStateFilter] = useState('ALL')
  const [sortBy, setSortBy] = useState<SortField>('ramUsedMb')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const projects = useMemo(
    () => Array.from(new Set(containers.map((c) => c.project))).sort(),
    [containers],
  )

  const recentHistory = useMemo(() => history.slice(-18), [history])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const effectiveProject = lockedProject || (projectFilter !== 'ALL' ? projectFilter : null)
    const list = containers.filter((c) => {
      if (effectiveProject && c.project !== effectiveProject) return false
      if (stateFilter === 'RUNNING' && c.state !== 'running') return false
      if (stateFilter === 'STOPPED' && c.state === 'running') return false
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !(c.displayName || '').toLowerCase().includes(q) &&
        !(c.domains || []).some((d) => d.toLowerCase().includes(q)) &&
        !c.project.toLowerCase().includes(q) &&
        !c.image.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })

    return [...list].sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1
      if (sortBy === 'name') {
        return a.name.localeCompare(b.name) * mul
      }
      return (a[sortBy] - b[sortBy]) * mul
    })
  }, [containers, lockedProject, projectFilter, search, sortBy, sortDir, stateFilter])

  const handleSort = (field: SortField) => {
    if (sortBy === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(field)
      setSortDir('desc')
    }
  }

  return (
    <GlassCard sx={{ p: 0 }}>
      <Box
        sx={{
          p: { xs: 2, sm: 2.5 },
          display: 'flex',
          flexDirection: { xs: 'column', lg: 'row' },
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', lg: 'center' },
          gap: 2,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
        }}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography variant='h6' sx={{ fontSize: { xs: '1.05rem', sm: '1.2rem' }, fontWeight: 700 }}>
            {lockedProject ? `Contenedores de ${lockedProject}` : 'Matriz de Contenedores Docker'}
          </Typography>
          <Typography variant='caption' color='text.secondary'>
            Tocá una fila para aislar su gráfica o el ícono de ojo para abrir el Inspector Deep-Dive
          </Typography>
        </Box>

        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: {
              xs: '1fr 1fr',
              sm: lockedProject ? '1fr 150px' : '1fr 170px 140px',
            },
            gap: 1.25,
            width: { xs: '100%', lg: 'auto' },
          }}
        >
          <TextField
            size='small'
            placeholder='Buscar contenedor o dominio...'
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ gridColumn: { xs: '1 / -1', sm: 'auto' }, minWidth: { sm: 210 } }}
          />
          {!lockedProject && (
            <TextField
              select
              size='small'
              label='Proyecto'
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <MenuItem value='ALL'>Todos</MenuItem>
              {projects.map((p) => (
                <MenuItem key={p} value={p}>
                  {p}
                </MenuItem>
              ))}
            </TextField>
          )}
          <TextField
            select
            size='small'
            label='Estado'
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            sx={{ gridColumn: lockedProject ? { xs: '1 / -1', sm: 'auto' } : 'auto' }}
          >
            <MenuItem value='ALL'>Todos</MenuItem>
            <MenuItem value='RUNNING'>Corriendo</MenuItem>
            <MenuItem value='STOPPED'>Detenidos</MenuItem>
          </TextField>
        </Box>
      </Box>

      {/* Mobile Cards */}
      <Box sx={{ display: { xs: 'block', md: 'none' }, p: 1.5 }}>
        {filtered.length === 0 ? (
          <Typography variant='body2' color='text.secondary' align='center' sx={{ py: 4 }}>
            No se encontraron contenedores con los filtros aplicados.
          </Typography>
        ) : (
          <Stack spacing={1.5}>
            {filtered.map((c) => {
              const isSelected = selectedContainerId === c.shortId
              return (
                <Box
                  key={c.id}
                  onClick={() => onSelectContainer(isSelected ? null : c.shortId)}
                  sx={{
                    p: 1.75,
                    borderRadius: 2.5,
                    cursor: 'pointer',
                    border: '1px solid',
                    borderColor: isSelected ? 'primary.main' : 'rgba(255,255,255,0.09)',
                    bgcolor: isSelected ? 'rgba(var(--noc-accent-rgb), 0.1)' : 'rgba(6, 11, 24, 0.55)',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 1 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant='subtitle2' noWrap sx={{ fontWeight: 700 }}>
                        {c.displayName || c.name}
                      </Typography>
                      <Typography className='mono-text' variant='caption' color='text.secondary' noWrap sx={{ display: 'block' }}>
                        {c.project} · {c.shortId}
                      </Typography>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <Chip
                        size='small'
                        color={c.state === 'running' ? 'success' : 'error'}
                        label={c.state}
                      />
                      {onInspectContainer && (
                        <IconButton
                          size='small'
                          onClick={(e) => {
                            e.stopPropagation()
                            onInspectContainer(c)
                          }}
                          aria-label='Inspeccionar contenedor'
                        >
                          <VisibilityIcon fontSize='small' color='primary' />
                        </IconButton>
                      )}
                    </Box>
                  </Box>

                  <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5, mb: 1 }}>
                    <Box>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.35 }}>
                        <Typography variant='caption' color='text.secondary'>CPU</Typography>
                        <Typography className='mono-text' variant='caption' sx={{ fontWeight: 700 }}>
                          {c.cpuPercent.toFixed(2)}%
                        </Typography>
                      </Box>
                      <LinearProgress
                        variant='determinate'
                        value={Math.min(100, c.cpuPercent)}
                        color={getBarColor(c.cpuPercent)}
                        sx={{ height: 5, borderRadius: 3 }}
                      />
                    </Box>
                    <Box>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.35 }}>
                        <Typography variant='caption' color='text.secondary'>RAM</Typography>
                        <Typography className='mono-text' variant='caption' sx={{ fontWeight: 700 }}>
                          {c.ramUsedMb.toFixed(0)} MB
                        </Typography>
                      </Box>
                      <LinearProgress
                        variant='determinate'
                        value={Math.min(100, c.ramPercent)}
                        color={getBarColor(c.ramPercent)}
                        sx={{ height: 5, borderRadius: 3 }}
                      />
                    </Box>
                  </Box>

                  <Box sx={{ display: 'flex', justifyContent: 'space-between', color: 'text.secondary', gap: 1, flexWrap: 'wrap' }}>
                    <Typography className='mono-text' variant='caption'>
                      Net ↓{c.netRxMb.toFixed(1)} ↑{c.netTxMb.toFixed(1)} MB
                    </Typography>
                    <Typography className='mono-text' variant='caption'>
                      Disk R{c.blockReadMb.toFixed(1)} W{c.blockWriteMb.toFixed(1)} MB
                    </Typography>
                  </Box>
                </Box>
              )
            })}
          </Stack>
        )}
      </Box>

      {/* Desktop Table */}
      <TableContainer sx={{ display: { xs: 'none', md: 'block' } }}>
        <Table size='small'>
          <TableHead>
            <TableRow>
              <TableCell>
                <TableSortLabel
                  active={sortBy === 'name'}
                  direction={sortBy === 'name' ? sortDir : 'asc'}
                  onClick={() => handleSort('name')}
                >
                  Contenedor / Dominios
                </TableSortLabel>
              </TableCell>
              <TableCell>Proyecto</TableCell>
              <TableCell>Estado</TableCell>
              <TableCell sx={{ minWidth: 140 }}>
                <TableSortLabel
                  active={sortBy === 'cpuPercent'}
                  direction={sortBy === 'cpuPercent' ? sortDir : 'desc'}
                  onClick={() => handleSort('cpuPercent')}
                >
                  CPU %
                </TableSortLabel>
              </TableCell>
              <TableCell>Tendencia</TableCell>
              <TableCell sx={{ minWidth: 175 }}>
                <TableSortLabel
                  active={sortBy === 'ramUsedMb'}
                  direction={sortBy === 'ramUsedMb' ? sortDir : 'desc'}
                  onClick={() => handleSort('ramUsedMb')}
                >
                  RAM Usada
                </TableSortLabel>
              </TableCell>
              <TableCell align='right'>Red / Disco</TableCell>
              <TableCell align='right'>PIDs</TableCell>
              {onInspectContainer && <TableCell align='center'>HUD</TableCell>}
            </TableRow>
          </TableHead>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={onInspectContainer ? 9 : 8} align='center' sx={{ py: 4 }}>
                  <Typography variant='body2' color='text.secondary'>
                    No se encontraron contenedores con los filtros aplicados.
                  </Typography>
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((c) => {
                const isSelected = selectedContainerId === c.shortId
                const sparkValues = recentHistory.map((pt) => pt.perContainer[c.shortId]?.cpuPercent || 0)
                return (
                  <TableRow
                    key={c.id}
                    hover
                    selected={isSelected}
                    onClick={() => onSelectContainer(isSelected ? null : c.shortId)}
                    sx={{ cursor: 'pointer' }}
                  >
                    <TableCell>
                      <Typography variant='body2' sx={{ fontWeight: 700 }}>
                        {c.displayName || c.name}
                      </Typography>
                      {c.displayName && c.displayName !== c.name && (
                        <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ display: 'block' }}>
                          {c.name}
                        </Typography>
                      )}
                      {c.domains && c.domains.length > 0 && (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, my: 0.35 }}>
                          {c.domains.map((domain) => (
                            <Chip
                              key={domain}
                              size='small'
                              color='info'
                              variant='outlined'
                              label={domain}
                              sx={{ height: 20, fontSize: '0.68rem' }}
                            />
                          ))}
                        </Box>
                      )}
                      {formatContainerImage(c.image) && (
                        <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ fontSize: '0.68rem' }}>
                          {formatContainerImage(c.image)}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size='small' variant='outlined' label={c.project} />
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.35 }}>
                        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                          <Chip
                            size='small'
                            color={c.state === 'running' ? 'success' : 'error'}
                            label={c.state}
                            sx={{ height: 22 }}
                          />
                          {c.health && (
                            <Chip
                              size='small'
                              variant='outlined'
                              color={c.health.toLowerCase() === 'unhealthy' ? 'error' : 'success'}
                              label={c.health}
                              sx={{ height: 20, fontSize: '0.66rem' }}
                            />
                          )}
                        </Box>
                        <Typography variant='caption' color='text.secondary'>
                          {c.status}
                        </Typography>
                      </Box>
                    </TableCell>
                    <TableCell>
                      <Typography className='mono-text' variant='body2' sx={{ fontWeight: 700 }}>
                        {c.cpuPercent.toFixed(2)}%
                      </Typography>
                      <LinearProgress
                        variant='determinate'
                        value={Math.min(100, c.cpuPercent)}
                        color={getBarColor(c.cpuPercent)}
                        sx={{ height: 5, borderRadius: 3, mt: 0.5 }}
                      />
                    </TableCell>
                    <TableCell>
                      <SparklineMini
                        values={sparkValues}
                        width={68}
                        height={22}
                        color={c.cpuPercent >= 75 ? '#ff3b5c' : '#00e5ff'}
                      />
                    </TableCell>
                    <TableCell>
                      <Typography className='mono-text' variant='body2' sx={{ fontWeight: 700 }}>
                        {c.ramUsedMb.toFixed(1)} MB{' '}
                        <Typography component='span' variant='caption' color='text.secondary'>
                          ({c.ramPercent.toFixed(1)}%)
                        </Typography>
                      </Typography>
                      <LinearProgress
                        variant='determinate'
                        value={Math.min(100, c.ramPercent)}
                        color={getBarColor(c.ramPercent)}
                        sx={{ height: 5, borderRadius: 3, mt: 0.5 }}
                      />
                    </TableCell>
                    <TableCell align='right'>
                      <Typography className='mono-text' variant='caption' sx={{ display: 'block' }}>
                        ↓{c.netRxMb.toFixed(1)} / ↑{c.netTxMb.toFixed(1)} MB
                      </Typography>
                      <Typography className='mono-text' variant='caption' color='text.secondary'>
                        R {c.blockReadMb.toFixed(1)} / W {c.blockWriteMb.toFixed(1)} MB
                      </Typography>
                    </TableCell>
                    <TableCell align='right' className='mono-text'>
                      {c.pids}
                    </TableCell>
                    {onInspectContainer && (
                      <TableCell align='center'>
                        <Tooltip title='Abrir Inspector Deep-Dive'>
                          <IconButton
                            size='small'
                            color='primary'
                            onClick={(e) => {
                              e.stopPropagation()
                              onInspectContainer(c)
                            }}
                          >
                            <VisibilityIcon fontSize='small' />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    )}
                  </TableRow>
                )
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </GlassCard>
  )
}
