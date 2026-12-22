import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import DashboardIcon from '@mui/icons-material/SpaceDashboard'
import HubIcon from '@mui/icons-material/Hub'
import SpeedIcon from '@mui/icons-material/Speed'
import CrisisAlertIcon from '@mui/icons-material/CrisisAlert'
import StorageIcon from '@mui/icons-material/Storage'
import PublicIcon from '@mui/icons-material/Public'
import SettingsIcon from '@mui/icons-material/Settings'
import SearchIcon from '@mui/icons-material/Search'
import TvIcon from '@mui/icons-material/Tv'
import DownloadIcon from '@mui/icons-material/Download'
import RefreshIcon from '@mui/icons-material/Refresh'
import LogoutIcon from '@mui/icons-material/Logout'
import MenuIcon from '@mui/icons-material/Menu'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import PauseIcon from '@mui/icons-material/Pause'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import DnsIcon from '@mui/icons-material/Dns'
import LayersIcon from '@mui/icons-material/Layers'
import RadarIcon from '@mui/icons-material/Radar'
import { TelemetryProvider, useTelemetry } from '../context/TelemetryContext'
import type { UiPreferences } from '../hooks/useUiPreferences'
import type { ContainerMetric, MonitorUser } from '../types/monitor'
import { formatMbOrGb } from '../utils/projectMetrics'
import { CommandCenterPage } from '../components/CommandCenterPage'
import { TopologyPage } from '../components/TopologyPage'
import { ContainersTable } from '../components/ContainersTable'
import { DatabasesPage } from '../components/DatabasesPage'
import { LiveChartsSection } from '../components/LiveChartsSection'
import { ProjectBreakdownSection, ProjectSummaryCards } from '../components/ProjectBreakdownCards'
import { RemoteSecurityPage } from '../components/RemoteSecurityPage'
import { SettingsPage } from '../components/SettingsPage'
import { VpsSummaryCards } from '../components/VpsSummaryCards'
import BlockIcon from '@mui/icons-material/Block'
import { BlockedIpsPage } from '../components/BlockedIpsPage'
import { IncidentsPage } from '../components/IncidentsPage'
import { ContainerInspectorDrawer } from '../components/ContainerInspectorDrawer'
import { CommandPalette, type NocRouteId } from '../components/CommandPalette'
import { NocWallboardMode } from '../components/NocWallboardMode'
import { InstallPwaModal } from '../components/InstallPwaModal'
import { usePwaInstall } from '../hooks/usePwaInstall'
import { LivePulseBadge } from '../components/hud/TelemetryIndicators'
import { GlassCard } from '../components/hud/GlassCard'
import { NocFooter } from '../components/hud/NocFooter'

interface Props {
  user: MonitorUser
  onLogout: () => void
  prefs: UiPreferences
  onUpdatePrefs: (patch: Partial<UiPreferences>) => void
}

interface NavItemDef {
  id: NocRouteId
  label: string
  shortLabel: string
  icon: ReactNode
}

const NAV_ITEMS: NavItemDef[] = [
  { id: 'command', label: 'Centro de Comando', shortLabel: 'Comando', icon: <DashboardIcon fontSize='small' /> },
  { id: 'topology', label: 'Topología Viva', shortLabel: 'Topología', icon: <HubIcon fontSize='small' /> },
  { id: 'vps', label: 'Consumos & I/O', shortLabel: 'Consumos', icon: <SpeedIcon fontSize='small' /> },
  { id: 'incidents', label: 'Incidentes NOC', shortLabel: 'Incidentes', icon: <CrisisAlertIcon fontSize='small' /> },
  { id: 'databases', label: 'Bases de Datos', shortLabel: 'SQL DB', icon: <StorageIcon fontSize='small' /> },
  { id: 'security', label: 'Cyber-SOC Radar', shortLabel: 'SOC', icon: <PublicIcon fontSize='small' /> },
  { id: 'blocked-ips', label: 'IPs bloqueadas', shortLabel: 'Bloqueos', icon: <BlockIcon fontSize='small' /> },
  { id: 'settings', label: 'Configuración', shortLabel: 'Config', icon: <SettingsIcon fontSize='small' /> },
]

function DashboardShell({ user, onLogout, prefs, onUpdatePrefs }: Props) {
  const theme = useTheme()
  const isDesktop = useMediaQuery(theme.breakpoints.up('lg'))
  const {
    snapshot,
    history,
    projectSummaries,
    whatsappStatus,
    setWhatsappStatus,
    alertsStatus,
    setAlertsStatus,
    databasesStatus,
    setDatabasesStatus,
    connected,
    paused,
    togglePaused,
    error,
    windowMinutes,
    setWindowMinutes,
    refreshAll,
    tickCount,
    ioHistory,
    containerIoRates,
    healthScore,
    healthLabel,
    hasCriticalState,
  } = useTelemetry()

  const [route, setRoute] = useState<NocRouteId>('command')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [wallboardOpen, setWallboardOpen] = useState(false)
  const [installModalOpen, setInstallModalOpen] = useState(false)
  const [selectedProject, setSelectedProject] = useState<string | null>(null)
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null)
  const [inspectedContainerId, setInspectedContainerId] = useState<string | null>(null)

  const { isInstalled, canInstall } = usePwaInstall()

  const sidebarWidth = prefs.sidebarCollapsed ? 76 : 244

  // Global Ctrl+K / Cmd+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const activeProjectSummary = useMemo(() => {
    if (!selectedProject) return null
    return projectSummaries.find((p) => p.project === selectedProject) || null
  }, [projectSummaries, selectedProject])

  const effectiveProject = activeProjectSummary ? selectedProject : null

  const inspectedContainer = useMemo<ContainerMetric | null>(() => {
    if (!inspectedContainerId || !snapshot) return null
    return snapshot.containers.find((c) => c.shortId === inspectedContainerId) || null
  }, [inspectedContainerId, snapshot])

  const activeIncidentsCount = alertsStatus?.activeIncidents?.length || 0

  const handleSelectProject = (project: string | null) => {
    setSelectedProject(project)
    setSelectedContainerId(null)
  }

  const handleInspectContainer = (container: ContainerMetric) => {
    setInspectedContainerId(container.shortId)
  }

  const handleIsolateInCharts = (container: ContainerMetric) => {
    setSelectedProject(null)
    setSelectedContainerId(container.shortId)
    setRoute('vps')
  }

  const renderSidebarContent = (collapsed: boolean) => (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: 'rgba(8, 13, 27, 0.92)',
        backdropFilter: 'blur(20px)',
        borderRight: '1px solid rgba(255, 255, 255, 0.08)',
      }}
    >
      {/* Logo */}
      <Box
        sx={{
          px: collapsed ? 1.5 : 2.25,
          py: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: collapsed ? 'center' : 'space-between',
          gap: 1,
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          minHeight: 64,
        }}
      >
        <Box
          onClick={() => setRoute('command')}
          sx={{ display: 'flex', alignItems: 'center', gap: 1.25, cursor: 'pointer', minWidth: 0 }}
        >
          <Box
            sx={{
              width: 34,
              height: 34,
              borderRadius: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, rgba(var(--noc-accent-rgb), 0.25), rgba(var(--noc-secondary-rgb), 0.25))',
              border: '1px solid rgba(var(--noc-accent-rgb), 0.45)',
              flexShrink: 0,
            }}
          >
            <RadarIcon sx={{ color: 'primary.main', fontSize: 20 }} />
          </Box>
          {!collapsed && (
            <Box sx={{ minWidth: 0 }}>
              <Typography variant='subtitle1' noWrap sx={{ fontWeight: 700, lineHeight: 1.1 }}>
                VPS Monitor
              </Typography>
              <Typography className='mono-text' variant='caption' color='primary.main' sx={{ fontSize: '0.64rem', letterSpacing: '0.1em' }}>
                TELEMETRY OPS
              </Typography>
            </Box>
          )}
        </Box>
        {isDesktop && !collapsed && (
          <IconButton
            size='small'
            onClick={() => onUpdatePrefs({ sidebarCollapsed: true })}
            aria-label='Colapsar menú'
          >
            <ChevronLeftIcon fontSize='small' />
          </IconButton>
        )}
      </Box>

      {/* Nav Items */}
      <List sx={{ px: 1.25, py: 1.5, flex: 1 }}>
        {NAV_ITEMS.map((item) => {
          const isActive = route === item.id
          const showIncidentBadge = item.id === 'incidents' && activeIncidentsCount > 0
          const showWaOk = item.id === 'settings' && whatsappStatus?.status === 'connected'
          const btn = (
            <ListItemButton
              key={item.id}
              selected={isActive}
              onClick={() => {
                setRoute(item.id)
                setMobileNavOpen(false)
              }}
              sx={{
                position: 'relative',
                borderRadius: 2.25,
                mb: 0.6,
                px: collapsed ? 1.5 : 1.75,
                py: 1.1,
                justifyContent: collapsed ? 'center' : 'flex-start',
                overflow: 'hidden',
                '&.Mui-selected': {
                  bgcolor: 'rgba(var(--noc-accent-rgb), 0.12)',
                  color: 'primary.main',
                  '&:hover': { bgcolor: 'rgba(var(--noc-accent-rgb), 0.18)' },
                },
              }}
            >
              {isActive && (
                <Box
                  sx={{
                    position: 'absolute',
                    left: 0,
                    top: 6,
                    bottom: 6,
                    width: 3,
                    borderRadius: 3,
                    background: 'var(--noc-accent)',
                    boxShadow: '0 0 12px var(--noc-accent)',
                  }}
                />
              )}
              <ListItemIcon
                sx={{
                  minWidth: collapsed ? 0 : 36,
                  color: isActive ? 'primary.main' : 'text.secondary',
                  justifyContent: 'center',
                }}
              >
                {showIncidentBadge ? (
                  <Badge badgeContent={activeIncidentsCount} color='error'>
                    {item.icon}
                  </Badge>
                ) : (
                  item.icon
                )}
              </ListItemIcon>
              {!collapsed && (
                <ListItemText
                  primary={item.label}
                  slotProps={{
                    primary: {
                      noWrap: true,
                      sx: {
                        fontSize: '0.86rem',
                        fontWeight: isActive ? 700 : 500,
                      },
                    },
                  }}
                />
              )}
              {!collapsed && showWaOk && (
                <Chip size='small' color='success' label='WA' sx={{ height: 18, fontSize: '0.62rem' }} />
              )}
            </ListItemButton>
          )

          return collapsed ? (
            <Tooltip key={item.id} title={item.label} placement='right' arrow>
              {btn}
            </Tooltip>
          ) : (
            btn
          )
        })}
      </List>

      {/* Sidebar Bottom Controls */}
      <Box sx={{ p: 1.5, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
        {isDesktop && collapsed ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <Tooltip title='Expandir menú' placement='right'>
              <IconButton size='small' onClick={() => onUpdatePrefs({ sidebarCollapsed: false })}>
                <ChevronRightIcon fontSize='small' />
              </IconButton>
            </Tooltip>
            <Tooltip title='Modo NOC Wallboard' placement='right'>
              <IconButton size='small' color='secondary' onClick={() => setWallboardOpen(true)}>
                <TvIcon fontSize='small' />
              </IconButton>
            </Tooltip>
          </Box>
        ) : (
          <Stack spacing={1}>
            <Button
              fullWidth
              size='small'
              variant='outlined'
              color='secondary'
              startIcon={<TvIcon />}
              onClick={() => {
                setMobileNavOpen(false)
                setWallboardOpen(true)
              }}
            >
              Modo NOC / TV
            </Button>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 0.5, pt: 0.5 }}>
              <Typography className='mono-text' variant='caption' color='text.secondary' noWrap>
                OP: {user.username}
              </Typography>
              <Tooltip title='Cerrar sesión'>
                <IconButton size='small' onClick={onLogout} aria-label='Cerrar sesión'>
                  <LogoutIcon fontSize='small' />
                </IconButton>
              </Tooltip>
            </Box>
          </Stack>
        )}
      </Box>
    </Box>
  )

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', position: 'relative' }}>
      <Box className='noc-backdrop' data-alert={hasCriticalState ? 'critical' : 'normal'} />

      {/* Desktop Fixed Sidebar Rail */}
      {isDesktop && (
        <Box
          component='aside'
          sx={{
            width: sidebarWidth,
            flexShrink: 0,
            position: 'fixed',
            top: 0,
            bottom: 0,
            left: 0,
            zIndex: 20,
            transition: 'width 0.22s ease',
          }}
        >
          {renderSidebarContent(prefs.sidebarCollapsed)}
        </Box>
      )}

      {/* Mobile Navigation Drawer */}
      <Drawer open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} slotProps={{ paper: { sx: { width: 260, bgcolor: 'transparent', boxShadow: 'none' } } }}
      >
        {renderSidebarContent(false)}
      </Drawer>

      {/* Main Content Shell */}
      <Box
        sx={{
          flex: 1,
          minWidth: 0,
          ml: isDesktop ? `${sidebarWidth}px` : 0,
          transition: 'margin-left 0.22s ease',
          display: 'flex',
          flexDirection: 'column',
          minHeight: '100vh',
          position: 'relative',
          zIndex: 2,
        }}
      >
        {/* Slim Glass Top Telemetry Bar */}
        <Box
          component='header'
          sx={{
            position: 'sticky',
            top: 0,
            zIndex: 15,
            minHeight: 64,
            px: { xs: 1.5, sm: 3 },
            py: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1.5,
            bgcolor: 'rgba(6, 10, 22, 0.78)',
            backdropFilter: 'blur(18px)',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
            {!isDesktop && (
              <IconButton onClick={() => setMobileNavOpen(true)} edge='start' aria-label='Abrir menú'>
                <MenuIcon />
              </IconButton>
            )}
            <LivePulseBadge connected={connected} paused={paused} pulseKey={tickCount} />
            <Chip
              size='small'
              variant='outlined'
              color={hasCriticalState ? 'error' : healthScore >= 88 ? 'success' : 'warning'}
              label={`${healthLabel} ${healthScore}`}
              className='mono-text'
              onClick={() => setRoute('command')}
              sx={{ display: { xs: 'none', sm: 'inline-flex' }, height: 26, fontSize: '0.72rem' }}
            />
            {activeIncidentsCount > 0 && (
              <Chip
                size='small'
                color='error'
                icon={<CrisisAlertIcon className='noc-beacon-blink' />}
                label={`${activeIncidentsCount} inc.`}
                onClick={() => setRoute('incidents')}
                sx={{ height: 26 }}
              />
            )}
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {/* Ctrl+K Search Trigger */}
            <Button
              size='small'
              variant='outlined'
              startIcon={<SearchIcon fontSize='small' />}
              onClick={() => setPaletteOpen(true)}
              sx={{
                display: { xs: 'none', md: 'inline-flex' },
                color: 'text.secondary',
                borderColor: 'rgba(255,255,255,0.12)',
                px: 1.5,
                gap: 1,
              }}
            >
              Buscar...
              <Box
                component='kbd'
                className='mono-text'
                sx={{
                  px: 0.7,
                  py: 0.15,
                  borderRadius: 1,
                  bgcolor: 'rgba(255,255,255,0.08)',
                  fontSize: '0.68rem',
                  color: 'text.primary',
                }}
              >
                Ctrl K
              </Box>
            </Button>

            <Tooltip title='Búsqueda rápida (Ctrl+K)'>
              <IconButton
                size='small'
                onClick={() => setPaletteOpen(true)}
                sx={{ display: { xs: 'inline-flex', md: 'none' } }}
                aria-label='Buscar'
              >
                <SearchIcon fontSize='small' />
              </IconButton>
            </Tooltip>

            <Tooltip title={paused ? 'Reanudar stream' : 'Pausar stream'}>
              <IconButton size='small' color={paused ? 'success' : 'warning'} onClick={togglePaused} aria-label={paused ? 'Reanudar' : 'Pausar'}>
                {paused ? <PlayArrowIcon fontSize='small' /> : <PauseIcon fontSize='small' />}
              </IconButton>
            </Tooltip>

            <Tooltip title='Modo NOC Wallboard (TV / Tablet / Mobile)'>
              <IconButton size='small' color='secondary' onClick={() => setWallboardOpen(true)} aria-label='Modo NOC'>
                <TvIcon fontSize='small' />
              </IconButton>
            </Tooltip>

            {/* PWA Install / Descargar App (Standalone sin barra URL) */}
            <Tooltip
              title={
                isInstalled
                  ? 'App instalada (modo ventana dedicada)'
                  : 'Descargar aplicación (eliminar barra de URL en Chrome)'
              }
            >
              <IconButton
                size='small'
                color={canInstall ? 'primary' : isInstalled ? 'default' : 'secondary'}
                onClick={() => setInstallModalOpen(true)}
                aria-label='Descargar app'
                sx={{
                  position: 'relative',
                  ...(canInstall && {
                    bgcolor: 'rgba(var(--noc-accent-rgb), 0.14)',
                    boxShadow: '0 0 10px rgba(var(--noc-accent-rgb), 0.35)',
                    '&:hover': { bgcolor: 'rgba(var(--noc-accent-rgb), 0.25)' },
                  }),
                }}
              >
                <DownloadIcon fontSize='small' />
                {canInstall && (
                  <Box
                    sx={{
                      position: 'absolute',
                      top: 4,
                      right: 4,
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      bgcolor: 'primary.main',
                      boxShadow: '0 0 6px var(--noc-accent)',
                    }}
                  />
                )}
              </IconButton>
            </Tooltip>

            <Tooltip title='Refrescar telemetría'>
              <IconButton size='small' onClick={() => void refreshAll()} aria-label='Refrescar'>
                <RefreshIcon fontSize='small' />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        {/* Active Screen Viewport */}
        <Box
          component='main'
          sx={{
            flex: 1,
            width: '100%',
            maxWidth: 1620,
            mx: 'auto',
            px: { xs: 1.5, sm: 2.5, md: 3.5 },
            pt: { xs: 2, sm: 3 },
          }}
        >
          <Box key={route} className='noc-view-enter'>
            {route === 'command' && (
                <CommandCenterPage
                  onNavigate={setRoute}
                  onInspectContainer={handleInspectContainer}
                />
              )}

              {route === 'topology' && (
                <TopologyPage
                  onInspectContainer={handleInspectContainer}
                  onOpenDatabases={() => setRoute('databases')}
                />
              )}

              {route === 'incidents' && (
                <IncidentsPage onOpenSettings={() => setRoute('settings')} />
              )}

              {route === 'databases' && (
                <DatabasesPage
                  liveData={databasesStatus}
                  onDataChange={setDatabasesStatus}
                />
              )}

              {route === 'security' && <RemoteSecurityPage />}

              {route === 'blocked-ips' && <BlockedIpsPage />}

              {route === 'settings' && (
                <SettingsPage
                  liveStatus={whatsappStatus}
                  onStatusChange={setWhatsappStatus}
                  liveAlertsStatus={alertsStatus}
                  onAlertsStatusChange={setAlertsStatus}
                  prefs={prefs}
                  onUpdatePrefs={onUpdatePrefs}
                />
              )}

              {route === 'vps' && (
                <Stack spacing={2.5}>
                  {error && <Alert severity='error'>{error}</Alert>}

                  {snapshot?.host.mode === 'host-fallback' && (
                    <Alert severity='info' sx={{ borderRadius: 2.5 }}>
                      Modo desarrollo local: no se detectó socket de Docker (<code>/var/run/docker.sock</code>), mostrando métricas del proceso Node y host local.
                    </Alert>
                  )}

                  {snapshot && (
                    <>
                      {/* Scope Filter Strip */}
                      <GlassCard
                        sx={{
                          p: { xs: 1.25, sm: 1.5 },
                          display: 'flex',
                          alignItems: 'center',
                          gap: 1,
                          flexWrap: { xs: 'nowrap', md: 'wrap' },
                          overflowX: { xs: 'auto', md: 'visible' },
                        }}
                      >
                        <Typography className='mono-text' variant='caption' color='text.secondary' sx={{ mr: 0.5, fontWeight: 700, flexShrink: 0 }}>
                          ÁMBITO:
                        </Typography>
                        <Chip
                          icon={<DnsIcon fontSize='small' />}
                          label={`Servidor VPS (${snapshot.host.containersRunning}/${snapshot.host.containersTotal})`}
                          color={effectiveProject === null ? 'primary' : 'default'}
                          variant={effectiveProject === null ? 'filled' : 'outlined'}
                          onClick={() => handleSelectProject(null)}
                          sx={{ flexShrink: 0 }}
                        />
                        {projectSummaries.map((p) => (
                          <Chip
                            key={p.project}
                            icon={<LayersIcon fontSize='small' />}
                            label={`${p.project} · ${formatMbOrGb(p.ramUsedMb)} · ${p.cpuPercent.toFixed(0)}%`}
                            color={effectiveProject === p.project ? 'primary' : 'default'}
                            variant={effectiveProject === p.project ? 'filled' : 'outlined'}
                            onClick={() => handleSelectProject(p.project)}
                            sx={{ flexShrink: 0 }}
                          />
                        ))}
                      </GlassCard>

                      {activeProjectSummary ? (
                        <ProjectSummaryCards
                          projectSummary={activeProjectSummary}
                          host={snapshot.host}
                          connected={connected}
                          onBackToAll={() => handleSelectProject(null)}
                        />
                      ) : (
                        <VpsSummaryCards host={snapshot.host} connected={connected} />
                      )}

                      <LiveChartsSection
                        history={history}
                        ioHistory={ioHistory}
                        containers={snapshot.containers}
                        hostRamTotalMb={snapshot.host.ramTotalMb}
                        selectedProject={effectiveProject}
                        selectedContainerId={selectedContainerId}
                        onClearSelectedContainer={() => setSelectedContainerId(null)}
                        windowMinutes={windowMinutes}
                        onChangeWindowMinutes={setWindowMinutes}
                        paused={paused}
                        onTogglePaused={togglePaused}
                      />

                      {!activeProjectSummary && (
                        <ProjectBreakdownSection
                          projects={projectSummaries}
                          onSelectProject={(project) => handleSelectProject(project)}
                        />
                      )}

                      <ContainersTable
                        containers={snapshot.containers}
                        history={history}
                        lockedProject={effectiveProject}
                        selectedContainerId={selectedContainerId}
                        onSelectContainer={setSelectedContainerId}
                        onInspectContainer={handleInspectContainer}
                      />
                    </>
                  )}
                </Stack>
              )}
          </Box>
        </Box>

        {/* Copyright Footer (MauroDEV -> codewithmauricio.tech) */}
        <NocFooter />
      </Box>

      {/* Container Deep-Dive Slide-Over Inspector */}
      <ContainerInspectorDrawer
        container={inspectedContainer}
        onClose={() => setInspectedContainerId(null)}
        history={history}
        ioRate={inspectedContainer ? containerIoRates[inspectedContainer.shortId] : undefined}
        onIsolateInCharts={handleIsolateInCharts}
      />

      {/* Global Ctrl+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setRoute}
        onSelectProject={(p) => handleSelectProject(p)}
        onInspectContainer={handleInspectContainer}
        onToggleWallboard={() => setWallboardOpen(true)}
        onTogglePaused={togglePaused}
        paused={paused}
        onRefresh={() => void refreshAll()}
        onChangeAccent={(accentPreset) => onUpdatePrefs({ accentPreset })}
        onOpenInstall={() => setInstallModalOpen(true)}
        containers={snapshot?.containers || []}
        projects={projectSummaries.map((p) => p.project)}
      />

      {/* Fullscreen NOC Wallboard Mode */}
      {wallboardOpen && <NocWallboardMode onExit={() => setWallboardOpen(false)} />}

      {/* PWA Standalone Install Dialog */}
      <InstallPwaModal open={installModalOpen} onClose={() => setInstallModalOpen(false)} />
    </Box>
  )
}

export function DashboardPage(props: Props) {
  return (
    <TelemetryProvider
      defaultWindowMinutes={props.prefs.defaultWindowMinutes}
      soundAlertsEnabled={props.prefs.soundAlertsEnabled}
      onUnauthorized={props.onLogout}
    >
      <DashboardShell {...props} />
    </TelemetryProvider>
  )
}
