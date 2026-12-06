import { ref, watch } from 'vue'
import { defineStore } from 'pinia'

type Theme = 'system' | 'light' | 'dark'
interface UiPrefs { theme: Theme; density: 'comfortable' | 'compact'; tablet: boolean; sidebarCollapsed: boolean }
const KEY = 'tisi:ui'

export const useUiStore = defineStore('ui', () => {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<UiPrefs>
  const theme = ref<Theme>(saved.theme ?? 'system')
  const density = ref<UiPrefs['density']>(saved.density ?? 'comfortable')
  const tablet = ref(saved.tablet ?? false)
  const sidebarCollapsed = ref(saved.sidebarCollapsed ?? false)
  const mobileNavOpen = ref(false)
  /** Палитра Ctrl+K (SCR-1501) — открывается из шапки и с клавиатуры. */
  const paletteOpen = ref(false)

  const media = matchMedia('(prefers-color-scheme: dark)')
  function apply() {
    const h = document.documentElement
    const dark = theme.value === 'dark' || (theme.value === 'system' && media.matches)
    h.dataset.theme = dark ? 'dark' : 'light'
    h.dataset.density = density.value
    if (tablet.value) h.dataset.tablet = 'on'; else delete h.dataset.tablet
  }
  media.addEventListener('change', apply)
  watch([theme, density, tablet, sidebarCollapsed], () => {
    localStorage.setItem(KEY, JSON.stringify({ theme: theme.value, density: density.value, tablet: tablet.value, sidebarCollapsed: sidebarCollapsed.value }))
    apply()
  }, { immediate: true })

  return { theme, density, tablet, sidebarCollapsed, mobileNavOpen, paletteOpen }
})
