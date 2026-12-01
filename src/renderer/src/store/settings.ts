import { create } from 'zustand'
import type { AppSettings } from '@shared/types'

interface SettingsState {
  settings: AppSettings | null
  load: () => Promise<void>
  update: (patch: Partial<AppSettings>) => Promise<void>
  setLocal: (s: AppSettings) => void
}

export const useSettings = create<SettingsState>()((set) => ({
  settings: null,
  load: async () => set({ settings: await window.api.settings.get() }),
  update: async (patch) => set({ settings: await window.api.settings.set(patch) }),
  setLocal: (settings) => set({ settings })
}))
