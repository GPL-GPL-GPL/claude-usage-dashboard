// Estimated API list prices in USD per million tokens. Keys are substrings
// matched against the `model` field in session files; the first match wins
// so keep more specific entries above less specific ones. Edit this file
// whenever Anthropic or OpenAI updates published pricing.
//
// Codex sessions are typically billed via subscription. The numbers below
// are API-equivalent reference prices so total spend is comparable across
// Claude and Codex; they are NOT what the user actually paid.

import { getLogger } from './logger'

export interface ModelPricing {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

const TABLE: Array<[string, ModelPricing]> = [
  // OpenAI / Codex (cacheWrite is 0 — OpenAI doesn't separately meter it).
  // Sources verified 2026-04-28:
  //   GPT-5 family (gpt-5 / mini / nano): platform.openai.com/docs/models
  //     and artificialanalysis.ai/models/gpt-5 — gpt-5 base is $1.25/$10
  //     not $2.50/$15 (corrected from prior fabricated value).
  //   GPT-5.4 / 5.5 family: apidog.com/blog/gpt-5-5-pricing
  //     (5.5 = $5/$30, 5.5-pro = $30/$180, 5.4 = $2.5/$15, 5.4-mini = $0.25/$2)
  // Cached-input multiplier varies by model:
  //   GPT-5 base: 0.1× input (90% off, OpenAI's standard cached discount)
  //   GPT-5.4 / 5.5 family: 0.25× input (75% off, per apidog)
  // openai.com/api/pricing is bot-blocked; cross-checked against helicone.ai
  // and artificialanalysis.ai instead.
  ['gpt-5.5-pro', { input: 30.0, output: 180.0, cacheWrite: 0, cacheRead: 7.5 }],
  ['gpt-5.5-codex', { input: 5.0, output: 30.0, cacheWrite: 0, cacheRead: 1.25 }],
  ['gpt-5.5', { input: 5.0, output: 30.0, cacheWrite: 0, cacheRead: 1.25 }],
  ['gpt-5.4-mini', { input: 0.25, output: 2.0, cacheWrite: 0, cacheRead: 0.0625 }],
  ['gpt-5.4', { input: 2.5, output: 15.0, cacheWrite: 0, cacheRead: 0.625 }],
  ['gpt-5-codex', { input: 1.25, output: 10.0, cacheWrite: 0, cacheRead: 0.125 }],
  ['gpt-5-mini', { input: 0.25, output: 2.0, cacheWrite: 0, cacheRead: 0.025 }],
  ['gpt-5-nano', { input: 0.05, output: 0.4, cacheWrite: 0, cacheRead: 0.005 }],
  ['gpt-5', { input: 1.25, output: 10.0, cacheWrite: 0, cacheRead: 0.125 }],
  ['gpt-4.1-mini', { input: 0.4, output: 1.6, cacheWrite: 0, cacheRead: 0.1 }],
  ['gpt-4.1', { input: 2.0, output: 8.0, cacheWrite: 0, cacheRead: 0.5 }],
  ['gpt-4o-mini', { input: 0.15, output: 0.6, cacheWrite: 0, cacheRead: 0.075 }],
  ['gpt-4o', { input: 2.5, output: 10.0, cacheWrite: 0, cacheRead: 1.25 }],
  // Legacy GPT-4 (real list price ~$30/$60) — kept distinct from gpt-4o.
  ['gpt-4-turbo', { input: 10.0, output: 30.0, cacheWrite: 0, cacheRead: 0 }],
  ['gpt-4', { input: 30.0, output: 60.0, cacheWrite: 0, cacheRead: 0 }],
  // Fallback for any other gpt-* — match a mid-tier flagship rate so we
  // don't silently underprice unknown OpenAI models. Logged on hit.
  ['gpt-', { input: 2.5, output: 10.0, cacheWrite: 0, cacheRead: 0.25 }],

  // Anthropic / Claude — list prices verified 2026-04-28 against
  // platform.claude.com/docs/en/about-claude/pricing.
  //   Opus 4.5+ is one-third the legacy Opus 4 / 4.1 rate.
  //   cacheWrite uses the 5-minute tier (1.25× input). 1-hour writes are
  //   2× input but Claude Code sessions cache at 5-min so this matches
  //   the JSONL.
  //   Cache read is 0.1× input across the family.
  // Substring match order: most specific first (opus-4-7 must precede
  // opus-4, haiku-3-5 must precede haiku-3, etc.).
  // Note: Opus 4.7 ships a new tokenizer that can produce up to ~35% more
  // tokens for the same source text. That inflation is already in the
  // input_tokens / output_tokens fields from the API, so it's reflected
  // in cost without any extra adjustment here.
  ['opus-4-7', { input: 5.0, output: 25.0, cacheWrite: 6.25, cacheRead: 0.5 }],
  ['opus-4-6', { input: 5.0, output: 25.0, cacheWrite: 6.25, cacheRead: 0.5 }],
  ['opus-4-5', { input: 5.0, output: 25.0, cacheWrite: 6.25, cacheRead: 0.5 }],
  ['opus-4-1', { input: 15.0, output: 75.0, cacheWrite: 18.75, cacheRead: 1.5 }],
  ['opus-4', { input: 15.0, output: 75.0, cacheWrite: 18.75, cacheRead: 1.5 }],
  ['opus-3', { input: 15.0, output: 75.0, cacheWrite: 18.75, cacheRead: 1.5 }],
  ['sonnet-4', { input: 3.0, output: 15.0, cacheWrite: 3.75, cacheRead: 0.3 }],
  ['sonnet-3-7', { input: 3.0, output: 15.0, cacheWrite: 3.75, cacheRead: 0.3 }],
  ['sonnet-3-5', { input: 3.0, output: 15.0, cacheWrite: 3.75, cacheRead: 0.3 }],
  ['haiku-4', { input: 1.0, output: 5.0, cacheWrite: 1.25, cacheRead: 0.1 }],
  ['haiku-3-5', { input: 0.8, output: 4.0, cacheWrite: 1.0, cacheRead: 0.08 }],
  ['haiku-3', { input: 0.25, output: 1.25, cacheWrite: 0.3, cacheRead: 0.03 }]
]

const DEFAULT: ModelPricing = {
  input: 3.0,
  output: 15.0,
  cacheWrite: 3.75,
  cacheRead: 0.3
}

// Track models that have already triggered a fallback warning so a single
// unrecognized model in a 50k-message corpus only logs once instead of
// flooding the log file. Reset only by process restart.
const warnedFallbacks = new Set<string>()

export function priceFor(model: string | null | undefined): ModelPricing {
  if (!model) return DEFAULT
  const m = model.toLowerCase()
  for (const [key, prices] of TABLE) {
    if (m.includes(key)) return prices
  }
  if (!warnedFallbacks.has(m)) {
    warnedFallbacks.add(m)
    getLogger().warn(
      { model: m, fallback_input: DEFAULT.input, fallback_output: DEFAULT.output },
      'pricing: unrecognized model, falling back to DEFAULT (Sonnet-tier) rates'
    )
  }
  return DEFAULT
}

export interface RawUsage {
  input_tokens?: number | null
  output_tokens?: number | null
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
}

export interface CostSplit {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
  total: number
}

// Per-message cost, split by token class so downstream aggregation can
// accurately attribute dollars to fresh input, generated output, cache
// writes, and cache reads — even when a bucket spans multiple models.
export function costSplit(model: string | null | undefined, usage: RawUsage): CostSplit {
  const p = priceFor(model)
  const inp = usage.input_tokens ?? 0
  const out = usage.output_tokens ?? 0
  const cw = usage.cache_creation_input_tokens ?? 0
  const cr = usage.cache_read_input_tokens ?? 0
  const input = (inp * p.input) / 1_000_000
  const output = (out * p.output) / 1_000_000
  const cacheWrite = (cw * p.cacheWrite) / 1_000_000
  const cacheRead = (cr * p.cacheRead) / 1_000_000
  return {
    input,
    output,
    cacheWrite,
    cacheRead,
    total: input + output + cacheWrite + cacheRead
  }
}

export function costFor(model: string | null | undefined, usage: RawUsage): number {
  return costSplit(model, usage).total
}
