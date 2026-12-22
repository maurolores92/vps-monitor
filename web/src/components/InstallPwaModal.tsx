import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import DownloadIcon from '@mui/icons-material/Download'
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined'
import DesktopWindowsIcon from '@mui/icons-material/DesktopWindows'
import PhoneAndroidIcon from '@mui/icons-material/PhoneAndroid'
import LaunchIcon from '@mui/icons-material/Launch'
import { usePwaInstall } from '../hooks/usePwaInstall'

interface Props {
  open: boolean
  onClose: () => void
}

export function InstallPwaModal({ open, onClose }: Props) {
  const { isInstalled, canInstall, installApp } = usePwaInstall()

  const handleInstallClick = async () => {
    const result = await installApp()
    if (result === 'accepted') {
      onClose()
    }
  }

  return (
    <Dialog open={open} onClose={onClose} maxWidth='sm' fullWidth slotProps={{ paper: {
        sx: {
          bgcolor: '#0a0f1d',
          backgroundImage:
            'radial-gradient(circle at top right, rgba(0,229,255,0.08), transparent 70%), radial-gradient(circle at bottom left, rgba(124,92,255,0.08), transparent 70%)',
          border: '1px solid rgba(0,229,255,0.22)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.8), 0 0 30px rgba(0,229,255,0.1)',
          borderRadius: 3,
        },
      } }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          pb: 1,
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <Stack direction='row' spacing={1.5} sx={{ alignItems: 'center' }}>
          <Box
            component='img'
            src='/icons/icon.svg'
            alt='NOC Emblem'
            sx={{
              width: 38,
              height: 38,
              borderRadius: 2,
              p: 0.5,
              bgcolor: 'rgba(0,229,255,0.1)',
              border: '1px solid rgba(0,229,255,0.3)',
            }}
          />
          <Box>
            <Typography variant='h6' sx={{ fontWeight: 700, fontSize: '1.05rem', color: '#fff' }}>
              Instalar VPS Monitor
            </Typography>
            <Typography variant='caption' sx={{ color: 'var(--noc-accent)', letterSpacing: 0.8 }}>
              APLICACIÓN INDEPENDIENTE (PWA)
            </Typography>
          </Box>
        </Stack>
        <IconButton size='small' onClick={onClose} sx={{ color: 'text.secondary' }}>
          <CloseIcon fontSize='small' />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ pt: 2.5, pb: 2 }}>
        <Stack spacing={2.5}>
          <Box
            sx={{
              p: 2,
              borderRadius: 2,
              bgcolor: 'rgba(0,229,255,0.04)',
              border: '1px solid rgba(0,229,255,0.14)',
            }}
          >
            <Typography variant='body2' sx={{ color: 'text.primary', fontWeight: 600, mb: 0.5 }}>
              ¿Por qué instalar la aplicación?
            </Typography>
            <Typography variant='body2' sx={{ color: 'text.secondary', fontSize: '0.84rem' }}>
              Al descargar la app desde Chrome, se abre como una ventana dedicada independiente,{' '}
              <strong style={{ color: '#00e5ff' }}>eliminando la barra de direcciones URL</strong>, pestañas y marcadores.
              Ideal para monitores secundarios, salas de control NOC y modo Wallboard de alta resolución.
            </Typography>
          </Box>

          <Stack spacing={1.5}>
            <Stack direction='row' spacing={1.5} sx={{ alignItems: 'flex-start' }}>
              <DesktopWindowsIcon sx={{ color: 'var(--noc-accent)', fontSize: 22, mt: 0.3 }} />
              <Box>
                <Typography variant='subtitle2' sx={{ fontWeight: 600, color: '#fff' }}>
                  En Google Chrome / Edge (Escritorio Windows &amp; Mac):
                </Typography>
                <Typography variant='body2' sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>
                  Haz clic en el botón inferior <strong>"Instalar Ahora"</strong>. Si Chrome no abre el diálogo automáticamente, busca el ícono de descarga / monitor{' '}
                  <Box component='span' sx={{ color: '#00e5ff', fontWeight: 700 }}>
                    [⊕]
                  </Box>{' '}
                  en la barra de direcciones de Chrome, o ve a Menú (⋮) ➔ <em>Guardar y compartir</em> ➔{' '}
                  <em>Instalar VPS Monitor</em>.
                </Typography>
              </Box>
            </Stack>

            <Stack direction='row' spacing={1.5} sx={{ alignItems: 'flex-start' }}>
              <PhoneAndroidIcon sx={{ color: '#7c5cff', fontSize: 22, mt: 0.3 }} />
              <Box>
                <Typography variant='subtitle2' sx={{ fontWeight: 600, color: '#fff' }}>
                  En Móvil / Tablet (Android &amp; iOS):
                </Typography>
                <Typography variant='body2' sx={{ color: 'text.secondary', fontSize: '0.82rem' }}>
                  En Chrome Android presiona Menú (⋮) ➔ <em>Instalar aplicación</em>. En Safari iOS presiona{' '}
                  <em>Compartir</em> ➔ <em>Agregar a pantalla de inicio</em>.
                </Typography>
              </Box>
            </Stack>
          </Stack>

          {isInstalled && (
            <Chip
              icon={<CheckCircleOutlineIcon />}
              label='Esta aplicación ya está instalada en tu equipo'
              color='success'
              variant='outlined'
              sx={{ alignSelf: 'flex-start', py: 0.5 }}
            />
          )}
        </Stack>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2.5, pt: 1, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
        <Button onClick={onClose} sx={{ color: 'text.secondary' }}>
          Cerrar
        </Button>
        {canInstall ? (
          <Button
            variant='contained'
            color='primary'
            startIcon={<DownloadIcon />}
            onClick={handleInstallClick}
            sx={{
              fontWeight: 700,
              boxShadow: '0 0 16px rgba(0,229,255,0.4)',
              background: 'linear-gradient(135deg, #00e5ff 0%, #7c5cff 100%)',
              color: '#020408',
            }}
          >
            Instalar Ahora en Chrome
          </Button>
        ) : isInstalled ? (
          <Button
            variant='outlined'
            color='success'
            startIcon={<CheckCircleOutlineIcon />}
            onClick={onClose}
          >
            App Lista
          </Button>
        ) : (
          <Button
            variant='contained'
            startIcon={<LaunchIcon />}
            onClick={() => {
              // Intento de llamar a installApp si está disponible
              void installApp()
            }}
            sx={{
              bgcolor: 'rgba(0,229,255,0.2)',
              color: '#00e5ff',
              '&:hover': { bgcolor: 'rgba(0,229,255,0.3)' },
            }}
          >
            Ver en Menú de Chrome (⋮)
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
