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
}

export interface Totals extends TokenBucket {
  sessions: number
  user_prompts: number
  days_active: number
  first_activity: string | null
  last_activity: string | null
  total_duration_sec: number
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
  duration_sec: number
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

export interface Api {
  usage: {
    load: () => Promise<SourcedReport>
    openClaudeDir: () => Promise<void>
    openCodexDir: () => Promise<void>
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
