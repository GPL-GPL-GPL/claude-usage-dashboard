// Estimated API list prices in USD per million tokens. If Anthropic
// updates pricing, edit this file. Keys are substrings matched against
// the `model` field in session files; the first match wins so keep more
// specific entries above less specific ones.

export interface ModelPricing {
  input: number
  output: number
  cacheWrite: number
  cacheRead: number
}

const TABLE: Array<[string, ModelPricing]> = [
  ['opus-4', { input: 15.0, output: 75.0, cacheWrite: 18.75, cacheRead: 1.5 }],
  ['sonnet-4', { input: 3.0, output: 15.0, cacheWrite: 3.75, cacheRead: 0.3 }],
  ['haiku-4', { input: 1.0, output: 5.0, cacheWrite: 1.25, cacheRead: 0.1 }]
]

const DEFAULT: ModelPricing = {
  input: 3.0,
  output: 15.0,
  cacheWrite: 3.75,
  cacheRead: 0.3
}

export function priceFor(model: string | null | undefined): ModelPricing {
  if (!model) return DEFAULT
  const m = model.toLowerCase()
  for (const [key, prices] of TABLE) {
    if (m.includes(key)) return prices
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
