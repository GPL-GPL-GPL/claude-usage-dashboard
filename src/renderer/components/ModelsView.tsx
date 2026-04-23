import type { UsageReport, NamedBucket } from '@shared/types'
import { deriveBucket } from '@shared/derive'
import Card from './Card'
import SortableTable, { type Column } from './SortableTable'
import {
  formatUSD,
  formatTokens,
  formatFraction,
  formatInt,
  formatRatio,
  formatDuration,
  shortModelName
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import tableStyles from './DataTable.module.css'

interface Props {
  report: UsageReport
}

function totalTokens(b: NamedBucket): number {
  return b.input_tokens + b.output_tokens + b.cache_write_tokens + b.cache_read_tokens
}

// Mirrors the pricing table in src/main/pricing.ts so we can display the
// effective rate per model without another IPC round-trip.
const LIST_PRICES: Array<[string, { input: number; output: number; cacheRead: number }]> = [
  ['opus-4', { input: 15, output: 75, cacheRead: 1.5 }],
  ['sonnet-4', { input: 3, output: 15, cacheRead: 0.3 }],
  ['haiku-4', { input: 1, output: 5, cacheRead: 0.1 }]
]

function priceLabel(model: string): string {
  const m = model.toLowerCase()
  for (const [key, p] of LIST_PRICES) {
    if (m.includes(key)) return `$${p.input} in · $${p.output} out · $${p.cacheRead} cache`
  }
  return '—'
}

export default function ModelsView({ report }: Props): JSX.Element {
  const rows = report.models

  const columns: Column<NamedBucket>[] = [
    {
      key: 'name',
      label: 'Model',
      tip: TIPS.col_model.short,
      render: (r) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className={tableStyles.mono}>{shortModelName(r.name)}</span>
          <span className={tableStyles.projectPath} title={r.name}>
            {r.name}
          </span>
        </div>
      ),
      sort: (a, b) => a.name.localeCompare(b.name)
    },
    {
      key: 'pricing',
      label: 'Rate / M tokens',
      tip: TIPS.col_rate.short,
      tipBody: TIPS.col_rate.body,
      width: 220,
      render: (r) => <span className={tableStyles.muted}>{priceLabel(r.name)}</span>
    },
    {
      key: 'sessions',
      label: 'Sessions',
      tip: TIPS.col_sessions.short,
      align: 'right',
      width: 84,
      render: (r) => formatInt(r.sessions),
      sort: (a, b) => a.sessions - b.sessions
    },
    {
      key: 'time',
      label: 'Time',
      tip: TIPS.col_time_model.short,
      tipBody: TIPS.col_time_model.body,
      align: 'right',
      width: 84,
      render: (r) => formatDuration(r.total_duration_sec),
      sort: (a, b) => a.total_duration_sec - b.total_duration_sec
    },
    {
      key: 'messages',
      label: 'Msgs',
      tip: TIPS.col_messages.short,
      align: 'right',
      width: 84,
      render: (r) => r.messages.toLocaleString(),
      sort: (a, b) => a.messages - b.messages
    },
    {
      key: 'tokens',
      label: 'Tokens',
      tip: TIPS.col_tokens.short,
      align: 'right',
      width: 96,
      render: (r) => formatTokens(totalTokens(r)),
      sort: (a, b) => totalTokens(a) - totalTokens(b)
    },
    {
      key: 'density',
      label: '$/1K out',
      tip: TIPS.col_cost_per_1k_out.short,
      tipBody: TIPS.col_cost_per_1k_out.body,
      align: 'right',
      width: 92,
      render: (r) => formatUSD(deriveBucket(r).cost_per_output_ktoken, 2),
      sort: (a, b) =>
        deriveBucket(a).cost_per_output_ktoken - deriveBucket(b).cost_per_output_ktoken
    },
    {
      key: 'cacheHit',
      label: 'Cache hit',
      tip: TIPS.cache_hit_rate.short,
      tipBody: TIPS.cache_hit_rate.body,
      align: 'right',
      width: 84,
      render: (r) => formatFraction(deriveBucket(r).cache_hit_rate, 0),
      sort: (a, b) => deriveBucket(a).cache_hit_rate - deriveBucket(b).cache_hit_rate
    },
    {
      key: 'roi',
      label: 'Cache ROI',
      tip: TIPS.cache_roi.short,
      tipBody: TIPS.cache_roi.body,
      align: 'right',
      width: 88,
      render: (r) => formatRatio(deriveBucket(r).cache_roi, 1),
      sort: (a, b) => deriveBucket(a).cache_roi - deriveBucket(b).cache_roi
    },
    {
      key: 'cost',
      label: 'Cost',
      tip: TIPS.col_cost.short,
      align: 'right',
      width: 104,
      render: (r) => formatUSD(r.cost_usd),
      sort: (a, b) => a.cost_usd - b.cost_usd
    }
  ]

  return (
    <Card
      title="Models"
      subtitle="estimates use published Anthropic API list prices"
    >
      <SortableTable
        rows={rows}
        columns={columns}
        defaultSortKey="cost"
        rowKey={(r) => r.name}
        emptyText="No models yet."
      />
    </Card>
  )
}
