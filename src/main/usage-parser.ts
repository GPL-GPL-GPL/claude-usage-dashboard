// Parses every session JSONL file under ~/.claude/projects/ AND every
// Codex rollout under ~/.codex/sessions/, then builds aggregated
// token/cost stats. Tracks rich per-entity buckets so the renderer can
// compute every derived ratio without a second pass:
//
//   * per-project: cost, prompts, sessions, first/last activity, top model
//   * per-model:   cost, prompts, sessions, first/last activity
//   * per-day:     cost, prompts, sessions, top model
//   * per-session: cost, prompts, duration, top model, source
//   * per-hour:    cost/prompts bucketed by local hour of day
//   * per-weekday: cost/prompts bucketed by local weekday (0 = Sun)
//
// Cost is tracked split by token class (input/output/cache-write/cache-read)
// so dollar attribution stays accurate across mixed-model aggregation.
//
// The parser produces a SourcedReport with three independent aggregations
// — `all`, `claude`, `codex` — by feeding every parsed event into the
// `all` state plus its source-specific state.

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
  Source,
  SourcedReport,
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
const CODEX_HOME = process.env.CODEX_HOME ?? join(homedir(), '.codex')
const CLAUDE_PROJECTS_DIR = join(CLAUDE_HOME, 'projects')
const CODEX_SESSIONS_DIR = join(CODEX_HOME, 'sessions')

export function getClaudeDir(): string {
  return CLAUDE_HOME
}

export function getCodexDir(): string {
  return CODEX_HOME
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
    messages: 0,
    lines_added: 0,
    lines_removed: 0
  }
}

function countLines(s: string | undefined | null): number {
  if (!s) return 0
  let nl = 0
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) nl++
  return s.charCodeAt(s.length - 1) === 10 ? nl : nl + 1
}

// Parse a Codex apply_patch payload (custom envelope with `*** Begin Patch`
// + per-file headers + `+`/`-` prefixed lines). Returns aggregate add/remove
// counts. Headers and hunk markers are skipped.
function countCodexPatch(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  let i = 0
  while (i < patch.length) {
    let j = i
    while (j < patch.length && patch.charCodeAt(j) !== 10) j++
    const line = patch.slice(i, j)
    i = j + 1
    if (line.startsWith('*** ')) continue
    if (line.startsWith('@@')) continue
    if (line.length === 0) continue
    const c = line.charCodeAt(0)
    if (c === 43 /* + */) added++
    else if (c === 45 /* - */) removed++
  }
  return { added, removed }
}

function newTotals(): Totals {
  return {
    ...newTokenBucket(),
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
}

// Max gap between consecutive events that still counts as the user being
// hands-on. Anything longer is treated as idle and dropped from
// active_duration_sec. 5 min is long enough to cover model think-time on
// hard prompts but short enough that a coffee break won't sneak in.
const ACTIVE_GAP_MAX_SEC = 300

interface SessionExtra extends TokenBucket {
  first_seen: string | null
  last_seen: string | null
  user_prompts: number
  source: Source
  // Running total of inter-event gaps <= ACTIVE_GAP_MAX_SEC. Diverges from
  // wall-clock (last_seen - first_seen) once a session has any idle stretch.
  active_seconds: number
  // Timestamp of the most recent event seen for this session, used to
  // compute the next gap. Events arrive in file order which is chronological
  // within a single Claude/Codex session file.
  prev_event_ts: string | null
}

interface WalkState {
  totals: Totals
  rawUserRecords: number
  perProject: Map<string, TokenBucket>
  perModel: Map<string, TokenBucket>
  perDay: Map<string, TokenBucket>
  perHour: Map<number, TokenBucket>
  perWeekday: Map<number, TokenBucket>
  perSession: Map<string, SessionExtra>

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

function newWalkState(): WalkState {
  return {
    totals: newTotals(),
    rawUserRecords: 0,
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
// Event model
// ---------------------------------------------------------------------------
// Both Claude and Codex JSONL formats reduce to the same two events.
// Reading once and applying to multiple states (all, source-specific) is
// cheaper than re-walking files per state.
type ParseEvent =
  | {
      kind: 'prompt'
      ts: string
      sid: string | null
      project: string
      source: Source
    }
  | {
      kind: 'sample'
      ts: string
      sid: string
      model: string
      project: string
      source: Source
      sample: MsgSample
    }
  | {
      kind: 'edit'
      ts: string
      sid: string | null
      model: string
      project: string
      source: Source
      linesAdded: number
      linesRemoved: number
    }
  // Sidecar event: emitted once per raw `type:"user"` Claude record (and
  // once per Codex `user_message`) BEFORE any prompt-shaped filter runs.
  // Used to surface the unfiltered count alongside user_prompts so the
  // rubric can sanity-check that filter ratio.
  | {
      kind: 'raw_user'
      source: Source
    }

function ensureSession(state: WalkState, sid: string, source: Source): SessionExtra {
  let sb = state.perSession.get(sid)
  if (!sb) {
    sb = {
      ...newTokenBucket(),
      first_seen: null,
      last_seen: null,
      user_prompts: 0,
      source,
      active_seconds: 0,
      prev_event_ts: null
    }
    state.perSession.set(sid, sb)
  }
  return sb
}

// Update active-duration tracking for a session given the timestamp of an
// event we just processed. The first event in a session seeds prev_event_ts
// and contributes nothing; each subsequent event adds the gap if it's <=
// ACTIVE_GAP_MAX_SEC. Negative or zero gaps (out-of-order or same-ts events)
// don't move the needle.
function bumpActive(sb: SessionExtra, ts: string): void {
  if (!ts) return
  const tsMs = Date.parse(ts)
  if (!Number.isFinite(tsMs)) return
  if (sb.prev_event_ts) {
    const prevMs = Date.parse(sb.prev_event_ts)
    if (Number.isFinite(prevMs)) {
      const gapSec = (tsMs - prevMs) / 1000
      if (gapSec > 0 && gapSec <= ACTIVE_GAP_MAX_SEC) {
        sb.active_seconds += gapSec
      }
    }
  }
  if (!sb.prev_event_ts || ts > sb.prev_event_ts) {
    sb.prev_event_ts = ts
  }
}

function addLines(b: TokenBucket, added: number, removed: number): void {
  b.lines_added += added
  b.lines_removed += removed
}

function applyEvent(state: WalkState, ev: ParseEvent): void {
  if (ev.kind === 'raw_user') {
    state.rawUserRecords += 1
    return
  }

  if (ev.kind === 'edit') {
    const { ts, sid, model, project, source, linesAdded, linesRemoved } = ev
    if (linesAdded === 0 && linesRemoved === 0) return
    addLines(state.totals, linesAdded, linesRemoved)
    addLines(ensureBucket(state.perProject, project), linesAdded, linesRemoved)
    addLines(ensureBucket(state.perModel, model), linesAdded, linesRemoved)
    if (sid) {
      const sb = ensureSession(state, sid, source)
      addLines(sb, linesAdded, linesRemoved)
      if (ts) bumpActive(sb, ts)
    }
    if (ts) {
      const day = ts.slice(0, 10)
      addLines(ensureBucket(state.perDay, day), linesAdded, linesRemoved)
      const d = new Date(ts)
      if (!isNaN(d.getTime())) {
        addLines(ensureBucket(state.perHour, d.getHours()), linesAdded, linesRemoved)
        addLines(ensureBucket(state.perWeekday, d.getDay()), linesAdded, linesRemoved)
      }
    }
    return
  }

  if (ev.kind === 'prompt') {
    state.totals.user_prompts += 1
    if (ev.sid) {
      if (!state.sessionToProject.has(ev.sid)) {
        state.sessionToProject.set(ev.sid, ev.project)
      }
      const sb = ensureSession(state, ev.sid, ev.source)
      sb.user_prompts += 1
      if (ev.ts) {
        if (!sb.first_seen || ev.ts < sb.first_seen) sb.first_seen = ev.ts
        if (!sb.last_seen || ev.ts > sb.last_seen) sb.last_seen = ev.ts
        bumpActive(sb, ev.ts)
      }
    }
    bumpMap(state.projectPrompts, ev.project)
    if (ev.ts) {
      const day = ev.ts.slice(0, 10)
      bumpMap(state.dayPrompts, day)
      const d = new Date(ev.ts)
      if (!isNaN(d.getTime())) {
        bumpMap(state.hourPrompts, d.getHours())
        bumpMap(state.weekdayPrompts, d.getDay())
      }
    }
    return
  }

  // sample
  const { ts, sid, model, project, source, sample } = ev
  const day = ts ? ts.slice(0, 10) : 'unknown'

  addSample(state.totals, sample)
  addSample(ensureBucket(state.perProject, project), sample)
  addSample(ensureBucket(state.perModel, model), sample)
  addSample(ensureBucket(state.perDay, day), sample)

  const sb = ensureSession(state, sid, source)
  addSample(sb, sample)

  if (ts) {
    sb.first_seen = minTs(sb.first_seen, ts)
    sb.last_seen = maxTs(sb.last_seen, ts)
    bumpActive(sb, ts)

    const d = new Date(ts)
    if (!isNaN(d.getTime())) {
      addSample(ensureBucket(state.perHour, d.getHours()), sample)
      addSample(ensureBucket(state.perWeekday, d.getDay()), sample)
    }

    state.totals.first_activity = minTs(state.totals.first_activity, ts)
    state.totals.last_activity = maxTs(state.totals.last_activity, ts)

    state.projectFirstSeen.set(
      project,
      minTs(state.projectFirstSeen.get(project) ?? null, ts)
    )
    state.projectLastSeen.set(
      project,
      maxTs(state.projectLastSeen.get(project) ?? null, ts)
    )
    state.modelFirstSeen.set(model, minTs(state.modelFirstSeen.get(model) ?? null, ts))
    state.modelLastSeen.set(model, maxTs(state.modelLastSeen.get(model) ?? null, ts))
  }

  let pSet = state.sessionsByProject.get(project)
  if (!pSet) {
    pSet = new Set()
    state.sessionsByProject.set(project, pSet)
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

  addToInnerCost(state.projectModelCost, project, model, sample.cost)
  addToInnerCost(state.dayModelCost, day, model, sample.cost)
  addToInnerCost(state.sessionModelCost, sid, model, sample.cost)

  if (!state.sessionToProject.has(sid)) {
    state.sessionToProject.set(sid, project)
  }
}

// ---------------------------------------------------------------------------
// Claude file → events
// ---------------------------------------------------------------------------
async function* readClaudeFile(
  path: string,
  projectLabel: string
): AsyncGenerator<ParseEvent> {
  const rl = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  // Dedupe assistant messages by `message.id`. Claude Code occasionally
  // re-appends the same turn to a session file (e.g. after `--resume`,
  // or when a backup file lives alongside the live one). Without this
  // guard each duplicate would double-count tokens, cost, and edit
  // events. Tracked per-file; cross-file dedupe is left to the per-
  // session aggregation since each file walks its own JSONL.
  const seenMessageIds = new Set<string>()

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
      // Claude Code emits `type: "user"` for several things that are NOT
      // human turns: tool results (one per tool call), sidechain/subagent
      // messages, and synthetic meta records (slash-command bookkeeping,
      // hook reminders). Counting all of them inflates user_prompts by
      // ~9x in practice, which then distorts cost/prompt and prompts/session.
      // Only emit when the record looks like a real user turn.
      //
      // Emit a raw_user sidecar BEFORE filtering so the LLM rubric sees
      // the unfiltered count and can sanity-check the filter ratio.
      yield { kind: 'raw_user', source: 'claude' }
      if (rec['isMeta'] === true || rec['isSidechain'] === true) continue
      const msg = (rec['message'] ?? {}) as Record<string, unknown>
      const content = msg['content']
      if (Array.isArray(content)) {
        const hasToolResult = content.some(
          (c) => typeof c === 'object' && c !== null && (c as { type?: unknown }).type === 'tool_result'
        )
        if (hasToolResult) continue
      }
      const sid = (rec['sessionId'] as string | undefined) ?? null
      const ts = (rec['timestamp'] as string | undefined) ?? ''
      yield { kind: 'prompt', ts, sid, project: projectLabel, source: 'claude' }
      continue
    }

    if (rtype !== 'assistant') continue

    const msg = (rec['message'] ?? {}) as Record<string, unknown>
    const messageId = msg['id'] as string | undefined
    if (messageId) {
      if (seenMessageIds.has(messageId)) continue
      seenMessageIds.add(messageId)
    }
    const usage = msg['usage'] as Record<string, number | null> | undefined
    const model = (msg['model'] as string | undefined) ?? 'unknown'
    const sid = (rec['sessionId'] as string | undefined) ?? 'unknown'
    const ts = (rec['timestamp'] as string | undefined) ?? ''

    // Scan tool_use blocks for file-mutating tools and emit one edit event
    // per tool use. Tool failures aren't filtered (they live in a separate
    // `tool_result` user message later in the file); the inflation from
    // failed edits is small enough to ignore at the aggregate level.
    const content = msg['content']
    if (Array.isArray(content)) {
      for (const c of content) {
        if (!c || typeof c !== 'object') continue
        const block = c as { type?: unknown; name?: unknown; input?: unknown }
        if (block.type !== 'tool_use') continue
        const name = block.name as string | undefined
        const input = (block.input ?? {}) as Record<string, unknown>
        let added = 0
        let removed = 0
        if (name === 'Edit') {
          removed = countLines(input['old_string'] as string | undefined)
          added = countLines(input['new_string'] as string | undefined)
        } else if (name === 'Write') {
          // Lines removed unknown — Write overwrites whatever was there but
          // the prior content isn't in the JSONL. Counts as pure addition.
          added = countLines(input['content'] as string | undefined)
        } else if (name === 'MultiEdit') {
          const edits = input['edits']
          if (Array.isArray(edits)) {
            for (const e of edits) {
              if (!e || typeof e !== 'object') continue
              const er = e as Record<string, unknown>
              removed += countLines(er['old_string'] as string | undefined)
              added += countLines(er['new_string'] as string | undefined)
            }
          }
        }
        if (added > 0 || removed > 0) {
          yield {
            kind: 'edit',
            ts,
            sid: sid === 'unknown' ? null : sid,
            model,
            project: projectLabel,
            source: 'claude',
            linesAdded: added,
            linesRemoved: removed
          }
        }
      }
    }

    if (!usage) continue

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

    yield {
      kind: 'sample',
      ts,
      sid,
      model,
      project: projectLabel,
      source: 'claude',
      sample
    }
  }
}

// ---------------------------------------------------------------------------
// Codex file → events
// ---------------------------------------------------------------------------
// Codex JSONL structure (verified against ~/.codex/sessions/*.jsonl):
//   - First line:  type:"session_meta", payload.{ id, cwd, originator }
//   - Per turn:    type:"turn_context", payload.model
//   - Prompt:      type:"event_msg",    payload.type:"user_message"
//   - Token use:   type:"event_msg",    payload.type:"token_count"
//                  payload.info.{ total_token_usage, last_token_usage }
//
// Token-count events re-emit with no real change between turns. To avoid
// double-counting, deltas are derived from the monotonic increase in the
// cumulative `total_token_usage` per session — NOT from `last_token_usage`.
async function* readCodexFile(path: string): AsyncGenerator<ParseEvent> {
  const rl = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity
  })

  let sessionId: string | null = null
  let project: string | null = null
  let currentModel = 'unknown'

  // Cumulative token totals at the last sample we emitted, per token class.
  let prevInput = 0
  let prevOutput = 0
  let prevCachedInput = 0
  let prevReasoning = 0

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

    if (rtype === 'session_meta') {
      const payload = (rec['payload'] ?? {}) as Record<string, unknown>
      sessionId = (payload['id'] as string | undefined) ?? null
      const cwd = payload['cwd'] as string | undefined
      project = cwd ? normalizePath(cwd) : null
      continue
    }

    if (rtype === 'turn_context') {
      const payload = (rec['payload'] ?? {}) as Record<string, unknown>
      const m = payload['model'] as string | undefined
      if (m) currentModel = m
      continue
    }

    if (rtype === 'response_item') {
      const payload = (rec['payload'] ?? {}) as Record<string, unknown>
      const ptype = payload['type']
      // apply_patch is a custom_tool_call carrying a `*** Begin Patch` blob
      // in payload.input. Only count completed calls; in-flight or failed
      // patches don't represent code that landed.
      if (
        ptype === 'custom_tool_call' &&
        payload['name'] === 'apply_patch' &&
        payload['status'] === 'completed'
      ) {
        const input = payload['input']
        if (typeof input === 'string') {
          const { added, removed } = countCodexPatch(input)
          if (added > 0 || removed > 0) {
            const ts = (rec['timestamp'] as string | undefined) ?? ''
            yield {
              kind: 'edit',
              ts,
              sid: sessionId,
              model: currentModel,
              project: project ?? 'unknown',
              source: 'codex',
              linesAdded: added,
              linesRemoved: removed
            }
          }
        }
      }
      continue
    }

    if (rtype !== 'event_msg') continue

    const payload = (rec['payload'] ?? {}) as Record<string, unknown>
    const ptype = payload['type']

    if (ptype === 'user_message') {
      const ts = (rec['timestamp'] as string | undefined) ?? ''
      // Codex `user_message` is already a clean user turn — no filter
      // needed. Emit raw_user for parity so totals.raw_user_records is
      // populated for both sources.
      yield { kind: 'raw_user', source: 'codex' }
      yield {
        kind: 'prompt',
        ts,
        sid: sessionId,
        project: project ?? 'unknown',
        source: 'codex'
      }
      continue
    }

    if (ptype !== 'token_count') continue
    if (!sessionId) continue

    const info = (payload['info'] ?? {}) as Record<string, unknown>
    const total = (info['total_token_usage'] ?? {}) as Record<string, number | null | undefined>
    const totInput = (total['input_tokens'] ?? 0) as number
    const totOutput = (total['output_tokens'] ?? 0) as number
    const totCached = (total['cached_input_tokens'] ?? 0) as number
    const totReasoning = (total['reasoning_output_tokens'] ?? 0) as number

    // Skip if the cumulative totals haven't advanced (re-emit of the same
    // turn, which happens frequently in Codex rollouts).
    const sumNow = totInput + totOutput + totCached + totReasoning
    const sumPrev = prevInput + prevOutput + prevCachedInput + prevReasoning
    if (sumNow <= sumPrev) continue

    const dInput = Math.max(0, totInput - prevInput)
    const dOutput = Math.max(0, totOutput - prevOutput)
    const dCached = Math.max(0, totCached - prevCachedInput)
    const dReasoning = Math.max(0, totReasoning - prevReasoning)

    prevInput = totInput
    prevOutput = totOutput
    prevCachedInput = totCached
    prevReasoning = totReasoning

    // Map Codex token classes onto the existing TokenBucket schema:
    //   - fresh input  = total input − cached_input   (Codex includes
    //                    cached tokens in its `input_tokens` total)
    //   - output       = output + reasoning           (OpenAI bills both
    //                    at the output rate)
    //   - cache_read   = cached_input
    //   - cache_write  = 0                            (not separately metered)
    const freshInput = Math.max(0, dInput - dCached)
    const outAll = dOutput + dReasoning

    const split = costSplit(currentModel, {
      input_tokens: freshInput,
      output_tokens: outAll,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: dCached
    })

    const sample: MsgSample = {
      inp: freshInput,
      out: outAll,
      cw: 0,
      cr: dCached,
      costInput: split.input,
      costOutput: split.output,
      costCacheWrite: split.cacheWrite,
      costCacheRead: split.cacheRead,
      cost: split.total
    }

    const ts = (rec['timestamp'] as string | undefined) ?? ''
    yield {
      kind: 'sample',
      ts,
      sid: sessionId,
      model: currentModel,
      project: project ?? 'unknown',
      source: 'codex',
      sample
    }
  }
}

// ---------------------------------------------------------------------------
// Directory walk
// ---------------------------------------------------------------------------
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
// Build report from walk state
// ---------------------------------------------------------------------------
function buildReport(
  state: WalkState,
  fileCount: number,
  startedAt: number
): UsageReport {
  state.totals.sessions = state.perSession.size
  state.totals.days_active = state.perDay.size
  state.totals.raw_user_records = state.rawUserRecords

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
        total_duration_sec: 0,
        active_duration_sec: 0
      }
    })
    .sort((a, b) => b.cost_usd - a.cost_usd)

  const models: NamedBucket[] = [...state.perModel.entries()]
    .map(([name, b]) => ({
      name,
      ...b,
      user_prompts: 0,
      sessions: state.sessionsByModel.get(name)?.size ?? 0,
      first_seen: state.modelFirstSeen.get(name) ?? null,
      last_seen: state.modelLastSeen.get(name) ?? null,
      top_model: null,
      top_model_share: 0,
      total_duration_sec: 0,
      active_duration_sec: 0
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
        lines_added: b.lines_added,
        lines_removed: b.lines_removed,
        first_seen: first,
        last_seen: last,
        duration_sec: duration,
        active_duration_sec: Math.floor(b.active_seconds),
        user_prompts: b.user_prompts,
        top_model: top?.name ?? null,
        source: b.source
      }
    })
    .sort((a, b) => b.cost_usd - a.cost_usd)

  // Aggregate session durations up to totals, projects, and models. Each
  // session is counted once and attributed to its project and to its
  // top-model-by-cost.
  //   wall-clock = last_seen − first_seen per session; includes idle gaps
  //   active    = sum of inter-event gaps <= 5 min; excludes idle stretches
  // Both rollups are populated so the UI and insights can pick the right
  // basis ("how long has this been open" vs. "hands-on effort").
  const projectByName = new Map<string, NamedBucket>(projects.map((p) => [p.name, p]))
  const modelByName = new Map<string, NamedBucket>(models.map((m) => [m.name, m]))
  for (const s of sessions) {
    state.totals.active_duration_sec += s.active_duration_sec
    const p = projectByName.get(s.project)
    if (p) p.active_duration_sec += s.active_duration_sec
    if (s.top_model) {
      const m = modelByName.get(s.top_model)
      if (m) m.active_duration_sec += s.active_duration_sec
    }
    if (s.duration_sec <= 0) continue
    state.totals.total_duration_sec += s.duration_sec
    state.totals.active_session_count += 1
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

  return {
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
    file_count: fileCount,
    parse_ms: Date.now() - startedAt
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
export async function parseAllSessions(): Promise<SourcedReport> {
  const log = getLogger()
  const started = Date.now()

  const all = newWalkState()
  const claude = newWalkState()
  const codex = newWalkState()

  // ---- Claude --------------------------------------------------------
  let claudeFiles: string[] = []
  try {
    await fs.access(CLAUDE_PROJECTS_DIR)
    claudeFiles = await listJsonl(CLAUDE_PROJECTS_DIR)
  } catch {
    log.warn({ dir: CLAUDE_PROJECTS_DIR }, 'claude projects dir missing')
  }
  log.info({ count: claudeFiles.length }, 'parsing claude session files')

  for (const path of claudeFiles) {
    const parent = path.split(/[\\/]/).slice(-2, -1)[0] ?? ''
    const projectLabel = (await sniffCwd(path)) ?? decodeProjectFolder(parent)
    try {
      for await (const ev of readClaudeFile(path, projectLabel)) {
        applyEvent(all, ev)
        applyEvent(claude, ev)
      }
    } catch (err) {
      logError('failed to parse claude session file', err, { path })
    }
  }

  // ---- Codex ---------------------------------------------------------
  let codexFiles: string[] = []
  try {
    await fs.access(CODEX_SESSIONS_DIR)
    codexFiles = await listJsonl(CODEX_SESSIONS_DIR)
  } catch {
    log.warn({ dir: CODEX_SESSIONS_DIR }, 'codex sessions dir missing')
  }
  log.info({ count: codexFiles.length }, 'parsing codex session files')

  for (const path of codexFiles) {
    try {
      for await (const ev of readCodexFile(path)) {
        applyEvent(all, ev)
        applyEvent(codex, ev)
      }
    } catch (err) {
      logError('failed to parse codex session file', err, { path })
    }
  }

  const totalFiles = claudeFiles.length + codexFiles.length

  const report: SourcedReport = {
    all: buildReport(all, totalFiles, started),
    claude: buildReport(claude, claudeFiles.length, started),
    codex: buildReport(codex, codexFiles.length, started)
  }

  log.info(
    {
      claude_files: claudeFiles.length,
      codex_files: codexFiles.length,
      cost_all: report.all.totals.cost_usd,
      cost_claude: report.claude.totals.cost_usd,
      cost_codex: report.codex.totals.cost_usd,
      sessions_all: report.all.totals.sessions
    },
    'parse complete'
  )
  return report
}
