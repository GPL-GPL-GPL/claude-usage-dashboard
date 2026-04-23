import { create } from 'zustand'
import type { UsageReport } from '@shared/types'

export type ViewKey =
  | 'overview'
  | 'economics'
  | 'activity'
  | 'projects'
  | 'sessions'
  | 'models'

interface AppState {
  report: UsageReport | null
  loading: boolean
  error: string | null
  view: ViewKey
  setView: (view: ViewKey) => void
  refresh: () => Promise<void>
}

export const useAppStore = create<AppState>((set) => ({
  report: null,
  loading: false,
  error: null,
  view: 'overview',
  setView: (view) => set({ view }),
  refresh: async () => {
    set({ loading: true, error: null })
    try {
      const report = await window.api.usage.load()
      set({ report, loading: false })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      window.api.log.error('refresh failed', { message })
      set({ loading: false, error: message })
    }
  }
}))
