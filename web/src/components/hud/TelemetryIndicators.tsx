import { useId } from 'react'
import { Box, Typography } from '@mui/material'

interface LivePulseBadgeProps {
  connected: boolean
  paused?: boolean
  label?: string
  pulseKey?: number
}

export function LivePulseBadge({ connected, paused = false, label, pulseKey }: LivePulseBadgeProps) {
  const color = paused ? '#ffb300' : connected ? '#00e676' : '#ff3b5c'
  const text = label || (paused ? 'PAUSADO' : connected ? 'LIVE WS' : 'OFFLINE')

  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 1,
        px: 1.25,
        py: 0.45,
        borderRadius: '999px',
        border: `1px solid ${color}44`,
        backgroundColor: `${color}14`,
        flexShrink: 0,
      }}
    >
      <Box sx={{ position: 'relative', width: 9, height: 9, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
        {connected && !paused && (
          <Box
            key={pulseKey}
            className='noc-pulse-ring'
            sx={{
              position: 'absolute',
              inset: -2,
              borderRadius: '50%',
              border: `1.5px solid ${color}`,
            }}
          />
        )}
        <Box
          sx={{
            width: 7,
            height: 7,
            borderRadius: '50%',
            bgcolor: color,
            boxShadow: `0 0 8px ${color}`,
          }}
        />
      </Box>
      <Typography
        className='mono-text'
        sx={{
          fontSize: '0.68rem',
          fontWeight: 700,
          letterSpacing: '0.08em',
          color,
          lineHeight: 1,
        }}
      >
        {text}
      </Typography>
    </Box>
  )
}

interface SparklineMiniProps {
  values: number[]
  width?: number
  height?: number
  color?: string
  max?: number
}

export function SparklineMini({
  values,
  width = 88,
  height = 28,
  color = 'var(--noc-accent)',
  max,
}: SparklineMiniProps) {
  const uid = useId().replace(/:/g, '')
  const safeValues = values.length >= 2 ? values : [0, ...values, 0]
  const peak = max ?? Math.max(...safeValues, 1)
  const pad = 2
  const innerW = width - pad * 2
  const innerH = height - pad * 2

  const points = safeValues.map((v, idx) => {
    const x = pad + (idx / Math.max(1, safeValues.length - 1)) * innerW
    const ratio = Math.max(0, Math.min(1, v / (peak || 1)))
    const y = pad + innerH - ratio * innerH
    return [x, y] as const
  })

  const polylinePoints = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const areaPath =
    `M ${points[0][0].toFixed(1)},${(height - pad).toFixed(1)} ` +
    points.map(([x, y]) => `L ${x.toFixed(1)},${y.toFixed(1)}`).join(' ') +
    ` L ${points[points.length - 1][0].toFixed(1)},${(height - pad).toFixed(1)} Z`

  const last = points[points.length - 1]

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id={`spark-${uid}`} x1='0' y1='0' x2='0' y2='1'>
          <stop offset='0%' stopColor={color} stopOpacity='0.36' />
          <stop offset='100%' stopColor={color} stopOpacity='0.0' />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#spark-${uid})`} />
      <polyline
        fill='none'
        stroke={color}
        strokeWidth='1.75'
        strokeLinecap='round'
        strokeLinejoin='round'
        points={polylinePoints}
      />
      <circle cx={last[0]} cy={last[1]} r='2.3' fill={color} />
    </svg>
  )
}
