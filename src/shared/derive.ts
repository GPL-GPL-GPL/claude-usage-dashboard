// Derived metrics. Pure functions over TokenBucket-shaped records so the
// renderer and any future consumer get the same answers without having
// to re-derive ratios inline in JSX.
//
// Vocabulary used throughout the app:
//
//   fresh tokens    = input + output
//     "new work" — context the user actually typed plus what the model
//     generated back. This is the only thing that isn't either cache
//     bookkeeping or context rehydration.
//
//   context tokens  = cache_read
//     tokens that were read out of the prompt cache. Usually the biggest
//     number by far because a long session re-reads ~100k of context on
//     every turn. Cheap per-token but volume makes it meaningful.
//
//   investment tokens = cache_write (cache_creation_input_tokens)
//     tokens written INTO the prompt cache. You pay extra for these
//     up-front, then subsequent reads are cheap.
//
//   cache ROI = cache_read / cache_write
//     dimensionless. >1 means every written cache block was read at
//     least once, which is how cache writes pay back. Bigger = better
//     amortization.
//
//   cost density = cost / output_tokens
//     what a single generated output token really costs you after you
//     amortize all the input, cache-write, and cache-read load the
//     model had to process to produce it. This is the truest "dollars
//     per unit of useful model output" number.

import type {
  TokenBucket,
  DayBucket,
  RollingPoint,
  UsageReport
} from './types'

export interface BucketDerived {
  total_tokens: number
  fresh_tokens: number
  context_tokens: number
  investment_tokens: number
  cache_hit_rate: number         // cache_read / (cache_read + input + cache_write)
  cache_roi: number              // cache_read / cache_write (0 if no writes)
  fresh_share: number            // fresh_tokens / total_tokens
  cost_per_message: number
  cost_per_fresh_ktoken: number  // $ per 1K fresh tokens
  cost_per_output_ktoken: number // $ per 1K output tokens (cost density)
  output_share_of_cost: number   // cost_output / cost_usd
  cache_read_share_of_cost: number
  cache_write_share_of_cost: number
  input_share_of_cost: number
}

export function deriveBucket(b: TokenBucket): BucketDerived {
  const total =
    b.input_tokens + b.output_tokens + b.cache_write_tokens + b.cache_read_tokens
  const fresh = b.input_tokens + b.output_tokens
  const context = b.cache_read_tokens
  const invest = b.cache_write_tokens
  const inputish = b.input_tokens + b.cache_write_tokens + b.cache_read_tokens

  const cache_hit_rate = inputish > 0 ? b.cache_read_tokens / inputish : 0
  const cache_roi = b.cache_write_tokens > 0 ? b.cache_read_tokens / b.cache_write_tokens : 0
  const fresh_share = total > 0 ? fresh / total : 0

  const cost_per_message = b.messages > 0 ? b.cost_usd / b.messages : 0
  const cost_per_fresh_ktoken = fresh > 0 ? (b.cost_usd / fresh) * 1000 : 0
  const cost_per_output_ktoken =
    b.output_tokens > 0 ? (b.cost_usd / b.output_tokens) * 1000 : 0

  const c = b.cost_usd
  return {
    total_tokens: total,
    fresh_tokens: fresh,
    context_tokens: context,
    investment_tokens: invest,
    cache_hit_rate,
    cache_roi,
    fresh_share,
    cost_per_message,
    cost_per_fresh_ktoken,
    cost_per_output_ktoken,
    output_share_of_cost: c > 0 ? b.cost_output / c : 0,
    cache_read_share_of_cost: c > 0 ? b.cost_cache_read / c : 0,
    cache_write_share_of_cost: c > 0 ? b.cost_cache_write / c : 0,
    input_share_of_cost: c > 0 ? b.cost_input / c : 0
  }
}

// Per-entity "cost per user prompt". Kept separate because prompts aren't
// on TokenBucket (they're on NamedBucket, DayBucket, SessionBucket).
export function costPerPrompt(cost: number, prompts: number): number {
  return prompts > 0 ? cost / prompts : 0
}

// ----- rolling windows ------------------------------------------------------

// Fills missing days with zeros so the rolling window isn't biased by
// skipping rest days. `days` must be sorted ascending.
export function expandDays(days: DayBucket[]): DayBucket[] {
  if (days.length === 0) return []
  const byDay = new Map(days.map((d) => [d.day, d]))
  const first = new Date(days[0].day + 'T00:00:00Z').getTime()
  const last = new Date(days[days.length - 1].day + 'T00:00:00Z').getTime()
  const out: DayBucket[] = []
  for (let t = first; t <= last; t += 86400000) {
    const iso = new Date(t).toISOString().slice(0, 10)
    const existing = byDay.get(iso)
    if (existing) {
      out.push(existing)
    } else {
      out.push({
        day: iso,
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
        lines_removed: 0,
        user_prompts: 0,
        sessions: 0,
        top_model: null
      })
    }
  }
  return out
}

export function rolling7(days: DayBucket[]): RollingPoint[] {
  const filled = expandDays(days)
  const out: RollingPoint[] = []
  for (let i = 0; i < filled.length; i++) {
    const start = Math.max(0, i - 6)
    let cost = 0
    let costOutput = 0
    let prompts = 0
    let sessions = 0
    let linesAdded = 0
    let cacheRead = 0
    let cacheWrite = 0
    let fresh = 0
    let total = 0
    for (let j = start; j <= i; j++) {
      const d = filled[j]
      cost += d.cost_usd
      costOutput += d.cost_output
      prompts += d.user_prompts
      sessions += d.sessions
      linesAdded += d.lines_added
      cacheRead += d.cache_read_tokens
      cacheWrite += d.cache_write_tokens
      fresh += d.input_tokens + d.output_tokens
      total +=
        d.input_tokens + d.output_tokens + d.cache_write_tokens + d.cache_read_tokens
    }
    const window = i - start + 1
    out.push({
      day: filled[i].day,
      cost_ma7: cost / window,
      prompts_ma7: prompts / window,
      cost_per_prompt_ma7: prompts > 0 ? cost / prompts : 0,
      cache_roi_ma7: cacheWrite > 0 ? cacheRead / cacheWrite : 0,
      fresh_share_ma7: total > 0 ? fresh / total : 0,
      lines_added_ma7: linesAdded / window,
      sessions_ma7: sessions / window,
      cost_per_line_ma7: linesAdded > 0 ? cost / linesAdded : 0,
      effective_rate_ma7: total > 0 ? (cost / total) * 1_000_000 : 0,
      output_share_of_cost_ma7: cost > 0 ? costOutput / cost : 0
    })
  }
  return out
}

// ----- week-over-week deltas ------------------------------------------------

export interface WindowCompare {
  last: TokenBucket & { user_prompts: number }
  prior: TokenBucket & { user_prompts: number }
  lastDays: number
  priorDays: number
  costDelta: number           // fractional change, e.g. 0.15 = +15%
  promptDelta: number
  costPerPromptDelta: number
  cacheRoiDelta: number
}

function emptyBucket(): TokenBucket & { user_prompts: number } {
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
    lines_removed: 0,
    user_prompts: 0
  }
}

function addDay(acc: TokenBucket & { user_prompts: number }, d: DayBucket): void {
  acc.input_tokens += d.input_tokens
  acc.output_tokens += d.output_tokens
  acc.cache_write_tokens += d.cache_write_tokens
  acc.cache_read_tokens += d.cache_read_tokens
  acc.cost_input += d.cost_input
  acc.cost_output += d.cost_output
  acc.cost_cache_write += d.cost_cache_write
  acc.cost_cache_read += d.cost_cache_read
  acc.cost_usd += d.cost_usd
  acc.messages += d.messages
  acc.lines_added += d.lines_added
  acc.lines_removed += d.lines_removed
  acc.user_prompts += d.user_prompts
}

export function compareWindows(days: DayBucket[], windowDays = 7): WindowCompare {
  const filled = expandDays(days)
  const n = filled.length
  const last = emptyBucket()
  const prior = emptyBucket()
  const lastStart = Math.max(0, n - windowDays)
  const priorStart = Math.max(0, n - 2 * windowDays)
  for (let i = lastStart; i < n; i++) addDay(last, filled[i])
  for (let i = priorStart; i < lastStart; i++) addDay(prior, filled[i])

  const lastD = deriveBucket(last)
  const priorD = deriveBucket(prior)
  const lastCPP = costPerPrompt(last.cost_usd, last.user_prompts)
  const priorCPP = costPerPrompt(prior.cost_usd, prior.user_prompts)

  const pct = (a: number, b: number): number => (b > 0 ? (a - b) / b : 0)

  return {
    last,
    prior,
    lastDays: n - lastStart,
    priorDays: lastStart - priorStart,
    costDelta: pct(last.cost_usd, prior.cost_usd),
    promptDelta: pct(last.user_prompts, prior.user_prompts),
    costPerPromptDelta: pct(lastCPP, priorCPP),
    cacheRoiDelta: pct(lastD.cache_roi, priorD.cache_roi)
  }
}

// Top-level convenience: feed in a UsageReport, get every ratio at once.
export interface ReportDerived {
  totals: BucketDerived
  costPerPrompt: number
  costPerSession: number
  costPerDay: number
  promptsPerSession: number
  messagesPerPrompt: number
  durationAvgSec: number
  concentration: number       // Herfindahl-style: sum((share_i)^2) across projects (used by insights LLM)
  topProjectShare: number     // share of total cost held by the single biggest project
  dollarGini: number          // 0 = even across days, 1 = all on one day
  peakHour: number | null
  peakWeekday: number | null
  topModelShare: number
  wow: WindowCompare
}

function gini(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  let cum = 0
  let weighted = 0
  for (let i = 0; i < n; i++) {
    cum += sorted[i]
    weighted += (i + 1) * sorted[i]
  }
  if (cum === 0) return 0
  return (2 * weighted) / (n * cum) - (n + 1) / n
}

export function deriveReport(r: UsageReport): ReportDerived {
  const t = r.totals
  const totals = deriveBucket(t)

  const daysActive = t.days_active || r.days.length
  const sessionDurations = r.sessions.map((s) => s.duration_sec).filter((x) => x > 0)
  const durationAvg =
    sessionDurations.length > 0
      ? sessionDurations.reduce((a, b) => a + b, 0) / sessionDurations.length
      : 0

  let peakHour: number | null = null
  let peakHourCost = -1
  for (const h of r.hours) {
    if (h.cost_usd > peakHourCost) {
      peakHourCost = h.cost_usd
      peakHour = h.hour
    }
  }
  let peakWeekday: number | null = null
  let peakWeekdayCost = -1
  for (const w of r.weekdays) {
    if (w.cost_usd > peakWeekdayCost) {
      peakWeekdayCost = w.cost_usd
      peakWeekday = w.weekday
    }
  }

  const shares =
    t.cost_usd > 0 ? r.projects.map((p) => p.cost_usd / t.cost_usd) : []
  const concentration = shares.reduce((acc, s) => acc + s * s, 0)
  const topProjectShare = shares[0] ?? 0

  const topModel = r.models[0]
  const topModelShare = topModel && t.cost_usd > 0 ? topModel.cost_usd / t.cost_usd : 0

  return {
    totals,
    costPerPrompt: costPerPrompt(t.cost_usd, t.user_prompts),
    costPerSession: t.sessions > 0 ? t.cost_usd / t.sessions : 0,
    costPerDay: daysActive > 0 ? t.cost_usd / daysActive : 0,
    promptsPerSession: t.sessions > 0 ? t.user_prompts / t.sessions : 0,
    messagesPerPrompt: t.user_prompts > 0 ? t.messages / t.user_prompts : 0,
    durationAvgSec: durationAvg,
    concentration,
    topProjectShare,
    dollarGini: gini(r.days.map((d) => d.cost_usd)),
    peakHour,
    peakWeekday,
    topModelShare,
    wow: compareWindows(r.days, 7)
  }
}
