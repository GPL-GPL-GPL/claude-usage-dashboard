// Types shared between the main process, the preload bridge, and the
// renderer. Nothing here should import from `electron` — this file has to
// be safe for the renderer to consume.

// Which agent CLI a session belongs to. Claude Code writes to
// ~/.claude/projects; Codex writes to ~/.codex/sessions. The dashboard
// merges them and lets the user filter to one source at a time.
export type Source = 'claude' | 'codex'

// Raw counts carried through every bucket. Cost is split by token class
// so every derived dollar attribution stays accurate across mixed-model
// aggregations (a project can span opus + sonnet, so you can't rescale
// the total cost with a single price assumption — the parser has to do
// the split at message time).
export interface TokenBucket {
  input_tokens: number
  output_tokens: number
  cache_write_tokens: number
  cache_read_tokens: number
  cost_input: number
  cost_output: number
  cost_cache_write: number
  cost_cache_read: number
  cost_usd: number
  messages: number
  // Lines added / removed by file-mutating tool calls (Claude Edit / Write /
  // MultiEdit and Codex apply_patch). Counts the line totals of the chunks
  // being replaced, not a true diff — accurate enough as an aggregate effort
  // metric, but a 1-line tweak inside a 50-line block reads as 50 added + 50
  // removed.
  lines_added: number
  lines_removed: number
}

export interface Totals extends TokenBucket {
  sessions: number
  user_prompts: number
  // Unfiltered count of `type:"user"` records across Claude session files.
  // Includes tool_results, sidechain/subagent traffic, and meta records that
  // user_prompts strips out. Surfaced so the LLM rubric can sanity-check the
  // filter ratio (raw / filtered ≈ 9× is normal; spikes flag heavy tooling).
  raw_user_records: number
  days_active: number
  first_activity: string | null
  last_activity: string | null
  // Wall-clock duration: sum of (last_seen - first_seen) per session. Includes
  // idle gaps; an 8-hour session with one prompt at each end reports 8h.
  total_duration_sec: number
  // Active duration: sum of inter-event gaps <= 5 min per session. Excludes
  // idle stretches; the truer "hands-on time" number.
  active_duration_sec: number
  active_session_count: number
}

// Per-project / per-model rollups. Carries session and prompt counts so
// we can compute derived ratios (cost/prompt, prompts/session, etc.) at
// any level of the hierarchy.
export interface NamedBucket extends TokenBucket {
  name: string
  user_prompts: number
  sessions: number
  first_seen: string | null
  last_seen: string | null
  top_model: string | null
  top_model_share: number
  total_duration_sec: number
  active_duration_sec: number
}

export interface DayBucket extends TokenBucket {
  day: string // ISO yyyy-mm-dd
  user_prompts: number
  sessions: number
  top_model: string | null
}

export interface SessionBucket extends TokenBucket {
  session_id: string
  project: string
  first_seen: string | null
  last_seen: string | null
  // Wall-clock: last_seen - first_seen, includes idle.
  duration_sec: number
  // Active: sum of inter-event gaps <= 5 min, excludes idle.
  active_duration_sec: number
  user_prompts: number
  top_model: string | null
  source?: Source
}

export interface HourBucket extends TokenBucket {
  hour: number // 0–23 in local time
  user_prompts: number
}

export interface WeekdayBucket extends TokenBucket {
  weekday: number // 0 = Sunday .. 6 = Saturday
  user_prompts: number
}

// Rolling 7-day windows, one row per day. Used for trend overlays on
// the daily bar chart and for week-over-week deltas.
export interface RollingPoint {
  day: string
  cost_ma7: number
  prompts_ma7: number
  cost_per_prompt_ma7: number
  cache_roi_ma7: number
  fresh_share_ma7: number
  lines_added_ma7: number
  sessions_ma7: number
  // Long-horizon token-economy series. Noisy day-to-day; the trend over
  // weeks/months reveals workflow maturity. All three are 7d MAs.
  cost_per_line_ma7: number       // $ per line of code added
  effective_rate_ma7: number      // $/Mtoken blended across all classes
  output_share_of_cost_ma7: number // cost_output / cost_usd
}

export interface UsageReport {
  totals: Totals
  projects: NamedBucket[]
  models: NamedBucket[]
  days: DayBucket[]
  sessions: SessionBucket[]
  hours: HourBucket[]
  weekdays: WeekdayBucket[]
  rolling: RollingPoint[]
  generated_at: string
  claude_dir: string
  file_count: number
  parse_ms: number
}

// Sourced report keeps three independent aggregations so the renderer can
// switch the active view without re-running any math.
export interface SourcedReport {
  all: UsageReport
  claude: UsageReport
  codex: UsageReport
}

// AI-generated assessment of a developer's habits, computed on demand by
// shipping derived metrics to Claude and asking it to reason over them.
// Categories are intentionally coarse so the renderer can group/colour
// without parsing prose.
export type InsightCategory =
  | 'cache'        // cache ROI, hit rate, fresh share
  | 'session'      // session length, density, recompacts
  | 'model'        // model mix, opus vs sonnet/haiku tiering
  | 'cost'         // spend trends, cost per prompt, cost density
  | 'velocity'     // prompts/day, sessions/day, week-over-week
  | 'concentration'// project / day / hour focus
  | 'tooling'      // claude vs codex split, dir hygiene

// good        — pattern is healthy, keep doing it
// watch       — neutral or borderline; surfacing for awareness
// concerning  — actionable problem worth changing
export type InsightSeverity = 'good' | 'watch' | 'concerning'

export interface Insight {
  title: string
  category: InsightCategory
  severity: InsightSeverity
  finding: string       // one-sentence claim
  explanation: string   // paragraph: why it matters, what to do about it
  evidence: string[]    // metric values that support the finding
}

// Which CLI runs the assessment. The dashboard parses both Claude Code and
// Codex sessions, and now both can also generate the assessment — no API
// key required, just whatever subscription each CLI is logged in with.
export type AssessmentProvider = 'claude' | 'codex'

export interface InsightsReport {
  summary: string                    // 2-3 sentence overall read
  insights: Insight[]
  generated_at: string               // ISO timestamp
  provider: AssessmentProvider       // which CLI produced it
  model: string | null               // model ID if the CLI reports one
  source: SourceFilter               // which usage scope was assessed
  elapsed_ms: number                 // wall-clock time for the call
}

export interface ProviderAvailability {
  claude: boolean  // is `claude` CLI runnable?
  codex: boolean   // is `codex` CLI runnable?
}

export type SourceFilter = 'all' | 'claude' | 'codex'

// Outcome of a "snapshot & push" run. `committed` is false when this
// machine's snapshot already matched what's in the repo (no diff to push).
export interface PushSnapshotResult {
  machine_id: string
  hostname: string
  snapshot_path: string
  committed: boolean
  pushed: boolean
  message: string
}

// Snapshot-aggregated SourcedReport plus the machines that contributed.
// `repo_root` is null when we couldn't locate a git checkout (packaged
// build) — renderer uses that to show guidance instead of an empty view.
export interface AggregateReport {
  report: SourcedReport
  machine_count: number
  machines: Array<{ machine_id: string; hostname: string; snapshot_at: string }>
  repo_root: string | null
}

export interface Api {
  usage: {
    load: () => Promise<SourcedReport>
    openClaudeDir: () => Promise<void>
    openCodexDir: () => Promise<void>
  }
  insights: {
    generate: (
      source: SourceFilter,
      provider: AssessmentProvider
    ) => Promise<InsightsReport>
    availability: () => Promise<ProviderAvailability>
  }
  snapshot: {
    push: () => Promise<PushSnapshotResult>
    loadAggregate: () => Promise<AggregateReport>
  }
  log: {
    error: (msg: string, meta?: Record<string, unknown>) => void
    info: (msg: string, meta?: Record<string, unknown>) => void
  }
}

declare global {
  interface Window {
    api: Api
  }
}
