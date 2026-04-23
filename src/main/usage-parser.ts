// Parses every session JSONL file under ~/.claude/projects/ and builds
// aggregated token/cost stats. Tracks rich per-entity buckets so the
// renderer can compute every derived ratio without a second pass:
//
//   * per-project: cost, prompts, sessions, first/last activity, top model
//   * per-model:   cost, prompts, sessions, first/last activity
//   * per-day:     cost, prompts, sessions, top model
//   * per-session: cost, prompts, duration, top model
//   * per-hour:    cost/prompts bucketed by local hour of day
//   * per-weekday: cost/prompts bucketed by local weekday (0 = Sun)
//
// Cost is tracked split by token class (input/output/cache-write/cache-read)
// so dollar attribution stays accurate across mixed-model aggregation.

import { createReadStream, promises as fs, type Dirent } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  DayBucket,
  HourBucket,
  NamedBucket,
  SessionBucket,
  TokenBucket,
  Totals,
  UsageReport,
  WeekdayBucket
} from '@shared/types'
import { rolling7 } from '@shared/derive'
import { costSplit } from './pricing'
import { getLogger, logError } from './logger'

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const CLAUDE_HOME = process.env.CLAUDE_HOME ?? join(homedir(), '.claude')
const PROJECTS_DIR = join(CLAUDE_HOME, 'projects')

export function getClaudeDir(): string {
  return CLAUDE_HOME
}

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------
export function normalizePath(p: string): string {
  if (!p) return p
  let out = p.replace(/\//g, '\\')
  if (out.length >= 2 && out[1] === ':') {
    out = out[0].toUpperCase() + out.slice(1)
  }
  return out
}

const CWD_RE = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/

// Look for a ``"cwd": "..."`` entry near the top of a session file. Session
// files almost always open with a user-message record carrying the real
// working directory — reading the first ~64 KB finds it without paying for
// a full parse.
export async function sniffCwd(path: string): Promise<string | null> {
  let fh: FileHandle | null = null
  try {
    fh = await fs.open(path, 'r')
    const buf = Buffer.alloc(65536)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const chunk = buf.toString('utf8', 0, bytesRead)
    const m = CWD_RE.exec(chunk)
    if (!m) return null
    try {
      const parsed = JSON.parse('"' + m[1] + '"') as string
      return normalizePath(parsed)
    } catch {
      return normalizePath(m[1].replace(/\\\\/g, '\\'))
    }
  } catch {
    return null
  } finally {
    if (fh) await fh.close()
  }
}

export function decodeProjectFolder(folderName: string): string {
  let s = folderName
  if (s.length >= 2 && s[1] === '-') {
    s = s[0].toUpperCase() + ':' + s.slice(2)
  }
  return s.replace(/-/g, '/').replace(/\/\//g, '/')
}

// ---------------------------------------------------------------------------
// Bucket factories
// ---------------------------------------------------------------------------
function newTokenBucket(): TokenBucket {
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
    messages: 0
  }
}

function newTotals(): Totals {
  return {
    ...newTokenBucket(),
    sessions: 0,
    user_prompts: 0,
    days_active: 0,
    first_activity: null,
    last_activity: null,
    total_duration_sec: 0,
    active_session_count: 0
  }
}

interface WalkState {
  totals: Totals
  perProject: Map<string, TokenBucket>
  perModel: Map<string, TokenBucket>
  perDay: Map<string, TokenBucket>
  perHour: Map<number, TokenBucket>
  perWeekday: Map<number, TokenBucket>
  perSession: Map<
    string,
    TokenBucket & {
      first_seen: string | null
      last_seen: string | null
      user_prompts: number
    }
  >

  // Counts that don't live on TokenBucket
  projectPrompts: Map<string, number>
  modelPrompts: Map<string, number>
  dayPrompts: Map<string, number>
  hourPrompts: Map<number, number>
  weekdayPrompts: Map<number, number>

  // Membership sets for counting unique sessions per project/model/day
  sessionsByProject: Map<string, Set<string>>
  sessionsByModel: Map<string, Set<string>>
  sessionsByDay: Map<string, Set<string>>

  // First/last activity timestamps per project/model
  projectFirstSeen: Map<string, string>
  projectLastSeen: Map<string, string>
  modelFirstSeen: Map<string, string>
  modelLastSeen: Map<string, string>

  // For "top model" attribution on projects/days/sessions
  projectModelCost: Map<string, Map<string, number>>
  dayModelCost: Map<string, Map<string, number>>
  sessionModelCost: Map<string, Map<string, number>>

  sessionToProject: Map<string, string>
}

// ---------------------------------------------------------------------------
// Accumulators
// ---------------------------------------------------------------------------
interface MsgSample {
  inp: number
  out: number
  cw: number
  cr: number
  costInput: number
  costOutput: number
  costCacheWrite: number
  costCacheRead: number
  cost: number
}

function addSample(b: TokenBucket, s: MsgSample): void {
  b.input_tokens += s.inp
  b.output_tokens += s.out
  b.cache_write_tokens += s.cw
  b.cache_read_tokens += s.cr
  b.cost_input += s.costInput
  b.cost_output += s.costOutput
  b.cost_cache_write += s.costCacheWrite
  b.cost_cache_read += s.costCacheRead
  b.cost_usd += s.cost
  b.messages += 1
}

function ensureBucket<K>(m: Map<K, TokenBucket>, key: K): TokenBucket {
  let b = m.get(key)
  if (!b) {
    b = newTokenBucket()
    m.set(key, b)
  }
  return b
}

function bumpMap<K>(m: Map<K, number>, key: K, by = 1): void {
  m.set(key, (m.get(key) ?? 0) + by)
}

function addToInnerCost(
  outer: Map<string, Map<string, number>>,
  outerKey: string,
  innerKey: string,
  cost: number
): void {
  let inner = outer.get(outerKey)
  if (!inner) {
    inner = new Map()
    outer.set(outerKey, inner)
  }
  inner.set(innerKey, (inner.get(innerKey) ?? 0) + cost)
}

function minTs(a: string | null, b: string): string {
  if (!a) return b
  return b < a ? b : a
}
function maxTs(a: string | null, b: string): string {
  if (!a) return b
  return b > a ? b : a
}

function topEntry(m: Map<string, number> | undefined): { name: string; share: number } | null {
  if (!m || m.size === 0) return null
  let best: string | null = null
  let bestVal = -1
  let total = 0
  for (const [k, v] of m) {
    total += v
    if (v > bestVal) {
      bestVal = v
      best = k
    }
  }
  if (!best || total <= 0) return null
  return { name: best, share: bestVal / total }
}

// ---------------------------------------------------------------------------
// File parsing
// ---------------------------------------------------------------------------
async function parseFile(path: string, projectLabel: string, state: WalkState): Promise<void> {
  const rl = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  for await (const rawLine of rl) {
    const line = rawLine.trim()
    if (!line) continue

    let rec: Record<string, unknown>
    try {
      rec = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }

    const rtype = rec['type']

    if (rtype === 'user') {
      const sid = rec['sessionId'] as string | undefined
      const ts = (rec['timestamp'] as string | undefined) ?? ''
      state.totals.user_prompts += 1

      if (sid) {
        if (!state.sessionToProject.has(sid)) {
          state.sessionToProject.set(sid, projectLabel)
        }
        let sb = state.perSession.get(sid)
        if (!sb) {
          sb = {
            ...newTokenBucket(),
            first_seen: null,
            last_seen: null,
            user_prompts: 0
          }
          state.perSession.set(sid, sb)
        }
        sb.user_prompts += 1
        if (ts) {
          if (!sb.first_seen || ts < sb.first_seen) sb.first_seen = ts
          if (!sb.last_seen || ts > sb.last_seen) sb.last_seen = ts
        }
      }

      bumpMap(state.projectPrompts, projectLabel)
      if (ts) {
        const day = ts.slice(0, 10)
        bumpMap(state.dayPrompts, day)
        const d = new Date(ts)
        if (!isNaN(d.getTime())) {
          bumpMap(state.hourPrompts, d.getHours())
          bumpMap(state.weekdayPrompts, d.getDay())
        }
      }
      continue
    }

    if (rtype !== 'assistant') continue

    const msg = (rec['message'] ?? {}) as Record<string, unknown>
    const usage = msg['usage'] as Record<string, number | null> | undefined
    if (!usage) continue

    const model = (msg['model'] as string | undefined) ?? 'unknown'
    const sid = (rec['sessionId'] as string | undefined) ?? 'unknown'
    const ts = (rec['timestamp'] as string | undefined) ?? ''
    const day = ts ? ts.slice(0, 10) : 'unknown'

    const inp = (usage['input_tokens'] ?? 0) as number
    const out = (usage['output_tokens'] ?? 0) as number
    const cw = (usage['cache_creation_input_tokens'] ?? 0) as number
    const cr = (usage['cache_read_input_tokens'] ?? 0) as number
    const split = costSplit(model, usage)

    const sample: MsgSample = {
      inp,
      out,
      cw,
      cr,
      costInput: split.input,
      costOutput: split.output,
      costCacheWrite: split.cacheWrite,
      costCacheRead: split.cacheRead,
      cost: split.total
    }

    addSample(state.totals, sample)
    addSample(ensureBucket(state.perProject, projectLabel), sample)
    addSample(ensureBucket(state.perModel, model), sample)
    addSample(ensureBucket(state.perDay, day), sample)

    let sb = state.perSession.get(sid)
    if (!sb) {
      sb = {
        ...newTokenBucket(),
        first_seen: null,
        last_seen: null,
        user_prompts: 0
      }
      state.perSession.set(sid, sb)
    }
    addSample(sb, sample)

    if (ts) {
      sb.first_seen = minTs(sb.first_seen, ts)
      sb.last_seen = maxTs(sb.last_seen, ts)

      const d = new Date(ts)
      if (!isNaN(d.getTime())) {
        addSample(ensureBucket(state.perHour, d.getHours()), sample)
        addSample(ensureBucket(state.perWeekday, d.getDay()), sample)
      }

      state.totals.first_activity = minTs(state.totals.first_activity, ts)
      state.totals.last_activity = maxTs(state.totals.last_activity, ts)

      state.projectFirstSeen.set(
        projectLabel,
        minTs(state.projectFirstSeen.get(projectLabel) ?? null, ts)
      )
      state.projectLastSeen.set(
        projectLabel,
        maxTs(state.projectLastSeen.get(projectLabel) ?? null, ts)
      )
      state.modelFirstSeen.set(
        model,
        minTs(state.modelFirstSeen.get(model) ?? null, ts)
      )
      state.modelLastSeen.set(
        model,
        maxTs(state.modelLastSeen.get(model) ?? null, ts)
      )
    }

    // Uniqueness sets
    let pSet = state.sessionsByProject.get(projectLabel)
    if (!pSet) {
      pSet = new Set()
      state.sessionsByProject.set(projectLabel, pSet)
    }
    pSet.add(sid)

    let mSet = state.sessionsByModel.get(model)
    if (!mSet) {
      mSet = new Set()
      state.sessionsByModel.set(model, mSet)
    }
    mSet.add(sid)

    let dSet = state.sessionsByDay.get(day)
    if (!dSet) {
      dSet = new Set()
      state.sessionsByDay.set(day, dSet)
    }
    dSet.add(sid)

    addToInnerCost(state.projectModelCost, projectLabel, model, split.total)
    addToInnerCost(state.dayModelCost, day, model, split.total)
    addToInnerCost(state.sessionModelCost, sid, model, split.total)

    if (!state.sessionToProject.has(sid)) {
      state.sessionToProject.set(sid, projectLabel)
    }
  }
}

async function listJsonl(dir: string): Promise<string[]> {
  const out: string[] = []
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...(await listJsonl(full)))
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
export async function parseAllSessions(): Promise<UsageReport> {
  const log = getLogger()
  const started = Date.now()

  const emptyReport = (): UsageReport => ({
    totals: newTotals(),
    projects: [],
    models: [],
    days: [],
    sessions: [],
    hours: [],
    weekdays: [],
    rolling: [],
    generated_at: new Date().toISOString(),
    claude_dir: CLAUDE_HOME,
    file_count: 0,
    parse_ms: Date.now() - started
  })

  try {
    await fs.access(PROJECTS_DIR)
  } catch {
    log.warn({ projectsDir: PROJECTS_DIR }, 'projects dir missing')
    return emptyReport()
  }

  const files = await listJsonl(PROJECTS_DIR)
  log.info({ count: files.length }, 'parsing session files')

  const state: WalkState = {
    totals: newTotals(),
    perProject: new Map(),
    perModel: new Map(),
    perDay: new Map(),
    perHour: new Map(),
    perWeekday: new Map(),
    perSession: new Map(),
    projectPrompts: new Map(),
    modelPrompts: new Map(),
    dayPrompts: new Map(),
    hourPrompts: new Map(),
    weekdayPrompts: new Map(),
    sessionsByProject: new Map(),
    sessionsByModel: new Map(),
    sessionsByDay: new Map(),
    projectFirstSeen: new Map(),
    projectLastSeen: new Map(),
    modelFirstSeen: new Map(),
    modelLastSeen: new Map(),
    projectModelCost: new Map(),
    dayModelCost: new Map(),
    sessionModelCost: new Map(),
    sessionToProject: new Map()
  }

  for (const path of files) {
    const parent = path.split(/[\\/]/).slice(-2, -1)[0] ?? ''
    const projectLabel = (await sniffCwd(path)) ?? decodeProjectFolder(parent)
    try {
      await parseFile(path, projectLabel, state)
    } catch (err) {
      logError('failed to parse session file', err, { path })
    }
  }

  state.totals.sessions = state.perSession.size
  state.totals.days_active = state.perDay.size

  const projects: NamedBucket[] = [...state.perProject.entries()]
    .map(([name, b]) => {
      const top = topEntry(state.projectModelCost.get(name))
      return {
        name,
        ...b,
        user_prompts: state.projectPrompts.get(name) ?? 0,
        sessions: state.sessionsByProject.get(name)?.size ?? 0,
        first_seen: state.projectFirstSeen.get(name) ?? null,
        last_seen: state.projectLastSeen.get(name) ?? null,
        top_model: top?.name ?? null,
        top_model_share: top?.share ?? 0,
        total_duration_sec: 0
      }
    })
    .sort((a, b) => b.cost_usd - a.cost_usd)

  const models: NamedBucket[] = [...state.perModel.entries()]
    .map(([name, b]) => ({
      name,
      ...b,
      user_prompts: 0, // prompts are user turns, not model-attributable
      sessions: state.sessionsByModel.get(name)?.size ?? 0,
      first_seen: state.modelFirstSeen.get(name) ?? null,
      last_seen: state.modelLastSeen.get(name) ?? null,
      top_model: null,
      top_model_share: 0,
      total_duration_sec: 0
    }))
    .sort((a, b) => b.cost_usd - a.cost_usd)

  const days: DayBucket[] = [...state.perDay.entries()]
    .map(([day, b]) => {
      const top = topEntry(state.dayModelCost.get(day))
      return {
        day,
        ...b,
        user_prompts: state.dayPrompts.get(day) ?? 0,
        sessions: state.sessionsByDay.get(day)?.size ?? 0,
        top_model: top?.name ?? null
      }
    })
    .sort((a, b) => a.day.localeCompare(b.day))

  const sessions: SessionBucket[] = [...state.perSession.entries()]
    .map(([sid, b]) => {
      const top = topEntry(state.sessionModelCost.get(sid))
      const first = b.first_seen
      const last = b.last_seen
      const duration =
        first && last
          ? Math.max(0, Math.floor((Date.parse(last) - Date.parse(first)) / 1000))
          : 0
      return {
        session_id: sid,
        project: state.sessionToProject.get(sid) ?? 'unknown',
        input_tokens: b.input_tokens,
        output_tokens: b.output_tokens,
        cache_write_tokens: b.cache_write_tokens,
        cache_read_tokens: b.cache_read_tokens,
        cost_input: b.cost_input,
        cost_output: b.cost_output,
        cost_cache_write: b.cost_cache_write,
        cost_cache_read: b.cost_cache_read,
        cost_usd: b.cost_usd,
        messages: b.messages,
        first_seen: first,
        last_seen: last,
        duration_sec: duration,
        user_prompts: b.user_prompts,
        top_model: top?.name ?? null
      }
    })
    .sort((a, b) => b.cost_usd - a.cost_usd)

  // Aggregate wall-clock session durations up to totals, projects, and models.
  // Wall-clock = last_seen − first_seen per session; includes idle gaps. Each
  // session is counted once; the session is attributed to its project and to
  // its top-model-by-cost.
  const projectByName = new Map<string, NamedBucket>(projects.map((p) => [p.name, p]))
  const modelByName = new Map<string, NamedBucket>(models.map((m) => [m.name, m]))
  for (const s of sessions) {
    if (s.duration_sec <= 0) continue
    state.totals.total_duration_sec += s.duration_sec
    state.totals.active_session_count += 1
    const p = projectByName.get(s.project)
    if (p) p.total_duration_sec += s.duration_sec
    if (s.top_model) {
      const m = modelByName.get(s.top_model)
      if (m) m.total_duration_sec += s.duration_sec
    }
  }

  const hours: HourBucket[] = [...state.perHour.entries()]
    .map(([hour, b]) => ({
      hour,
      ...b,
      user_prompts: state.hourPrompts.get(hour) ?? 0
    }))
    .sort((a, b) => a.hour - b.hour)

  const weekdays: WeekdayBucket[] = [...state.perWeekday.entries()]
    .map(([weekday, b]) => ({
      weekday,
      ...b,
      user_prompts: state.weekdayPrompts.get(weekday) ?? 0
    }))
    .sort((a, b) => a.weekday - b.weekday)

  const rolling = rolling7(days)

  const report: UsageReport = {
    totals: state.totals,
    projects,
    models,
    days,
    sessions,
    hours,
    weekdays,
    rolling,
    generated_at: new Date().toISOString(),
    claude_dir: CLAUDE_HOME,
    file_count: files.length,
    parse_ms: Date.now() - started
  }

  log.info(
    {
      messages: state.totals.messages,
      sessions: state.totals.sessions,
      cost: state.totals.cost_usd,
      projects: projects.length,
      days: days.length
    },
    'parse complete'
  )
  return report
}
