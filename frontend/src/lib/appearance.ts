import { onScopeDispose, reactive, watchEffect } from 'vue'

const preferenceKey = 'sport-pulse:appearance'
const modes = ['system', 'light', 'dark'] as const
export type ColorMode = typeof modes[number]

export function useAppearance() {
  const preferences = reactive({ theme: 'system' as ColorMode, largeText: false, contrast: false })
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}')
    if (modes.includes(saved.theme)) preferences.theme = saved.theme
    preferences.largeText = saved.largeText === true
    preferences.contrast = saved.contrast === true
  } catch { /* Use the system defaults when storage is unavailable. */ }

  const system = matchMedia('(prefers-color-scheme: dark)')
  function apply() {
    const root = document.documentElement
    root.dataset.sportTheme = preferences.theme === 'system' ? (system.matches ? 'dark' : 'light') : preferences.theme
    root.toggleAttribute('data-sport-large', preferences.largeText)
    root.toggleAttribute('data-sport-contrast', preferences.contrast)
  }
  watchEffect(() => {
    apply()
    try { localStorage.setItem(preferenceKey, JSON.stringify(preferences)) } catch { /* The current tab still applies the settings. */ }
  })
  system.addEventListener('change', apply)
  onScopeDispose(() => system.removeEventListener('change', apply))
  return preferences
}

export type Appearance = ReturnType<typeof useAppearance>
