import { useMemo } from 'react'
import { Box, Chip, Tooltip, Typography } from '@mui/material'
import PublicIcon from '@mui/icons-material/Public'
import type { RemoteCountrySummaryItem } from '../types/monitor'
import { GlassCard } from './hud/GlassCard'

// Equirectangular projection helper for 960 x 440 world viewport
function project(lon: number, lat: number): [number, number] {
  const x = ((lon + 180) / 360) * 960
  const y = ((90 - lat) / 180) * 440
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
}

// Country centroids (lon, lat) covering major global origins
const COUNTRY_COORDS: Record<string, [number, number]> = {
  AR: [-64, -34],
  UY: [-56, -33],
  CL: [-71, -33],
  BR: [-51, -14],
  PY: [-58, -23],
  BO: [-64, -17],
  PE: [-75, -10],
  EC: [-78, -2],
  CO: [-74, 4],
  VE: [-66, 8],
  MX: [-102, 23],
  US: [-98, 39],
  CA: [-106, 56],
  CR: [-84, 10],
  PA: [-80, 9],
  DO: [-70, 19],
  PR: [-66, 18],
  GB: [-2, 54],
  IE: [-8, 53],
  FR: [2, 46],
  ES: [-4, 40],
  PT: [-8, 39],
  DE: [10, 51],
  NL: [5, 52],
  BE: [4, 50.8],
  CH: [8, 47],
  IT: [12, 42.5],
  AT: [14, 47.5],
  PL: [19, 52],
  CZ: [15, 49.8],
  SE: [16, 62],
  NO: [9, 61],
  FI: [26, 64],
  DK: [10, 56],
  RO: [25, 46],
  BG: [25, 42.7],
  UA: [31, 49],
  RU: [90, 60],
  TR: [35, 39],
  IL: [35, 31.5],
  AE: [54, 24],
  SA: [45, 24],
  EG: [30, 27],
  ZA: [24, -29],
  NG: [8, 9],
  MA: [-7, 32],
  IN: [79, 21],
  PK: [69, 30],
  CN: [104, 35],
  HK: [114, 22.3],
  TW: [121, 23.7],
  JP: [138, 36],
  KR: [128, 36.5],
  SG: [103.8, 1.35],
  VN: [106, 16],
  TH: [101, 15],
  ID: [113, -2],
  MY: [102, 4],
  PH: [122, 13],
  AU: [134, -25],
  NZ: [174, -41],
}

// Clean stylized vector continent silhouettes (960 x 440)
const CONTINENT_PATHS = [
  // North America
  'M 95,70 L 145,55 L 225,60 L 275,92 L 265,130 L 230,152 L 210,185 L 185,195 L 160,170 L 138,145 L 118,120 L 90,95 Z',
  // Greenland
  'M 320,38 L 368,34 L 380,62 L 355,84 L 328,74 Z',
  // South America
  'M 236,205 L 285,205 L 336,238 L 352,278 L 324,330 L 296,382 L 272,388 L 262,330 L 246,272 L 226,232 Z',
  // Europe
  'M 442,72 L 495,62 L 545,68 L 560,96 L 542,126 L 498,136 L 460,132 L 438,112 Z',
  // Africa
  'M 445,152 L 520,148 L 572,175 L 598,225 L 566,288 L 538,342 L 502,340 L 486,282 L 456,242 L 432,200 Z',
  // Asia
  'M 556,64 L 685,54 L 818,74 L 845,112 L 802,158 L 764,196 L 718,214 L 668,205 L 620,192 L 574,162 L 548,125 Z',
  // Indonesia / SE islands
  'M 738,238 L 792,238 L 812,256 L 758,260 Z',
  // Australia
  'M 772,282 L 856,284 L 882,324 L 862,360 L 798,358 L 768,324 Z',
  // Japan
  'M 822,122 L 840,118 L 848,148 L 832,156 Z',
]

interface WorldThreatMapProps {
  countries: RemoteCountrySummaryItem[]
  selectedCountryCode: string
  onSelectCountry: (code: string) => void
  targetLabel: string
}

export function WorldThreatMap({
  countries,
  selectedCountryCode,
  onSelectCountry,
  targetLabel,
}: WorldThreatMapProps) {
  const hubCoord = project(-58.38, -34.6) // Buenos Aires / AR VPS hub

  const plotted = useMemo(() => {
    const maxEv = Math.max(...countries.map((c) => c.totalEvents || 0), 1)
    return countries
      .filter((c) => !c.isPrivateIp && c.countryCode)
      .map((c) => {
        const code = c.countryCode.toUpperCase()
        const lonLat = COUNTRY_COORDS[code]
        if (!lonLat) return null
        const [x, y] = project(lonLat[0], lonLat[1])
        const hasCritical = c.serverErrorCount > 0 || c.loginFailedCount >= 3
        const hasWarn = c.clientErrorCount > 0 || c.loginFailedCount > 0
        const color = hasCritical ? '#ff3b5c' : hasWarn ? '#ffb300' : '#00e5ff'
        const radius = 4 + Math.min(8, ((c.totalEvents || 1) / maxEv) * 8)
        return { item: c, code, x, y, color, radius, hasCritical }
      })
      .filter((v): v is NonNullable<typeof v> => v !== null)
  }, [countries])

  return (
    <GlassCard sx={{ p: 0, overflow: 'hidden' }}>
      <Box
        sx={{
          px: { xs: 2, sm: 2.5 },
          py: 1.5,
          borderBottom: '1px solid rgba(255,255,255,0.06)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <PublicIcon color='primary' fontSize='small' />
          <Typography variant='subtitle1' sx={{ fontWeight: 700 }}>
            Cyber-Radar Geográfico · {targetLabel}
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
          <Chip size='small' variant='outlined' label={`${plotted.length} países geolocalizados`} className='mono-text' sx={{ height: 22 }} />
          {selectedCountryCode && (
            <Chip
              size='small'
              color='primary'
              label={`Filtrado: ${selectedCountryCode}`}
              onDelete={() => onSelectCountry('')}
              sx={{ height: 22 }}
            />
          )}
        </Box>
      </Box>

      <Box
        sx={{
          position: 'relative',
          bgcolor: 'rgba(3, 6, 15, 0.85)',
          px: { xs: 1, sm: 2 },
          py: 1.5,
        }}
      >
        <svg viewBox='0 0 960 440' width='100%' style={{ display: 'block', maxHeight: 330 }}>
          <defs>
            <filter id='mapGlow' x='-50%' y='-50%' width='200%' height='200%'>
              <feGaussianBlur stdDeviation='3.2' result='blur' />
              <feMerge>
                <feMergeNode in='blur' />
                <feMergeNode in='SourceGraphic' />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle lat/lon grid */}
          {[88, 176, 264, 352].map((y) => (
            <line key={`lat-${y}`} x1='0' y1={y} x2='960' y2={y} stroke='rgba(148,163,184,0.06)' strokeDasharray='4 6' />
          ))}
          {[160, 320, 480, 640, 800].map((x) => (
            <line key={`lon-${x}`} x1={x} y1='0' x2={x} y2='440' stroke='rgba(148,163,184,0.06)' strokeDasharray='4 6' />
          ))}

          {/* Stylized continents */}
          {CONTINENT_PATHS.map((d, i) => (
            <path
              key={i}
              d={d}
              fill='rgba(30, 48, 86, 0.36)'
              stroke='rgba(0, 229, 255, 0.22)'
              strokeWidth='1'
              strokeLinejoin='round'
            />
          ))}

          {/* Animated threat/traffic arcs to VPS Hub */}
          {plotted.map((p) => {
            if (p.code === 'AR') return null
            const midX = (p.x + hubCoord[0]) / 2
            const dist = Math.hypot(p.x - hubCoord[0], p.y - hubCoord[1])
            const midY = Math.min(p.y, hubCoord[1]) - Math.min(115, dist * 0.22)
            const arcPath = `M ${p.x} ${p.y} Q ${midX} ${midY} ${hubCoord[0]} ${hubCoord[1]}`
            return (
              <g key={`arc-${p.code}`}>
                <path d={arcPath} fill='none' stroke={`${p.color}28`} strokeWidth='1.5' />
                <path
                  d={arcPath}
                  fill='none'
                  stroke={p.color}
                  strokeWidth={p.hasCritical ? '1.8' : '1.2'}
                  className={p.hasCritical ? 'noc-dash-flow-fast' : 'noc-dash-flow'}
                  opacity='0.88'
                />
              </g>
            )
          })}

          {/* VPS Target Hub */}
          <g transform={`translate(${hubCoord[0]}, ${hubCoord[1]})`}>
            <circle r='14' fill='rgba(0, 230, 118, 0.12)' stroke='#00e676' strokeWidth='1' strokeDasharray='3 3' />
            <circle r='5' fill='#00e676' filter='url(#mapGlow)' />
            <text y='24' textAnchor='middle' fill='#00e676' fontSize='9.5' fontWeight='700' fontFamily='JetBrains Mono, monospace'>
              VPS HUB
            </text>
          </g>

          {/* Plotted Source Countries */}
          {plotted.map((p) => {
            const isSelected = selectedCountryCode === p.code
            return (
              <Tooltip
                key={`dot-${p.code}`}
                title={`${p.item.countryName || p.code}: ${p.item.uniqueIps} IPs · ${p.item.totalEvents} ev · 4xx: ${p.item.clientErrorCount} · 5xx: ${p.item.serverErrorCount} · Login Fail: ${p.item.loginFailedCount}`}
                arrow
              >
                <g
                  transform={`translate(${p.x}, ${p.y})`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => onSelectCountry(isSelected ? '' : p.code)}
                >
                  <circle
                    r={p.radius + 6}
                    fill={`${p.color}1e`}
                    stroke={isSelected ? '#ffffff' : `${p.color}88`}
                    strokeWidth={isSelected ? 2 : 1}
                  />
                  <circle r={p.radius * 0.65} fill={p.color} filter='url(#mapGlow)' />
                  <text
                    y={-(p.radius + 7)}
                    textAnchor='middle'
                    fill='#e6eefc'
                    fontSize='9.5'
                    fontWeight='700'
                    fontFamily='JetBrains Mono, monospace'
                  >
                    {p.code}
                  </text>
                </g>
              </Tooltip>
            )
          })}
        </svg>

        {plotted.length === 0 && (
          <Typography
            variant='caption'
            color='text.secondary'
            sx={{ position: 'absolute', bottom: 12, left: 16 }}
          >
            Esperando registros geolocalizados de ipinfo.io para trazar arcos en el mapa...
          </Typography>
        )}
      </Box>
    </GlassCard>
  )
}
