import { useEffect, useMemo, useState } from 'react'
import { Box, CircularProgress, CssBaseline, ThemeProvider, Typography } from '@mui/material'
import { DashboardPage } from './pages/DashboardPage'
import { LoginPage } from './pages/LoginPage'
import { clearMonitorToken, getMonitorToken, monitorApi } from './services/monitorApi'
import { applyAccentCssVars, createCyberTheme } from './theme/cyberTheme'
import { useUiPreferences } from './hooks/useUiPreferences'
import type { MonitorUser } from './types/monitor'

export function App() {
  const [user, setUser] = useState<MonitorUser | null>(null)
  const [checking, setChecking] = useState(true)
  const { prefs, updatePrefs } = useUiPreferences()

  const theme = useMemo(() => createCyberTheme(prefs.accentPreset), [prefs.accentPreset])

  useEffect(() => {
    applyAccentCssVars(prefs.accentPreset)
  }, [prefs.accentPreset])

  useEffect(() => {
    const token = getMonitorToken()
    if (!token) {
      setChecking(false)
      return
    }
    monitorApi
      .me()
      .then((me) => setUser(me))
      .catch(() => clearMonitorToken())
      .finally(() => setChecking(false))
  }, [])

  const handleLogout = () => {
    clearMonitorToken()
    setUser(null)
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      {checking ? (
        <Box
          sx={{
            minHeight: '100vh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 2,
            position: 'relative',
          }}
        >
          <Box className='noc-backdrop' />
          <CircularProgress size={38} thickness={3.5} sx={{ position: 'relative', zIndex: 2 }} />
          <Typography
            className='mono-text'
            variant='caption'
            color='text.secondary'
            sx={{ position: 'relative', zIndex: 2, letterSpacing: '0.14em' }}
          >
            INICIALIZANDO VPS MONITOR...
          </Typography>
        </Box>
      ) : user ? (
        <DashboardPage
          user={user}
          onLogout={handleLogout}
          prefs={prefs}
          onUpdatePrefs={updatePrefs}
        />
      ) : (
        <LoginPage onSuccess={setUser} />
      )}
    </ThemeProvider>
  )
}

export default App
