import { useCallback, useEffect, useState } from 'react'

export type AccentPresetId = 'cyan' | 'violet' | 'emerald'

export interface UiPreferences {
  accentPreset: AccentPresetId
  reducedEffects: boolean
  soundAlertsEnabled: boolean
  defaultWindowMinutes: number
  sidebarCollapsed: boolean
}

const STORAGE_KEY = 'vps_monitor_ui_prefs_v1'

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  accentPreset: 'cyan',
  reducedEffects: false,
  soundAlertsEnabled: false,
  defaultWindowMinutes: 15,
  sidebarCollapsed: false,
}

function loadPreferences(): UiPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_UI_PREFERENCES
    const parsed = JSON.parse(raw)
    const accent: AccentPresetId =
      parsed.accentPreset === 'violet' || parsed.accentPreset === 'emerald'
        ? parsed.accentPreset
        : 'cyan'
    return {
      accentPreset: accent,
      reducedEffects: Boolean(parsed.reducedEffects),
      soundAlertsEnabled: Boolean(parsed.soundAlertsEnabled),
      defaultWindowMinutes:
        typeof parsed.defaultWindowMinutes === 'number' && parsed.defaultWindowMinutes >= 5
          ? parsed.defaultWindowMinutes
          : 15,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
    }
  } catch {
    return DEFAULT_UI_PREFERENCES
  }
}

export function useUiPreferences() {
  const [prefs, setPrefs] = useState<UiPreferences>(loadPreferences)

  const updatePrefs = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // Ignore storage quota errors
      }
      return next
    })
  }, [])

  useEffect(() => {
    document.body.setAttribute('data-reduced-effects', prefs.reducedEffects ? 'true' : 'false')
  }, [prefs.reducedEffects])

  return { prefs, updatePrefs }
}
