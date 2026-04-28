import { create } from 'zustand'
import type {
  AssessmentProvider,
  InsightsReport,
  ProviderAvailability,
  SourceFilter,
  SourcedReport,
  UsageReport
} from '@shared/types'

export type { SourceFilter } from '@shared/types'

export type ViewKey =
  | 'overview'
  | 'economics'
  | 'activity'
  | 'projects'
  | 'sessions'
  | 'models'
  | 'habits'

// Which y-axis the daily chart renders. All four series live on
// DayBucket already, so the toggle is a pure renderer concern.
export type DailyMetric = 'cost' | 'lines' | 'sessions' | 'prompts'

// How verbosely explanatory copy ("how to read this") is surfaced.
//   'normal'   — current behavior: hover for the short tip, click (i) for body.
//   'advanced' — the body prose renders inline as a caption.
//   'none'     — chrome-free; no tips, no captions, no info icons.
export type DescriptionsLevel = 'advanced' | 'normal' | 'none'

// Cache key for an assessment is `${source}:${provider}` — flipping either
// axis surfaces a separately-keyed result, so re-running on the same combo
// is the only way to incur a new CLI call.
type ScopeKey = `${SourceFilter}:${AssessmentProvider}`

function scopeKey(
  source: SourceFilter,
  provider: AssessmentProvider
): ScopeKey {
  return `${source}:${provider}`
}

// Insights are kept per (source, provider). They're not persisted across
// app restarts on purpose — usage drifts day to day, and a stale habit
// reading is worse than no reading.
interface InsightsState {
  byScope: Partial<Record<ScopeKey, InsightsReport>>
  loading: boolean
  error: string | null
  // null = not yet probed. Probe is best-effort; absence of a CLI just
  // disables that provider's toggle option in the renderer.
  availability: ProviderAvailability | null
  // Provider the renderer should use for the next Assess click. Persists
  // within a session so flipping the Source filter doesn't reset it.
  provider: AssessmentProvider
}

interface AppState {
  report: SourcedReport | null
  loading: boolean
  error: string | null
  view: ViewKey
  source: SourceFilter
  dailyMetric: DailyMetric
  descriptions: DescriptionsLevel
  insights: InsightsState
  setView: (view: ViewKey) => void
  setSource: (source: SourceFilter) => void
  setDailyMetric: (m: DailyMetric) => void
  setDescriptions: (d: DescriptionsLevel) => void
  setProvider: (p: AssessmentProvider) => void
  refresh: () => Promise<void>
  generateInsights: (
    source: SourceFilter,
    provider: AssessmentProvider
  ) => Promise<void>
  checkAvailability: () => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  report: null,
  loading: false,
  error: null,
  view: 'overview',
  source: 'all',
  dailyMetric: 'cost',
  descriptions: 'normal',
  insights: {
    byScope: {},
    loading: false,
    error: null,
    availability: null,
    provider: 'claude'
  },
  setView: (view) => set({ view }),
  setSource: (source) => set({ source }),
  setDailyMetric: (dailyMetric) => set({ dailyMetric }),
  setDescriptions: (descriptions) => set({ descriptions }),
  setProvider: (provider) =>
    set((s) => ({ insights: { ...s.insights, provider } })),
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
  },
  generateInsights: async (source, provider) => {
    set((s) => ({ insights: { ...s.insights, loading: true, error: null } }))
    try {
      const report = await window.api.insights.generate(source, provider)
      set((s) => ({
        insights: {
          ...s.insights,
          loading: false,
          error: null,
          byScope: {
            ...s.insights.byScope,
            [scopeKey(source, provider)]: report
          }
        }
      }))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      window.api.log.error('insights generate failed', {
        message,
        source,
        provider
      })
      set((s) => ({
        insights: { ...s.insights, loading: false, error: message }
      }))
    }
  },
  checkAvailability: async () => {
    if (get().insights.availability !== null) return
    try {
      const availability = await window.api.insights.availability()
      set((s) => {
        // If the persisted provider is unavailable but the other is, flip.
        const next = { ...s.insights, availability }
        if (!availability[s.insights.provider]) {
          if (availability.claude) next.provider = 'claude'
          else if (availability.codex) next.provider = 'codex'
        }
        return { insights: next }
      })
    } catch {
      set((s) => ({
        insights: {
          ...s.insights,
          availability: { claude: false, codex: false }
        }
      }))
    }
  }
}))

// Returns the InsightsReport for the active (source, provider) scope, or
// null if none has been generated yet for that combo.
export function useActiveInsight(): InsightsReport | null {
  return useAppStore((s) => {
    const key = scopeKey(s.source, s.insights.provider)
    return s.insights.byScope[key] ?? null
  })
}

// Returns the active per-source UsageReport based on the current source
// filter. Components keep their existing `report: UsageReport` prop shape.
export function useActiveReport(): UsageReport | null {
  return useAppStore((s) => (s.report ? s.report[s.source] : null))
}
