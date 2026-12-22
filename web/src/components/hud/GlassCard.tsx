import { type MouseEvent, type ReactNode } from 'react'
import { Box, type SxProps, type Theme } from '@mui/material'

interface GlassCardProps {
  children: ReactNode
  severity?: 'normal' | 'warning' | 'critical'
  sx?: SxProps<Theme>
  onClick?: () => void
  interactive?: boolean
}

export function GlassCard({
  children,
  severity = 'normal',
  sx,
  onClick,
  interactive = false,
}: GlassCardProps) {
  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    e.currentTarget.style.setProperty('--mouse-x', `${e.clientX - rect.left}px`)
    e.currentTarget.style.setProperty('--mouse-y', `${e.clientY - rect.top}px`)
  }

  return (
    <Box
      className='noc-glass-card'
      data-severity={severity}
      onMouseMove={handleMouseMove}
      onClick={onClick}
      sx={{
        cursor: onClick || interactive ? 'pointer' : 'default',
        ...(onClick || interactive
          ? {
              '&:hover': {
                transform: 'translateY(-2px)',
                borderColor: 'rgba(var(--noc-accent-rgb), 0.36)',
                boxShadow: '0 14px 36px -12px rgba(0, 0, 0, 0.72), 0 0 24px -10px rgba(var(--noc-accent-rgb), 0.25)',
              },
            }
          : {}),
        ...sx,
      }}
    >
      {children}
    </Box>
  )
}
