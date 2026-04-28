import type { UsageReport, SessionBucket } from '@shared/types'
import { deriveBucket } from '@shared/derive'
import Card from './Card'
import SortableTable, { type Column } from './SortableTable'
import {
  formatUSD,
  formatTokens,
  formatInt,
  formatDuration,
  formatFraction,
  formatRatio,
  shortProjectName,
  shortModelName
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import { HoverCard } from './InfoTooltip'
import SessionBreakdown from './SessionBreakdown'
import { useAppStore } from '../state/store'
import tableStyles from './DataTable.module.css'

interface Props {
  report: UsageReport
}

function totalTokens(b: SessionBucket): number {
  return b.input_tokens + b.output_tokens + b.cache_write_tokens + b.cache_read_tokens
}

function costPerPrompt(s: SessionBucket): number {
  return s.user_prompts > 0 ? s.cost_usd / s.user_prompts : 0
}

function formatDate(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return (
    d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
    ' ' +
    d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  )
}

export default function SessionsView({ report }: Props): JSX.Element {
  const rows = report.sessions
  const sourceFilter = useAppStore((s) => s.source)
  const showSourceCol = sourceFilter === 'all'

  const sourceColumn: Column<SessionBucket> = {
    key: 'source',
    label: 'Source',
    tip: 'Which agent CLI wrote this session.',
    width: 76,
    render: (r) => {
      const cls =
        r.source === 'codex'
          ? `${tableStyles.sourceChip} ${tableStyles.sourceChipCodex}`
          : `${tableStyles.sourceChip} ${tableStyles.sourceChipClaude}`
      return <span className={cls}>{r.source ?? 'claude'}</span>
    },
    sort: (a, b) => (a.source ?? '').localeCompare(b.source ?? '')
  }

  const columns: Column<SessionBucket>[] = [
    ...(showSourceCol ? [sourceColumn] : []),
    {
      key: 'session',
      label: 'Session',
      tip: 'Truncated sessionId from the JSONL. Click-to-sort uses the full id.',
      width: 96,
      render: (r) => <span className={tableStyles.mono}>{r.session_id.slice(0, 8)}</span>,
      sort: (a, b) => a.session_id.localeCompare(b.session_id)
    },
    {
      key: 'project',
      label: 'Project',
      tip: TIPS.col_project.short,
      render: (r) => (
        <span className={tableStyles.muted} title={r.project}>
          {shortProjectName(r.project)}
        </span>
      ),
      sort: (a, b) => a.project.localeCompare(b.project)
    },
    {
      key: 'model',
      label: 'Model',
      tip: TIPS.col_top_model.short,
      tipBody: TIPS.col_top_model.body,
      width: 104,
      render: (r) => (
        <span className={tableStyles.mono} title={r.top_model ?? ''}>
          {r.top_model ? shortModelName(r.top_model) : '—'}
        </span>
      ),
      sort: (a, b) => (a.top_model ?? '').localeCompare(b.top_model ?? '')
    },
    {
      key: 'started',
      label: 'Started',
      tip: TIPS.col_started.short,
      width: 128,
      render: (r) => <span className={tableStyles.muted}>{formatDate(r.first_seen)}</span>,
      sort: (a, b) => (a.first_seen ?? '').localeCompare(b.first_seen ?? '')
    },
    {
      key: 'duration',
      label: 'Duration',
      tip: TIPS.col_duration.short,
      tipBody: TIPS.col_duration.body,
      align: 'right',
      width: 88,
      render: (r) => formatDuration(r.duration_sec),
      sort: (a, b) => a.duration_sec - b.duration_sec
    },
    {
      key: 'prompts',
      label: 'Prompts',
      tip: TIPS.col_prompts.short,
      align: 'right',
      width: 80,
      render: (r) => formatInt(r.user_prompts),
      sort: (a, b) => a.user_prompts - b.user_prompts
    },
    {
      key: 'tokens',
      label: 'Tokens',
      tip: TIPS.col_tokens.short,
      align: 'right',
      width: 92,
      render: (r) => formatTokens(totalTokens(r)),
      sort: (a, b) => totalTokens(a) - totalTokens(b)
    },
    {
      key: 'lines',
      label: 'Lines +/−',
      tip: TIPS.col_lines.short,
      tipBody: TIPS.col_lines.body,
      align: 'right',
      width: 108,
      render: (r) =>
        r.lines_added > 0 || r.lines_removed > 0 ? (
          <span>
            <span style={{ color: 'var(--green, #4ade80)' }}>+{formatInt(r.lines_added)}</span>
            {r.lines_removed > 0 && (
              <>
                {' '}
                <span style={{ color: 'var(--red, #f87171)' }}>−{formatInt(r.lines_removed)}</span>
              </>
            )}
          </span>
        ) : (
          <span className={tableStyles.muted}>—</span>
        ),
      sort: (a, b) => a.lines_added - b.lines_added
    },
    {
      key: 'cache',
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
      key: 'cpp',
      label: '$/prompt',
      tip: TIPS.col_cost_per_prompt.short,
      align: 'right',
      width: 92,
      render: (r) => (r.user_prompts > 0 ? formatUSD(costPerPrompt(r), 3) : '—'),
      sort: (a, b) => costPerPrompt(a) - costPerPrompt(b)
    },
    {
      key: 'cost',
      label: 'Cost',
      tip: 'Hover a row to see where its dollars went.',
      align: 'right',
      width: 100,
      render: (r) => (
        <HoverCard wide content={<SessionBreakdown session={r} />}>
          {formatUSD(r.cost_usd)}
        </HoverCard>
      ),
      sort: (a, b) => a.cost_usd - b.cost_usd
    }
  ]

  return (
    <Card title="All sessions" subtitle={`${rows.length} sessions · click headers to sort`}>
      <SortableTable
        rows={rows}
        columns={columns}
        defaultSortKey="cost"
        rowKey={(r) => r.session_id}
        emptyText="No sessions yet."
      />
    </Card>
  )
}
