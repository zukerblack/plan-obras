import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ThemeMode } from '@shared/types'

interface ThemeState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
  cycle: () => void
}

const order: ThemeMode[] = ['light', 'dark', 'system']

export const useTheme = create<ThemeState>()(
  persist(
    (set, get) => ({
      mode: 'light',
      setMode: (mode) => set({ mode }),
      cycle: () => set({ mode: order[(order.indexOf(get().mode) + 1) % order.length] })
    }),
    { name: 'planobras-theme' }
  )
)

const media = window.matchMedia('(prefers-color-scheme: dark)')

function apply(mode: ThemeMode) {
  const resolved = mode === 'system' ? (media.matches ? 'dark' : 'light') : mode
  document.documentElement.dataset.theme = resolved
  window.api?.theme.set(mode)
}

/** Aplica o tema no <html> e acompanha as mudanças (inclusive do Windows, no modo "Sistema"). */
export function initTheme() {
  apply(useTheme.getState().mode)
  useTheme.subscribe((s) => apply(s.mode))
  media.addEventListener('change', () => {
    if (useTheme.getState().mode === 'system') apply('system')
  })
}
