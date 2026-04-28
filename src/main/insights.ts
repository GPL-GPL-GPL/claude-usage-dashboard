// Habit assessment: ships derived usage metrics to a local CLI and asks
// it to read them like an analyst. No API key required — each CLI uses
// whatever subscription it's logged in with.
//
// Both providers run via subprocess shell-out. We had a brief detour
// through @anthropic-ai/claude-agent-sdk for Claude, but that SDK is just
// a wrapper that bundles its own claude.exe and shells out anyway —
// the user already has `claude` on PATH, and the SDK's bundled-binary
// path resolution fights electron-builder's asar packing. Symmetric
// shell-out is simpler and avoids the ESM/CJS, asar, and missing-binary
// issues entirely.
//
// JSON-shape guarantee:
//   - Claude: --json-schema enforces the response shape directly.
//   - Codex: --output-schema enforces the shape on disk before we read it.
//
// Boundary: this file lives ONLY in main. The renderer never sees the
// schema, the prompt, or the CLI output — just the parsed InsightsReport.

import {
  spawn,
  type ChildProcessWithoutNullStreams
} from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AssessmentProvider,
  Insight,
  InsightsReport,
  ProviderAvailability,
  SourceFilter,
  UsageReport
} from '@shared/types'
import { deriveBucket, deriveReport, costPerPrompt } from '@shared/derive'
import { getLogger, logError } from './logger'

const CLAUDE_MODEL = 'claude-opus-4-7'

// Stable analyst rubric. Used verbatim for both providers; differences in
// each CLI's default system prompt don't matter because we override.
const SYSTEM_PROMPT = `You are an analyst reading a developer's Claude Code and Codex CLI usage telemetry. Your job is to educate them about their habits — what's healthy, what's worrying, what's surprising. Be direct. Do not be sycophantic. Make calibrated claims grounded in the metrics provided; do not invent numbers or extrapolate beyond the data.

DATA CAVEATS (the payload's \`meta\` block has the canonical wording — internalize these before reasoning):
- cost_usd is API list-price equivalent, NOT actual money paid. The user is on a flat subscription. Treat dollar figures as relative weights and intensity signals across projects/days/models — never as "you spent $X." Phrase findings in terms of "API-equivalent spend" or "relative cost weight."
- Two duration fields per session/totals: active_duration_sec (sum of inter-event gaps <= 5 min — true hands-on time) and total_duration_sec / wall_duration_sec (last_seen - first_seen — includes idle). When asked "how long did they work," cite active. The wall figure is mostly useful as a calendar-span sanity check.
- cache_roi is null when the source has no metered cache writes (Codex / OpenAI doesn't separately bill cache writes). Do not apply Claude-style cache-ROI advice to a Codex-only view; for Codex use cache_hit_rate and cache_read_share_of_cost instead.
- raw_user_record_count is the unfiltered \`type:"user"\` count from Claude session files; user_prompts is the filtered subset (drops tool_results, sidechain, meta). Ratio raw / filtered ≈ 8–12× is normal. Much higher = heavy tool use per turn; much lower = filter may be over-aggressive.
- lines_added / lines_removed: for Claude these count the newline totals of Edit's old_string/new_string and Write's content (NOT a true diff — a 1-line tweak in a 50-line block reads as 50/50, and Write reports 0 removed). For Codex these come from real apply_patch +/- lines. Do not put Claude and Codex line counts on the same y-axis; Claude's are inflated several-fold relative to Codex's.

VOCABULARY (these terms appear in the payload):
- fresh tokens = input + output. New work the user typed plus what the model generated. The only tokens that aren't either cache bookkeeping or context rehydration.
- context tokens = cache_read. Tokens read out of the prompt cache each turn — usually the largest pile by volume because long sessions re-read ~100k of context per turn.
- investment tokens = cache_write (cache_creation_input_tokens). Paid up-front; subsequent reads are cheap.
- cache ROI = cache_read / cache_write. Dimensionless. >1 means every cache write was read at least once. (null on Codex — see caveats.)
- cost density = cost / output_tokens. The truest "API-equivalent $ per useful generated token" after amortizing all the input load.
- HHI concentration = sum of squared project shares (0 = even, 1 = single project).
- dollarGini = Gini coefficient over daily spend (0 = even, 1 = all on one day).

WHAT GOOD HABITS LOOK LIKE:
- Cache ROI above ~5x indicates effective amortization across long sessions.
- Cost per prompt declining while prompts hold steady = getting more efficient per turn.
- Project HHI between 0.2 and 0.6 = focused but not single-track.
- Output share of cost above ~25% means real generation work, not pure context shuttling.
- Stable or rising cache ROI week-over-week suggests improving session hygiene.

WHAT CONCERNING HABITS LOOK LIKE:
- Cache ROI below ~2x = sessions are too short to amortize cache writes; you're paying the write premium without earning it back.
- Cost per fresh-ktoken trending up while fresh share trends down = paying more per unit of actual new work; classic sign of bloated, recompact-heavy sessions where the chat has become load-bearing.
- Fresh share below ~5% = mostly context rehydration; the model is wading through cruft instead of doing new work.
- Top-model concentration above ~90% on Opus when prompt counts are high suggests no model tiering — Sonnet/Haiku could carry routine work cheaper.
- High dollarGini (>0.6) with few days_active = bursty, marathon-driven workflow; durable artifacts (commits, plan files, memory) probably aren't keeping up.

SEVERITY GUIDANCE:
- "good" — the pattern is healthy and worth reinforcing. Cite the metric.
- "watch" — neutral, ambiguous, or borderline. Surface so the user is aware.
- "concerning" — actionable problem. Name what to change and why.

OUTPUT REQUIREMENTS:
- Produce 5 to 8 insights. Each must cite at least one metric value in its evidence array.
- Cover at least three different categories. Don't return five insights all about cache.
- Lead with the most actionable insight (highest severity / highest leverage), not chronologically.
- Tone: senior engineer giving honest feedback to a peer. No preamble. No "Here's an analysis." No emojis. No exclamation marks.
- The summary is 2-3 sentences: the overall read. State what's working, what's the biggest gap, and one concrete next step.
- Output MUST be a single JSON object matching the provided schema. No prose, no markdown fences, no commentary outside the JSON.`

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    insights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          category: {
            type: 'string',
            enum: [
              'cache',
              'session',
              'model',
              'cost',
              'velocity',
              'concentration',
              'tooling'
            ]
          },
          severity: {
            type: 'string',
            enum: ['good', 'watch', 'concerning']
          },
          finding: { type: 'string' },
          explanation: { type: 'string' },
          evidence: {
            type: 'array',
            items: { type: 'string' }
          }
        },
        required: [
          'title',
          'category',
          'severity',
          'finding',
          'explanation',
          'evidence'
        ],
        additionalProperties: false
      }
    }
  },
  required: ['summary', 'insights'],
  additionalProperties: false
} as const

// ----- payload assembly ----------------------------------------------------

function round(n: number, decimals: number): number {
  if (!Number.isFinite(n)) return 0
  const f = 10 ** decimals
  return Math.round(n * f) / f
}

// Cache ROI is meaningful only when the source separately meters cache
// writes. Claude does; Codex does not (cache_write_tokens is always 0
// upstream). Returning a number when there's no denominator either gives
// the LLM a misleading "0" or a non-finite value that survives JSON only
// as `null` anyway — be explicit.
function cacheRoiOrNull(b: {
  cache_write_tokens: number
  cache_read_tokens: number
}): number | null {
  if (b.cache_write_tokens <= 0) return null
  return b.cache_read_tokens / b.cache_write_tokens
}

function summarizeForLLM(report: UsageReport): Record<string, unknown> {
  const derived = deriveReport(report)
  const totalsBucket = deriveBucket(report.totals)

  const topProjects = report.projects.slice(0, 8).map((p) => {
    const d = deriveBucket(p)
    const roi = cacheRoiOrNull(p)
    return {
      name: p.name,
      cost_usd: round(p.cost_usd, 2),
      share_of_total:
        report.totals.cost_usd > 0
          ? round(p.cost_usd / report.totals.cost_usd, 4)
          : 0,
      sessions: p.sessions,
      user_prompts: p.user_prompts,
      cost_per_prompt: round(costPerPrompt(p.cost_usd, p.user_prompts), 4),
      cache_roi: roi === null ? null : round(roi, 2),
      cache_hit_rate: round(d.cache_hit_rate, 4),
      fresh_share: round(d.fresh_share, 4),
      top_model: p.top_model,
      top_model_share: round(p.top_model_share, 3)
    }
  })

  const topSessions = [...report.sessions]
    .sort((a, b) => b.cost_usd - a.cost_usd)
    .slice(0, 8)
    .map((s) => {
      const d = deriveBucket(s)
      const roi = cacheRoiOrNull(s)
      return {
        project: s.project,
        cost_usd: round(s.cost_usd, 2),
        wall_duration_min: round(s.duration_sec / 60, 1),
        active_duration_min: round(s.active_duration_sec / 60, 1),
        user_prompts: s.user_prompts,
        cache_roi: roi === null ? null : round(roi, 2),
        fresh_share: round(d.fresh_share, 4),
        cost_per_prompt: round(costPerPrompt(s.cost_usd, s.user_prompts), 4),
        top_model: s.top_model,
        source: s.source ?? null
      }
    })

  const models = report.models.map((m) => {
    const d = deriveBucket(m)
    return {
      name: m.name,
      cost_usd: round(m.cost_usd, 2),
      share_of_total:
        report.totals.cost_usd > 0
          ? round(m.cost_usd / report.totals.cost_usd, 4)
          : 0,
      cost_per_output_ktoken: round(d.cost_per_output_ktoken, 3),
      messages: m.messages
    }
  })

  const dailyTail = report.days.slice(-30).map((d) => ({
    day: d.day,
    cost: round(d.cost_usd, 2),
    prompts: d.user_prompts,
    sessions: d.sessions,
    fresh_tokens: d.input_tokens + d.output_tokens,
    cache_read: d.cache_read_tokens,
    cache_write: d.cache_write_tokens
  }))

  const rolling = report.rolling.slice(-30).map((r) => ({
    day: r.day,
    cost_ma7: round(r.cost_ma7, 2),
    cost_per_prompt_ma7: round(r.cost_per_prompt_ma7, 4),
    cache_roi_ma7: round(r.cache_roi_ma7, 2),
    fresh_share_ma7: round(r.fresh_share_ma7, 4),
    output_share_of_cost_ma7: round(r.output_share_of_cost_ma7, 3)
  }))

  const totalsRoi = cacheRoiOrNull(report.totals)
  const rawUserRecords = report.totals.raw_user_records
  const userPrompts = report.totals.user_prompts
  const filterRatio =
    userPrompts > 0 ? rawUserRecords / userPrompts : 0

  return {
    meta: {
      cost_basis: 'api_list_price_equivalent',
      cost_basis_note:
        'cost_usd values are estimated API list prices for the tokens billed. The user is on a flat subscription, so these are NOT actual dollars paid. Use them as relative weights / intensity signals across projects, days, and models — never as absolute spend.',
      duration_methodology:
        'active_duration_sec sums inter-event gaps <= 5 min per session (true hands-on time). wall_duration_sec / total_duration_sec is last_seen - first_seen (calendar span, includes idle). Prefer active when reasoning about effort.',
      cache_roi_note:
        'cache_roi is null when the source has no metered cache writes. OpenAI/Codex does not separately bill cache writes, so cache_roi is always null on Codex-only views. Use cache_hit_rate and cache_read_share_of_cost for Codex cache analysis.',
      user_prompts_methodology:
        'user_prompts (Claude) is filtered: drops tool_results, sidechain/subagent, and isMeta records. raw_user_record_count is the unfiltered count of type:user records. Ratio raw / filtered ≈ 8–12x is normal. Codex user_message records are clean — no filter applied there.',
      line_count_methodology:
        'lines_added / lines_removed for Claude count the newline totals of Edit old_string/new_string and Write content (NOT a true diff; a 1-line change in a 50-line block reads as 50/50, and Write reports 0 removed). For Codex these are real apply_patch +/- lines. Claude vs Codex line counts are NOT directly comparable.'
    },
    totals: {
      cost_usd: round(report.totals.cost_usd, 2),
      messages: report.totals.messages,
      sessions: report.totals.sessions,
      user_prompts: userPrompts,
      raw_user_record_count: rawUserRecords,
      user_prompt_filter_ratio: round(filterRatio, 2),
      days_active: report.totals.days_active,
      first_activity: report.totals.first_activity,
      last_activity: report.totals.last_activity,
      wall_duration_hours: round(
        report.totals.total_duration_sec / 3600,
        1
      ),
      active_duration_hours: round(
        report.totals.active_duration_sec / 3600,
        1
      ),
      input_tokens: report.totals.input_tokens,
      output_tokens: report.totals.output_tokens,
      cache_write_tokens: report.totals.cache_write_tokens,
      cache_read_tokens: report.totals.cache_read_tokens
    },
    derived: {
      cache_hit_rate: round(totalsBucket.cache_hit_rate, 4),
      cache_roi: totalsRoi === null ? null : round(totalsRoi, 2),
      fresh_share: round(totalsBucket.fresh_share, 4),
      cost_per_message: round(totalsBucket.cost_per_message, 4),
      cost_per_fresh_ktoken: round(totalsBucket.cost_per_fresh_ktoken, 3),
      cost_per_output_ktoken: round(totalsBucket.cost_per_output_ktoken, 3),
      output_share_of_cost: round(totalsBucket.output_share_of_cost, 3),
      cache_read_share_of_cost: round(totalsBucket.cache_read_share_of_cost, 3),
      cost_per_prompt: round(derived.costPerPrompt, 4),
      cost_per_session: round(derived.costPerSession, 2),
      cost_per_day: round(derived.costPerDay, 2),
      prompts_per_session: round(derived.promptsPerSession, 1),
      messages_per_prompt: round(derived.messagesPerPrompt, 2),
      wall_duration_avg_min: round(derived.durationAvgSec / 60, 1),
      project_concentration_hhi: round(derived.concentration, 3),
      dollar_gini_daily: round(derived.dollarGini, 3),
      peak_hour: derived.peakHour,
      peak_weekday: derived.peakWeekday,
      top_model_share: round(derived.topModelShare, 3)
    },
    week_over_week: {
      last_window_days: derived.wow.lastDays,
      prior_window_days: derived.wow.priorDays,
      cost_delta_pct: round(derived.wow.costDelta, 3),
      prompt_delta_pct: round(derived.wow.promptDelta, 3),
      cost_per_prompt_delta_pct: round(derived.wow.costPerPromptDelta, 3),
      cache_roi_delta_pct: round(derived.wow.cacheRoiDelta, 3)
    },
    top_projects: topProjects,
    top_sessions_by_cost: topSessions,
    models,
    daily_tail: dailyTail,
    rolling7_tail: rolling
  }
}

// ----- subprocess plumbing -------------------------------------------------

interface SpawnResult {
  stdout: string
  stderr: string
  code: number | null
}

// Run a CLI to completion, piping the prompt to stdin. Spawns through the
// shell PATH so we get whichever `claude` / `codex` resolves first.
function runCli(
  command: string,
  args: string[],
  stdinData: string,
  cwd: string
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams
    try {
      // shell:true so npm-shim wrappers (.cmd / .ps1) on Windows work
      // without us having to resolve the actual executable.
      child = spawn(command, args, {
        cwd,
        shell: true,
        windowsHide: true,
        env: process.env
      })
    } catch (err) {
      reject(err)
      return
    }

    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code: number | null) => {
      resolve({ stdout, stderr, code })
    })

    child.stdin.write(stdinData)
    child.stdin.end()
  })
}

// Lightweight probe: spawn `<cli> --version` and call it available on
// exit code 0. The actual generate call will surface auth failures itself
// — we don't try to verify login status here because each CLI handles it
// differently and a quota / auth check round-trip would be wasteful.
function probeCli(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      resolve(ok)
    }
    try {
      const child = spawn(command, ['--version'], {
        shell: true,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore']
      })
      child.on('error', () => finish(false))
      child.on('close', (code) => finish(code === 0))
      // Hard 5s ceiling — a hung shim shouldn't pin the renderer.
      setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        finish(false)
      }, 5000)
    } catch {
      finish(false)
    }
  })
}

export async function checkAvailability(): Promise<ProviderAvailability> {
  const [claude, codex] = await Promise.all([
    probeCli('claude'),
    probeCli('codex')
  ])
  return { claude, codex }
}

// ----- per-provider runners ------------------------------------------------

// Robustness against trailing whitespace / accidental log lines.
function extractJson(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('{')) return trimmed
  // Last-resort: find the first '{' and the last matching '}'.
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first >= 0 && last > first) return trimmed.slice(first, last + 1)
  return trimmed
}

interface RunOutcome {
  raw: string
  model: string | null
  elapsed_ms: number
}

async function runClaude(userPrompt: string, cwd: string): Promise<RunOutcome> {
  // --print: non-interactive, single response.
  // --system-prompt replaces Claude Code's default so no tool descriptions
  //   leak into the analyst persona.
  // --json-schema enforces the response shape; with text output mode the
  //   schema-validated JSON object lands on stdout directly.
  // --disable-slash-commands: skip skill resolution (small startup win,
  //   keeps the rubric the only "system context" in play).
  // --model: pin to Opus 4.7 so a Sonnet default doesn't silently degrade.
  // Auth: subscription via ~/.claude/.credentials.json (`claude login`).
  const args = [
    '--print',
    '--system-prompt',
    SYSTEM_PROMPT,
    '--json-schema',
    JSON.stringify(RESPONSE_SCHEMA),
    '--disable-slash-commands',
    '--model',
    CLAUDE_MODEL,
    '--effort',
    'high'
  ]

  const t0 = Date.now()
  const { stdout, stderr, code } = await runCli('claude', args, userPrompt, cwd)
  const elapsed_ms = Date.now() - t0

  if (code !== 0) {
    throw new Error(
      `claude CLI exited ${code}: ${stderr.trim() || stdout.trim() || 'no output'}`
    )
  }
  return { raw: stdout, model: CLAUDE_MODEL, elapsed_ms }
}

async function runCodex(userPrompt: string, cwd: string): Promise<RunOutcome> {
  // Codex has no system-prompt flag, so we fold the rubric into the
  // prompt with explicit role markers. Output is written to a file via
  // --output-last-message so we don't have to disambiguate it from
  // codex's own status chatter on stdout.
  const sessionDir = mkdtempSync(join(tmpdir(), 'ai-coding-usage-codex-'))
  const schemaPath = join(sessionDir, `${randomUUID()}.schema.json`)
  const outPath = join(sessionDir, `${randomUUID()}.out.txt`)
  writeFileSync(schemaPath, JSON.stringify(RESPONSE_SCHEMA), 'utf8')

  const composed = `<system-instructions>\n${SYSTEM_PROMPT}\n</system-instructions>\n\n${userPrompt}`

  // --skip-git-repo-check: app is launched outside a repo.
  // --sandbox read-only: no shell exec needed for pure analysis.
  // --output-schema / --output-last-message: structured result on disk.
  const args = [
    'exec',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '--output-schema',
    schemaPath,
    '--output-last-message',
    outPath
  ]

  const t0 = Date.now()
  const { stdout, stderr, code } = await runCli('codex', args, composed, cwd)
  const elapsed_ms = Date.now() - t0

  if (code !== 0) {
    throw new Error(
      `codex CLI exited ${code}: ${stderr.trim() || stdout.trim() || 'no output'}`
    )
  }

  if (!existsSync(outPath)) {
    throw new Error(
      'codex did not produce an output file. stdout: ' +
        stdout.slice(0, 500)
    )
  }

  const raw = readFileSync(outPath, 'utf8')
  return { raw, model: null, elapsed_ms }
}

// ----- public entry --------------------------------------------------------

export async function generateInsights(
  report: UsageReport,
  source: SourceFilter,
  provider: AssessmentProvider
): Promise<InsightsReport> {
  if (report.totals.messages === 0) {
    throw new Error(
      'No usage data to assess for the selected source. Switch the source filter or wait until sessions exist.'
    )
  }

  const log = getLogger()
  const payload = summarizeForLLM(report)
  const userPrompt = `<usage_data source="${source}">\n${JSON.stringify(payload, null, 2)}\n</usage_data>\n\nProduce the insight report. Output only the JSON object.`

  // Run from a clean temp cwd so the CLI doesn't pick up CLAUDE.md /
  // AGENTS.md from whatever directory the app was launched from.
  const cwd = mkdtempSync(join(tmpdir(), 'ai-coding-usage-cli-'))

  log.info(
    { source, provider, payload_chars: userPrompt.length, cwd },
    'insights: requesting assessment'
  )

  const outcome =
    provider === 'claude'
      ? await runClaude(userPrompt, cwd)
      : await runCodex(userPrompt, cwd)

  log.info(
    {
      source,
      provider,
      elapsed_ms: outcome.elapsed_ms,
      raw_chars: outcome.raw.length
    },
    'insights: response received'
  )

  // Always log the raw response — invaluable when the model emits an
  // unexpected shape. Truncated so a runaway response doesn't bloat logs.
  log.info(
    { provider, raw_head: outcome.raw.slice(0, 2000) },
    'insights: raw response'
  )

  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(extractJson(outcome.raw)) as Record<string, unknown>
  } catch (err) {
    logError('insights: parse failed', {
      provider,
      raw_head: outcome.raw.slice(0, 500)
    })
    // Surface the raw text instead of throwing — the user can read what
    // the model actually returned and decide whether to regenerate.
    return {
      summary: `${provider} returned non-JSON output. Raw response below.\n\n${outcome.raw.trim().slice(0, 1500)}`,
      insights: [],
      generated_at: new Date().toISOString(),
      provider,
      model: outcome.model,
      source,
      elapsed_ms: outcome.elapsed_ms
    }
  }

  // Lenient extraction. If the model emits a slightly different shape
  // (e.g. just a summary, or an insights-only array, or wraps under a
  // different key), pull out what we can rather than blowing the whole
  // assessment away.
  const summary =
    typeof parsed.summary === 'string'
      ? parsed.summary
      : typeof parsed.overview === 'string'
        ? parsed.overview as string
        : ''

  const rawInsights = Array.isArray(parsed.insights)
    ? parsed.insights
    : Array.isArray(parsed.findings)
      ? parsed.findings
      : []

  // Filter to insights that have at least the fields the renderer needs
  // to draw a card. Anything missing title or finding/severity is silently
  // dropped — better than a malformed render.
  const insights: Insight[] = (rawInsights as unknown[])
    .filter((it): it is Record<string, unknown> => typeof it === 'object' && it !== null)
    .map((it) => ({
      title: typeof it.title === 'string' ? it.title : '',
      category: (typeof it.category === 'string' ? it.category : 'cost') as Insight['category'],
      severity: (typeof it.severity === 'string' ? it.severity : 'watch') as Insight['severity'],
      finding: typeof it.finding === 'string' ? it.finding : '',
      explanation: typeof it.explanation === 'string' ? it.explanation : '',
      evidence: Array.isArray(it.evidence)
        ? (it.evidence as unknown[]).filter((e): e is string => typeof e === 'string')
        : []
    }))
    .filter((i) => i.title && i.finding)

  // If neither field came back usefully, fall back to surfacing the raw
  // JSON in the summary so the user can see what the model said.
  const finalSummary =
    summary || insights.length > 0
      ? summary
      : `${provider} returned a response in an unexpected shape. Raw JSON below.\n\n${JSON.stringify(parsed, null, 2).slice(0, 1500)}`

  return {
    summary: finalSummary,
    insights,
    generated_at: new Date().toISOString(),
    provider,
    model: outcome.model,
    source,
    elapsed_ms: outcome.elapsed_ms
  }
}
