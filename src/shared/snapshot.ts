// Cross-machine snapshot shape + aggregation.
//
// A snapshot is a frozen copy of one machine's SourcedReport plus metadata
// identifying which machine produced it. The dashboard reads every
// snapshot file in the repo's `snapshots/` directory and folds them into a
// single SourcedReport so the renderer can show a combined view without
// any per-machine awareness.
//
// This is the lazy version: file-based, git-pushed, no server. A real
// implementation later would do incremental sync, dedup overlapping
// activity (e.g. same session_id observed from two checkouts of the same
// home dir), and handle merge conflicts on the snapshot file itself.

import type {
  DayBucket,
  HourBucket,
  NamedBucket,
  RollingPoint,
  SessionBucket,
  SourcedReport,
  TokenBucket,
  Totals,
  UsageReport,
  WeekdayBucket
} from './types'
import { rolling7 } from './derive'

export const SNAPSHOT_SCHEMA_VERSION = 1

export interface Snapshot {
  schema_version: number
  machine_id: string         // sanitized — safe for filenames
  hostname: string           // raw os.hostname()
  platform: string           // process.platform
  snapshot_at: string        // ISO timestamp
  report: SourcedReport
}

// ----- helpers --------------------------------------------------------------

function emptyTokenBucket(): TokenBucket {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_write_tokens: 0,
    cache_read_tokens: 0,
    cost_input: 0,
    cost_output: 0,
    cost_cache_write: 0,
    cost_cache_read: 0,
    cost_usd: 0,
    messages: 0,
    lines_added: 0,
    lines_removed: 0
  }
}

function addTokens(acc: TokenBucket, b: TokenBucket): void {
  acc.input_tokens += b.input_tokens
  acc.output_tokens += b.output_tokens
  acc.cache_write_tokens += b.cache_write_tokens
  acc.cache_read_tokens += b.cache_read_tokens
  acc.cost_input += b.cost_input
  acc.cost_output += b.cost_output
  acc.cost_cache_write += b.cost_cache_write
  acc.cost_cache_read += b.cost_cache_read
  acc.cost_usd += b.cost_usd
  acc.messages += b.messages
  acc.lines_added += b.lines_added
  acc.lines_removed += b.lines_removed
}

function minIso(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a < b ? a : b
}

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return a > b ? a : b
}

// Merge NamedBucket[] across reports by `name`. Used for models (where
// names overlap across machines) and projects (where they usually don't,
// but a few will — e.g. dotfiles repos cloned everywhere).
function mergeNamed(lists: NamedBucket[][]): NamedBucket[] {
  const byName = new Map<string, NamedBucket>()
  for (const list of lists) {
    for (const item of list) {
      const existing = byName.get(item.name)
      if (!existing) {
        byName.set(item.name, { ...item })
        continue
      }
      addTokens(existing, item)
      existing.user_prompts += item.user_prompts
      existing.sessions += item.sessions
      existing.first_seen = minIso(existing.first_seen, item.first_seen)
      existing.last_seen = maxIso(existing.last_seen, item.last_seen)
      existing.total_duration_sec += item.total_duration_sec
      existing.active_duration_sec += item.active_duration_sec
      // top_model / top_model_share become meaningless across machines;
      // pick the bigger share as a best-effort and accept the noise.
      if (item.top_model_share > existing.top_model_share) {
        existing.top_model = item.top_model
        existing.top_model_share = item.top_model_share
      }
    }
  }
  return [...byName.values()].sort((a, b) => b.cost_usd - a.cost_usd)
}

function mergeDays(lists: DayBucket[][]): DayBucket[] {
  const byDay = new Map<string, DayBucket>()
  for (const list of lists) {
    for (const d of list) {
      const existing = byDay.get(d.day)
      if (!existing) {
        byDay.set(d.day, { ...d })
        continue
      }
      addTokens(existing, d)
      existing.user_prompts += d.user_prompts
      existing.sessions += d.sessions
      // top_model is a single-machine peak; once merged it's noisy. Keep
      // the first non-null we saw.
      existing.top_model = existing.top_model ?? d.top_model
    }
  }
  return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day))
}

function mergeHours(lists: HourBucket[][]): HourBucket[] {
  const byHour = new Map<number, HourBucket>()
  for (const list of lists) {
    for (const h of list) {
      const existing = byHour.get(h.hour)
      if (!existing) {
        byHour.set(h.hour, { ...h })
        continue
      }
      addTokens(existing, h)
      existing.user_prompts += h.user_prompts
    }
  }
  return [...byHour.values()].sort((a, b) => a.hour - b.hour)
}

function mergeWeekdays(lists: WeekdayBucket[][]): WeekdayBucket[] {
  const byWeekday = new Map<number, WeekdayBucket>()
  for (const list of lists) {
    for (const w of list) {
      const existing = byWeekday.get(w.weekday)
      if (!existing) {
        byWeekday.set(w.weekday, { ...w })
        continue
      }
      addTokens(existing, w)
      existing.user_prompts += w.user_prompts
    }
  }
  return [...byWeekday.values()].sort((a, b) => a.weekday - b.weekday)
}

// Sessions have unique session_ids; concat is correct. Sort by last_seen
// desc so the activity feed feels current.
function mergeSessions(lists: SessionBucket[][]): SessionBucket[] {
  const out: SessionBucket[] = []
  for (const list of lists) out.push(...list)
  out.sort((a, b) => (b.last_seen ?? '').localeCompare(a.last_seen ?? ''))
  return out
}

function mergeTotals(reports: UsageReport[]): Totals {
  const t: Totals = {
    ...emptyTokenBucket(),
    sessions: 0,
    user_prompts: 0,
    raw_user_records: 0,
    days_active: 0,
    first_activity: null,
    last_activity: null,
    total_duration_sec: 0,
    active_duration_sec: 0,
    active_session_count: 0
  }
  const allDays = new Set<string>()
  for (const r of reports) {
    addTokens(t, r.totals)
    t.sessions += r.totals.sessions
    t.user_prompts += r.totals.user_prompts
    t.raw_user_records += r.totals.raw_user_records
    t.first_activity = minIso(t.first_activity, r.totals.first_activity)
    t.last_activity = maxIso(t.last_activity, r.totals.last_activity)
    t.total_duration_sec += r.totals.total_duration_sec
    t.active_duration_sec += r.totals.active_duration_sec
    t.active_session_count += r.totals.active_session_count
    for (const d of r.days) allDays.add(d.day)
  }
  // days_active = unique calendar days across all machines, not the sum
  // (a coding day spent on two laptops still counts once).
  t.days_active = allDays.size
  return t
}

function mergeReports(reports: UsageReport[]): UsageReport {
  if (reports.length === 0) {
    return {
      totals: {
        ...emptyTokenBucket(),
        sessions: 0,
        user_prompts: 0,
        raw_user_records: 0,
        days_active: 0,
        first_activity: null,
        last_activity: null,
        total_duration_sec: 0,
        active_duration_sec: 0,
        active_session_count: 0
      },
      projects: [],
      models: [],
      days: [],
      sessions: [],
      hours: [],
      weekdays: [],
      rolling: [],
      generated_at: new Date().toISOString(),
      claude_dir: '<aggregate>',
      file_count: 0,
      parse_ms: 0
    }
  }
  const days = mergeDays(reports.map((r) => r.days))
  const rolling: RollingPoint[] = rolling7(days)
  return {
    totals: mergeTotals(reports),
    projects: mergeNamed(reports.map((r) => r.projects)),
    models: mergeNamed(reports.map((r) => r.models)),
    days,
    sessions: mergeSessions(reports.map((r) => r.sessions)),
    hours: mergeHours(reports.map((r) => r.hours)),
    weekdays: mergeWeekdays(reports.map((r) => r.weekdays)),
    rolling,
    generated_at: new Date().toISOString(),
    claude_dir: '<aggregate>',
    file_count: reports.reduce((a, r) => a + r.file_count, 0),
    parse_ms: reports.reduce((a, r) => a + r.parse_ms, 0)
  }
}

export function aggregateSnapshots(snapshots: Snapshot[]): SourcedReport {
  return {
    all: mergeReports(snapshots.map((s) => s.report.all)),
    claude: mergeReports(snapshots.map((s) => s.report.claude)),
    codex: mergeReports(snapshots.map((s) => s.report.codex))
  }
}

// Filenames safe for any FS + any git remote. Lowercase, alphanumerics +
// dot/dash, collapse runs, trim. If the result is empty (weird hostnames),
// fall back to "unknown".
export function sanitizeMachineId(hostname: string): string {
  const cleaned = hostname
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-]+|[.\-]+$/g, '')
  return cleaned || 'unknown'
}
