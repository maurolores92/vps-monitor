import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Box,
  Chip,
  Dialog,
  DialogContent,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  TextField,
  Typography,
} from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import DashboardIcon from '@mui/icons-material/SpaceDashboard'
import HubIcon from '@mui/icons-material/Hub'
import SpeedIcon from '@mui/icons-material/Speed'
import CrisisAlertIcon from '@mui/icons-material/CrisisAlert'
import StorageIcon from '@mui/icons-material/Storage'
import PublicIcon from '@mui/icons-material/Public'
import SettingsIcon from '@mui/icons-material/Settings'
import TvIcon from '@mui/icons-material/Tv'
import PauseIcon from '@mui/icons-material/Pause'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import RefreshIcon from '@mui/icons-material/Refresh'
import ViewInArIcon from '@mui/icons-material/ViewInAr'
import LayersIcon from '@mui/icons-material/Layers'
import PaletteIcon from '@mui/icons-material/Palette'
import BlockIcon from '@mui/icons-material/Block'
import DownloadIcon from '@mui/icons-material/Download'
import type { ContainerMetric } from '../types/monitor'
import type { AccentPresetId } from '../hooks/useUiPreferences'

export type NocRouteId =
  | 'command'
  | 'topology'
  | 'vps'
  | 'incidents'
  | 'databases'
  | 'security'
  | 'blocked-ips'
  | 'settings'

interface CommandItem {
  id: string
  group: string
  label: string
  subtitle?: string
  keywords: string
  icon: ReactNode
  badge?: string
  onSelect: () => void
}

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onNavigate: (route: NocRouteId) => void
  onSelectProject: (project: string) => void
  onInspectContainer: (container: ContainerMetric) => void
  onToggleWallboard: () => void
  onTogglePaused: () => void
  paused: boolean
  onRefresh: () => void
  onChangeAccent: (preset: AccentPresetId) => void
  onOpenInstall?: () => void
  containers: ContainerMetric[]
  projects: string[]
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onSelectProject,
  onInspectContainer,
  onToggleWallboard,
  onTogglePaused,
  paused,
  onRefresh,
  onChangeAccent,
  onOpenInstall,
  containers,
  projects,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
    }
  }, [open])

  const items = useMemo<CommandItem[]>(() => {
    const navItems: CommandItem[] = [
      {
        id: 'nav-command',
        group: 'Pantallas NOC',
        label: 'Centro de Comando (Mission Control)',
        subtitle: 'Resumen global, Health Score y telemetría en vivo',
        keywords: 'inicio overview home comando salud',
        icon: <DashboardIcon fontSize='small' color='primary' />,
        onSelect: () => onNavigate('command'),
      },
      {
        id: 'nav-topology',
        group: 'Pantallas NOC',
        label: 'Topología Viva & Mapa de Infraestructura',
        subtitle: 'Grafo interactivo de nodos, tráfico y dependencias',
        keywords: 'mapa grafo red servicios topologia',
        icon: <HubIcon fontSize='small' color='primary' />,
        onSelect: () => onNavigate('topology'),
      },
      {
        id: 'nav-vps',
        group: 'Pantallas NOC',
        label: 'Consumos & Telemetría VPS',
        subtitle: 'CPU, RAM, Red I/O, Disco y tabla de contenedores',
        keywords: 'vps cpu ram docker contenedores graficas',
        icon: <SpeedIcon fontSize='small' color='primary' />,
        onSelect: () => onNavigate('vps'),
      },
      {
        id: 'nav-incidents',
        group: 'Pantallas NOC',
        label: 'Centro de Incidentes & Anomalías',
        subtitle: 'Alertas activas, anomalías en vivo e historial',
        keywords: 'alertas incidentes critico war room',
        icon: <CrisisAlertIcon fontSize='small' color='error' />,
        onSelect: () => onNavigate('incidents'),
      },
      {
        id: 'nav-databases',
        group: 'Pantallas NOC',
        label: 'Bases de Datos PostgreSQL',
        subtitle: 'Conexiones, IPs públicas, locks y queries en vivo',
        keywords: 'postgres sql db bases datos queries',
        icon: <StorageIcon fontSize='small' color='info' />,
        onSelect: () => onNavigate('databases'),
      },
      {
        id: 'nav-security',
        group: 'Pantallas NOC',
        label: 'Cyber-SOC & Radar Global',
        subtitle: 'Mapa mundial de amenazas por proyecto conectado',
        keywords: 'seguridad ips paises errores 500 400 proyectos borde traefik escaneos mapa',
        icon: <PublicIcon fontSize='small' color='warning' />,
        onSelect: () => onNavigate('security'),
      },
      {
        id: 'nav-blocked-ips',
        group: 'Pantallas NOC',
        label: 'IPs bloqueadas',
        subtitle: 'Qué intentó cada IP y desbloqueo',
        keywords: 'ip ips bloqueadas bloqueo desbloquear ban seguridad intentos urls',
        icon: <BlockIcon fontSize='small' color='error' />,
        onSelect: () => onNavigate('blocked-ips'),
      },
      {
        id: 'nav-settings',
        group: 'Pantallas NOC',
        label: 'Configuración, WhatsApp & Reglas',
        subtitle: 'QR Baileys, reglas automáticas y preferencias UI',
        keywords: 'configuracion whatsapp qr alertas reglas tema sonido',
        icon: <SettingsIcon fontSize='small' />,
        onSelect: () => onNavigate('settings'),
      },
    ]

    const actionItems: CommandItem[] = [
      {
        id: 'act-wallboard',
        group: 'Acciones Rápidas',
        label: 'Activar Modo NOC / Wallboard Fullscreen',
        subtitle: 'Vista panorámica para segundo monitor o TV',
        keywords: 'tv fullscreen wallboard pantalla completa noc',
        icon: <TvIcon fontSize='small' color='secondary' />,
        badge: 'NOC',
        onSelect: onToggleWallboard,
      },
      {
        id: 'act-pause',
        group: 'Acciones Rápidas',
        label: paused ? 'Reanudar Stream WebSocket' : 'Pausar Stream WebSocket',
        subtitle: 'Congela o reanuda la actualización en tiempo real',
        keywords: 'pausar reanudar stream live websocket',
        icon: paused ? <PlayArrowIcon fontSize='small' color='success' /> : <PauseIcon fontSize='small' color='warning' />,
        onSelect: onTogglePaused,
      },
      {
        id: 'act-refresh',
        group: 'Acciones Rápidas',
        label: 'Forzar Refresco Total de Telemetría',
        subtitle: 'Recarga snapshot, historial, BDs y alertas',
        keywords: 'refrescar actualizar recargar sync',
        icon: <RefreshIcon fontSize='small' />,
        onSelect: onRefresh,
      },
      {
        id: 'act-install-pwa',
        group: 'Acciones Rápidas',
        label: 'Descargar / Instalar Aplicación (PWA)',
        subtitle: 'Ejecutar en ventana dedicada sin barra de URL en Chrome',
        keywords: 'descargar instalar app pwa chrome ventana url barra standalone',
        icon: <DownloadIcon fontSize='small' color='primary' />,
        badge: 'APP',
        onSelect: () => onOpenInstall?.(),
      },
      {
        id: 'act-accent-cyan',
        group: 'Temas HUD',
        label: 'Tema: Cyber Cyan',
        keywords: 'tema color cyan azul',
        icon: <PaletteIcon fontSize='small' sx={{ color: '#00e5ff' }} />,
        onSelect: () => onChangeAccent('cyan'),
      },
      {
        id: 'act-accent-violet',
        group: 'Temas HUD',
        label: 'Tema: Electric Violet',
        keywords: 'tema color violeta purpura',
        icon: <PaletteIcon fontSize='small' sx={{ color: '#8b6eff' }} />,
        onSelect: () => onChangeAccent('violet'),
      },
      {
        id: 'act-accent-emerald',
        group: 'Temas HUD',
        label: 'Tema: Emerald Matrix',
        keywords: 'tema color verde emerald matrix',
        icon: <PaletteIcon fontSize='small' sx={{ color: '#00e676' }} />,
        onSelect: () => onChangeAccent('emerald'),
      },
    ]

    const projectItems: CommandItem[] = projects.map((proj) => ({
      id: `proj-${proj}`,
      group: 'Proyectos Activos',
      label: `Aislar Proyecto: ${proj}`,
      subtitle: 'Abrir Consumos VPS filtrado por este proyecto',
      keywords: `proyecto ${proj.toLowerCase()}`,
      icon: <LayersIcon fontSize='small' color='info' />,
      onSelect: () => {
        onSelectProject(proj)
        onNavigate('vps')
      },
    }))

    const containerItems: CommandItem[] = containers.slice(0, 25).map((c) => ({
      id: `cont-${c.shortId}`,
      group: 'Contenedores',
      label: c.displayName || c.name,
      subtitle: `${c.project} · CPU ${c.cpuPercent.toFixed(1)}% · RAM ${Math.round(c.ramUsedMb)} MB`,
      keywords: `contenedor docker ${c.name} ${c.displayName || ''} ${c.project} ${(c.domains || []).join(' ')}`,
      icon: <ViewInArIcon fontSize='small' color={c.state === 'running' ? 'success' : 'error'} />,
      badge: c.state,
      onSelect: () => onInspectContainer(c),
    }))

    return [...navItems, ...actionItems, ...projectItems, ...containerItems]
  }, [
    containers,
    onChangeAccent,
    onInspectContainer,
    onNavigate,
    onRefresh,
    onSelectProject,
    onTogglePaused,
    onToggleWallboard,
    paused,
    projects,
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 14)
    return items
      .filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          (it.subtitle || '').toLowerCase().includes(q) ||
          it.keywords.toLowerCase().includes(q) ||
          it.group.toLowerCase().includes(q),
      )
      .slice(0, 18)
  }, [items, query])

  useEffect(() => {
    setActiveIdx(0)
  }, [query])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(0, i - 1))
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault()
      filtered[activeIdx].onSelect()
      onClose()
    }
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth='sm' slotProps={{ paper: {
        sx: {
          borderRadius: 3,
          overflow: 'hidden',
          mt: -10,
        },
      } }}
    >
      <Box sx={{ p: 1.5, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <TextField autoFocus fullWidth variant='standard' placeholder='Buscar pantalla, contenedor, proyecto o acción...' value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={handleKeyDown} slotProps={{ input: {
            disableUnderline: true,
            startAdornment: (
              <InputAdornment position='start'>
                <SearchIcon sx={{ color: 'primary.main', ml: 0.5 }} />
              </InputAdornment>
            ),
            endAdornment: (
              <InputAdornment position='end'>
                <Chip size='small' label='ESC' variant='outlined' className='mono-text' sx={{ height: 22, fontSize: '0.68rem' }} />
              </InputAdornment>
            ),
            sx: { fontSize: '1rem', py: 0.5 },
          } }}
        />
      </Box>

      <DialogContent sx={{ p: 1, maxHeight: 420 }}>
        {filtered.length === 0 ? (
          <Typography variant='body2' color='text.secondary' align='center' sx={{ py: 5 }}>
            No se encontraron resultados para &ldquo;{query}&rdquo;.
          </Typography>
        ) : (
          <List dense disablePadding>
            {filtered.map((item, idx) => (
              <ListItemButton
                key={item.id}
                selected={idx === activeIdx}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  item.onSelect()
                  onClose()
                }}
                sx={{
                  borderRadius: 2,
                  mb: 0.4,
                  '&.Mui-selected': {
                    bgcolor: 'rgba(var(--noc-accent-rgb), 0.14)',
                    border: '1px solid rgba(var(--noc-accent-rgb), 0.3)',
                  },
                }}
              >
                <ListItemIcon sx={{ minWidth: 36 }}>{item.icon}</ListItemIcon>
                <ListItemText
                  primary={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Typography variant='body2' noWrap sx={{ fontWeight: 600 }}>
                        {item.label}
                      </Typography>
                      <Typography variant='caption' color='text.secondary' sx={{ opacity: 0.65, fontSize: '0.68rem' }}>
                        {item.group}
                      </Typography>
                    </Box>
                  }
                  secondary={item.subtitle}
                  slotProps={{ secondary: { noWrap: true, sx: { fontSize: '0.74rem' } } }}
                />
                {item.badge && (
                  <Chip
                    size='small'
                    label={item.badge}
                    variant='outlined'
                    color={item.badge === 'running' ? 'success' : item.badge === 'NOC' ? 'secondary' : 'default'}
                    sx={{ height: 20, fontSize: '0.66rem', ml: 1 }}
                  />
                )}
              </ListItemButton>
            ))}
          </List>
        )}
      </DialogContent>
    </Dialog>
  )
}
