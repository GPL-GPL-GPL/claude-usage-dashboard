// Renderer-facing list-price reference. Mirrors the authoritative
// pricing table in src/main/pricing.ts but is expressed in $ per million
// tokens (the unit the rate display + reference lines use), and only
// carries the three rates the UI actually needs (input / output /
// cacheRead). The main-process pricing.ts is the single source of
// truth for cost computation; this file is purely for UI labels and
// trend-chart reference lines.
//
// Match order is first-hit-wins; keep more-specific keys above less-
// specific ones (Opus 4.5+ is half the legacy Opus 4 rate).

export interface ListPrice {
  input: number
  output: number
  cacheRead: number
}

export const LIST_PRICES: ReadonlyArray<readonly [string, ListPrice]> = [
  ['opus-4-7', { input: 5, output: 25, cacheRead: 0.5 }],
  ['opus-4-6', { input: 5, output: 25, cacheRead: 0.5 }],
  ['opus-4-5', { input: 5, output: 25, cacheRead: 0.5 }],
  ['opus-4', { input: 15, output: 75, cacheRead: 1.5 }],
  ['sonnet-4', { input: 3, output: 15, cacheRead: 0.3 }],
  ['haiku-4', { input: 1, output: 5, cacheRead: 0.1 }]
]

export function priceForModel(model: string): ListPrice | null {
  const m = model.toLowerCase()
  for (const [key, p] of LIST_PRICES) {
    if (m.includes(key)) return p
  }
  return null
}

export function priceLabel(model: string): string {
  const p = priceForModel(model)
  if (!p) return '—'
  return `$${p.input} in · $${p.output} out · $${p.cacheRead} cache`
}
