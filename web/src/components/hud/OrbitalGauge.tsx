import { useEffect, useId, useRef, useState } from 'react'
import { Box, Typography } from '@mui/material'

interface AnimatedNumberProps {
  value: number
  decimals?: number
  prefix?: string
  suffix?: string
  durationMs?: number
}

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  durationMs = 420,
}: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value)
  const prevRef = useRef(value)

  useEffect(() => {
    const from = prevRef.current
    const to = Number.isFinite(value) ? value : 0
    if (Math.abs(to - from) < 0.001) {
      setDisplay(to)
      prevRef.current = to
      return
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
        document.body.getAttribute('data-reduced-effects') === 'true')

    if (prefersReduced) {
      setDisplay(to)
      prevRef.current = to
      return
    }

    let rafId = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(from + (to - from) * eased)
      if (progress < 1) {
        rafId = requestAnimationFrame(tick)
      } else {
        prevRef.current = to
      }
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      prevRef.current = to
    }
  }, [value, durationMs])

  const formatted = Number.isFinite(display) ? display.toFixed(decimals) : '0'
  return (
    <span className='mono-text tabular-nums'>
      {prefix}
      {formatted}
      {suffix}
    </span>
  )
}

interface OrbitalGaugeProps {
  value: number // 0..100
  size?: number
  strokeWidth?: number
  label: string
  sublabel?: string
  displayValue?: string
  color?: string
  showTicks?: boolean
}

export function OrbitalGauge({
  value,
  size = 140,
  strokeWidth = 10,
  label,
  sublabel,
  displayValue,
  color,
  showTicks = true,
}: OrbitalGaugeProps) {
  const uid = useId().replace(/:/g, '')
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0))
  const resolvedColor =
    color || (clamped >= 85 ? '#ff3b5c' : clamped >= 65 ? '#ffb300' : 'var(--noc-accent)')

  const radius = (size - strokeWidth * 2 - 12) / 2
  const circumference = 2 * Math.PI * radius
  const arcFraction = 0.78 // 280 degrees futuristic HUD arc
  const arcLength = circumference * arcFraction
  const dashOffset = arcLength * (1 - clamped / 100)
  const center = size / 2

  return (
    <Box
      sx={{
        position: 'relative',
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ overflow: 'visible' }}>
        <defs>
          <filter id={`glow-${uid}`} x='-30%' y='-30%' width='160%' height='160%'>
            <feGaussianBlur stdDeviation='3.5' result='blur' />
            <feMerge>
              <feMergeNode in='blur' />
              <feMergeNode in='SourceGraphic' />
            </feMerge>
          </filter>
        </defs>

        {/* Outer decorative calibration ticks */}
        {showTicks &&
          Array.from({ length: 24 }).map((_, i) => {
            const angle = (130 + (i / 23) * 280) * (Math.PI / 180)
            const r1 = radius + strokeWidth / 2 + 3
            const r2 = radius + strokeWidth / 2 + (i % 4 === 0 ? 7 : 5)
            const x1 = center + r1 * Math.cos(angle)
            const y1 = center + r1 * Math.sin(angle)
            const x2 = center + r2 * Math.cos(angle)
            const y2 = center + r2 * Math.sin(angle)
            const active = (i / 23) * 100 <= clamped
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={active ? resolvedColor : 'rgba(148, 163, 184, 0.22)'}
                strokeWidth={i % 4 === 0 ? 1.5 : 1}
                strokeLinecap='round'
              />
            )
          })}

        {/* Track */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill='none'
          stroke='rgba(148, 163, 184, 0.14)'
          strokeWidth={strokeWidth}
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeLinecap='round'
          transform={`rotate(130 ${center} ${center})`}
        />

        {/* Progress Arc */}
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill='none'
          stroke={resolvedColor}
          strokeWidth={strokeWidth}
          strokeDasharray={`${arcLength} ${circumference}`}
          strokeDashoffset={dashOffset}
          strokeLinecap='round'
          filter={`url(#glow-${uid})`}
          transform={`rotate(130 ${center} ${center})`}
          style={{ transition: 'stroke-dashoffset 0.55s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.3s ease' }}
        />
      </svg>

      <Box
        sx={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          px: 1.5,
          pointerEvents: 'none',
        }}
      >
        <Typography
          className='mono-text tabular-nums'
          sx={{
            fontSize: size >= 150 ? '1.85rem' : size >= 115 ? '1.35rem' : '1.05rem',
            fontWeight: 700,
            lineHeight: 1.1,
            color: '#f3f7ff',
          }}
        >
          {displayValue ?? `${Math.round(clamped)}%`}
        </Typography>
        <Typography
          variant='caption'
          sx={{
            fontSize: size >= 150 ? '0.72rem' : '0.64rem',
            fontWeight: 700,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: resolvedColor,
            mt: 0.35,
          }}
        >
          {label}
        </Typography>
        {sublabel && (
          <Typography
            variant='caption'
            sx={{ fontSize: '0.64rem', color: 'text.secondary', mt: 0.15, lineHeight: 1.15 }}
          >
            {sublabel}
          </Typography>
        )}
      </Box>
    </Box>
  )
}
