import { createTheme } from '@mui/material'
import type { AccentPresetId } from '../hooks/useUiPreferences'

export interface AccentPresetConfig {
  id: AccentPresetId
  label: string
  description: string
  primary: string
  primaryRgb: string
  secondary: string
  secondaryRgb: string
}

export const ACCENT_PRESETS: Record<AccentPresetId, AccentPresetConfig> = {
  cyan: {
    id: 'cyan',
    label: 'Cyber Cyan',
    description: 'Cian orbital + Violeta eléctrico sobre obsidiana',
    primary: '#00e5ff',
    primaryRgb: '0, 229, 255',
    secondary: '#7c5cff',
    secondaryRgb: '124, 92, 255',
  },
  violet: {
    id: 'violet',
    label: 'Electric Violet',
    description: 'Violeta cuántico + Cian telemetría',
    primary: '#8b6eff',
    primaryRgb: '139, 110, 255',
    secondary: '#00e5ff',
    secondaryRgb: '0, 229, 255',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald Matrix',
    description: 'Verde esmeralda NOC + Cian neón',
    primary: '#00e676',
    primaryRgb: '0, 230, 118',
    secondary: '#00e5ff',
    secondaryRgb: '0, 229, 255',
  },
}

const DISPLAY_FONT = "'Space Grotesk', 'Roboto', -apple-system, BlinkMacSystemFont, sans-serif"
const MONO_FONT = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace"

export function applyAccentCssVars(presetId: AccentPresetId) {
  const preset = ACCENT_PRESETS[presetId] || ACCENT_PRESETS.cyan
  const root = document.documentElement
  root.style.setProperty('--noc-accent', preset.primary)
  root.style.setProperty('--noc-accent-rgb', preset.primaryRgb)
  root.style.setProperty('--noc-secondary', preset.secondary)
  root.style.setProperty('--noc-secondary-rgb', preset.secondaryRgb)
}

export function createCyberTheme(presetId: AccentPresetId) {
  const preset = ACCENT_PRESETS[presetId] || ACCENT_PRESETS.cyan

  return createTheme({
    palette: {
      mode: 'dark',
      primary: {
        main: preset.primary,
        contrastText: '#040914',
      },
      secondary: {
        main: preset.secondary,
      },
      success: {
        main: '#00e676',
      },
      warning: {
        main: '#ffb300',
      },
      error: {
        main: '#ff3b5c',
      },
      info: {
        main: '#38bdf8',
      },
      background: {
        default: '#060913',
        paper: '#0d1426',
      },
      text: {
        primary: '#edf3ff',
        secondary: '#8da0c2',
      },
      divider: 'rgba(148, 163, 184, 0.14)',
    },
    typography: {
      fontFamily: DISPLAY_FONT,
      h4: { fontWeight: 700, letterSpacing: '-0.02em' },
      h5: { fontWeight: 700, letterSpacing: '-0.015em' },
      h6: { fontWeight: 700, letterSpacing: '-0.01em' },
      subtitle1: { fontWeight: 600 },
      subtitle2: { fontWeight: 600 },
      button: { textTransform: 'none', fontWeight: 600 },
    },
    shape: {
      borderRadius: 12,
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          'code, pre': {
            fontFamily: MONO_FONT,
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            backgroundImage: 'linear-gradient(155deg, rgba(16, 24, 46, 0.84) 0%, rgba(10, 15, 30, 0.8) 100%)',
            backdropFilter: 'blur(16px)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            boxShadow: '0 10px 30px -12px rgba(0, 0, 0, 0.65)',
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: {
            backgroundImage: 'none',
          },
        },
      },
      MuiCardHeader: {
        styleOverrides: {
          root: {
            flexWrap: 'wrap',
            gap: 12,
          },
          content: {
            minWidth: 0,
          },
          action: {
            margin: 0,
            alignSelf: 'center',
          },
        },
      },
      MuiTableHead: {
        styleOverrides: {
          root: {
            '& .MuiTableCell-head': {
              backgroundColor: 'rgba(6, 11, 24, 0.72)',
              color: '#8da0c2',
              fontWeight: 700,
              fontSize: '0.73rem',
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: {
            borderBottom: '1px solid rgba(255, 255, 255, 0.05)',
          },
        },
      },
      MuiTableRow: {
        styleOverrides: {
          root: {
            transition: 'background-color 0.15s ease',
            '&.MuiTableRow-hover:hover': {
              backgroundColor: `rgba(${preset.primaryRgb}, 0.07)`,
            },
            '&.Mui-selected': {
              backgroundColor: `rgba(${preset.primaryRgb}, 0.13) !important`,
            },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            fontWeight: 600,
            borderRadius: 8,
          },
        },
      },
      MuiButton: {
        variants: [
          {
            props: { variant: 'contained', color: 'primary' },
            style: {
              backgroundImage: `linear-gradient(135deg, ${preset.primary} 0%, ${preset.secondary} 100%)`,
              color: '#040914',
              fontWeight: 700,
              boxShadow: `0 0 20px -4px rgba(${preset.primaryRgb}, 0.55)`,
              '&:hover': {
                boxShadow: `0 0 26px -2px rgba(${preset.primaryRgb}, 0.78)`,
              },
            },
          },
        ],
        styleOverrides: {
          outlined: {
            borderColor: 'rgba(255, 255, 255, 0.14)',
            '&:hover': {
              borderColor: `rgba(${preset.primaryRgb}, 0.65)`,
              backgroundColor: `rgba(${preset.primaryRgb}, 0.08)`,
            },
          },
        },
      },
      MuiToggleButton: {
        styleOverrides: {
          root: {
            borderColor: 'rgba(255, 255, 255, 0.12)',
            color: '#9bb0d4',
            '&.Mui-selected': {
              backgroundColor: `rgba(${preset.primaryRgb}, 0.18)`,
              color: preset.primary,
              borderColor: `rgba(${preset.primaryRgb}, 0.45)`,
              '&:hover': {
                backgroundColor: `rgba(${preset.primaryRgb}, 0.25)`,
              },
            },
          },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: {
            backgroundColor: '#0c1326',
            border: `1px solid rgba(${preset.primaryRgb}, 0.24)`,
            boxShadow: `0 24px 60px rgba(0, 0, 0, 0.75), 0 0 40px -12px rgba(${preset.primaryRgb}, 0.25)`,
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: '#0c1326',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            fontSize: '0.75rem',
          },
        },
      },
    },
  })
}
