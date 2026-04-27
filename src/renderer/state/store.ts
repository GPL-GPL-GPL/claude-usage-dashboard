import { create } from 'zustand'
import type { SourcedReport, UsageReport } from '@shared/types'

export type ViewKey =
  | 'overview'
  | 'economics'
  | 'activity'
  | 'projects'
  | 'sessions'
  | 'models'

export type SourceFilter = 'all' | 'claude' | 'codex'

interface AppState {
  report: SourcedReport | null
  loading: boolean
  error: string | null
  view: ViewKey
  source: SourceFilter
  setView: (view: ViewKey) => void
  setSource: (source: SourceFilter) => void
  refresh: () => Promise<void>
}

export const useAppStore = create<AppState>((set) => ({
  report: null,
  loading: false,
  error: null,
  view: 'overview',
  source: 'all',
  setView: (view) => set({ view }),
  setSource: (source) => set({ source }),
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

// Returns the active per-source UsageReport based on the current source
// filter. Components keep their existing `report: UsageReport` prop shape.
export function useActiveReport(): UsageReport | null {
  return useAppStore((s) => (s.report ? s.report[s.source] : null))
}
