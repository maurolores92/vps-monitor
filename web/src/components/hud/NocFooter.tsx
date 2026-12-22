import { Box, Link, Typography } from '@mui/material'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import CodeIcon from '@mui/icons-material/Code'

interface NocFooterProps {
  compact?: boolean
}

export function NocFooter({ compact = false }: NocFooterProps) {
  const year = new Date().getFullYear()

  return (
    <Box
      component='footer'
      sx={{
        mt: compact ? 2.5 : 4,
        pt: compact ? 1.5 : 2,
        pb: compact ? 1 : 2.5,
        px: { xs: 1.5, sm: 2.5 },
        borderTop: '1px solid rgba(148, 163, 184, 0.12)',
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
        position: 'relative',
        zIndex: 2,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', justifyContent: 'center' }}>
        <Typography variant='caption' color='text.secondary' className='mono-text' sx={{ fontSize: '0.72rem' }}>
          © {year} VPS Monitor
        </Typography>
        <Typography variant='caption' color='text.secondary' sx={{ opacity: 0.45 }}>
          ·
        </Typography>
        <Typography variant='caption' color='text.secondary' sx={{ fontSize: '0.75rem' }}>
          Este software es hecho por{' '}
          <Link
            href='https://codewithmauricio.tech'
            target='_blank'
            rel='noopener noreferrer'
            underline='none'
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.45,
              px: 0.9,
              py: 0.2,
              ml: 0.35,
              borderRadius: '6px',
              fontWeight: 700,
              color: 'primary.main',
              border: '1px solid rgba(var(--noc-accent-rgb), 0.3)',
              bgcolor: 'rgba(var(--noc-accent-rgb), 0.08)',
              transition: 'all 0.2s ease',
              '&:hover': {
                bgcolor: 'rgba(var(--noc-accent-rgb), 0.18)',
                borderColor: 'primary.main',
                boxShadow: '0 0 16px -4px rgba(var(--noc-accent-rgb), 0.65)',
              },
            }}
          >
            <CodeIcon sx={{ fontSize: 13 }} />
            MauroDEV
            <OpenInNewIcon sx={{ fontSize: 11, opacity: 0.85 }} />
          </Link>
        </Typography>
      </Box>

      <Typography
        variant='caption'
        className='mono-text'
        sx={{ fontSize: '0.68rem', color: 'text.secondary', opacity: 0.72 }}
      >
        codewithmauricio.tech · OBSIDIAN TELEMETRY UI
      </Typography>
    </Box>
  )
}
