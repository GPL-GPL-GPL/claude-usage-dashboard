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
  shortProjectName,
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

function costPerPrompt(b: NamedBucket): number {
  return b.user_prompts > 0 ? b.cost_usd / b.user_prompts : 0
}

export default function ProjectsView({ report }: Props): JSX.Element {
  const rows = report.projects

  const columns: Column<NamedBucket>[] = [
    {
      key: 'name',
      label: 'Project',
      tip: TIPS.col_project.short,
      render: (r) => (
        <div className={tableStyles.projectCell} title={r.name}>
          <span className={tableStyles.projectName}>{shortProjectName(r.name)}</span>
          <span className={tableStyles.projectPath}>{r.name}</span>
        </div>
      ),
      sort: (a, b) => a.name.localeCompare(b.name)
    },
    {
      key: 'topModel',
      label: 'Top model',
      tip: TIPS.col_top_model.short,
      tipBody: TIPS.col_top_model.body,
      width: 128,
      render: (r) =>
        r.top_model ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className={tableStyles.mono}>{shortModelName(r.top_model)}</span>
            <span className={tableStyles.projectPath}>
              {formatFraction(r.top_model_share, 0)} of cost
            </span>
          </div>
        ) : (
          <span className={tableStyles.muted}>—</span>
        ),
      sort: (a, b) => (a.top_model ?? '').localeCompare(b.top_model ?? '')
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
      label: 'Active time',
      tip: TIPS.col_time.short,
      tipBody: TIPS.col_time.body,
      align: 'right',
      width: 96,
      render: (r) => formatDuration(r.active_duration_sec),
      sort: (a, b) => a.active_duration_sec - b.active_duration_sec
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
      width: 88,
      render: (r) => formatTokens(totalTokens(r)),
      sort: (a, b) => totalTokens(a) - totalTokens(b)
    },
    {
      key: 'lines',
      label: 'Lines +/−',
      tip: TIPS.col_lines.short,
      tipBody: TIPS.col_lines.body,
      align: 'right',
      width: 112,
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
      tip: TIPS.col_cost.short,
      align: 'right',
      width: 104,
      render: (r) => formatUSD(r.cost_usd),
      sort: (a, b) => a.cost_usd - b.cost_usd
    }
  ]

  return (
    <Card title="All projects" subtitle={`${rows.length} projects · click headers to sort`}>
      <SortableTable
        rows={rows}
        columns={columns}
        defaultSortKey="cost"
        rowKey={(r) => r.name}
        emptyText="No project activity yet."
      />
    </Card>
  )
}
