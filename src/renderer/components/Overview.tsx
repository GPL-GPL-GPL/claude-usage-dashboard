import type { UsageReport } from '@shared/types'
import { deriveBucket } from '@shared/derive'
import KpiGrid from './KpiGrid'
import Card from './Card'
import DailyCostChart from './DailyCostChart'
import HotSpots from './HotSpots'
import SegmentedToggle, { type SegmentedOption } from './SegmentedToggle'
import {
  formatUSD,
  formatFraction,
  shortProjectName,
  shortModelName
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import { HoverLabel, InfoTooltip } from './InfoTooltip'
import { useAppStore, type DailyMetric } from '../state/store'
import tableStyles from './DataTable.module.css'

interface Props {
  report: UsageReport
}

const METRIC_OPTIONS: ReadonlyArray<SegmentedOption<DailyMetric>> = [
  { key: 'cost', label: 'Cost' },
  { key: 'lines', label: 'Lines' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'prompts', label: 'Prompts' }
]

const METRIC_TIP_KEY: Record<DailyMetric, string> = {
  cost: 'daily_metric_cost',
  lines: 'daily_metric_lines',
  sessions: 'daily_metric_sessions',
  prompts: 'daily_metric_prompts'
}

const METRIC_TITLE: Record<DailyMetric, string> = {
  cost: 'Daily cost',
  lines: 'Daily lines added',
  sessions: 'Daily sessions',
  prompts: 'Daily prompts'
}

const METRIC_SUBTITLE: Record<DailyMetric, (n: number) => string> = {
  cost: (n) => `${n} days tracked · bars = daily spend · line = 7-day moving average`,
  lines: (n) => `${n} days tracked · lines of code Claude wrote per day · line = 7-day MA`,
  sessions: (n) => `${n} days tracked · distinct sessions per day · line = 7-day MA`,
  prompts: (n) => `${n} days tracked · user turns per day · line = 7-day MA`
}

export default function Overview({ report }: Props): JSX.Element {
  const topProjects = report.projects.slice(0, 6)
  const topModels = report.models.slice(0, 6)
  const maxProjectCost = topProjects[0]?.cost_usd ?? 0
  const maxModelCost = topModels[0]?.cost_usd ?? 0
  const totalCost = report.totals.cost_usd
  const dailyMetric = useAppStore((s) => s.dailyMetric)
  const setDailyMetric = useAppStore((s) => s.setDailyMetric)
  const descriptions = useAppStore((s) => s.descriptions)
  const tip = TIPS[METRIC_TIP_KEY[dailyMetric]]

  return (
    <>
      <KpiGrid report={report} />

      <Card
        title={METRIC_TITLE[dailyMetric]}
        subtitle={METRIC_SUBTITLE[dailyMetric](report.days.length)}
        titleTipShort={descriptions === 'none' ? undefined : tip.short}
        titleTipBody={descriptions === 'none' ? undefined : tip.body}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            marginBottom: 12
          }}
        >
          <SegmentedToggle
            ariaLabel="Daily chart metric"
            active={dailyMetric}
            onChange={setDailyMetric}
            options={METRIC_OPTIONS}
            size="small"
          />
        </div>
        <DailyCostChart report={report} />
        {descriptions === 'advanced' && tip.body && (
          <p
            style={{
              marginTop: 16,
              padding: '12px 14px',
              background: 'var(--color-bg-2)',
              borderLeft: '3px solid var(--color-accent)',
              borderRadius: 4,
              fontSize: 12,
              lineHeight: 1.55,
              color: 'var(--color-text-muted)'
            }}
          >
            <strong style={{ color: 'var(--color-text)', fontWeight: 600 }}>
              How to read this:
            </strong>{' '}
            {tip.body}
          </p>
        )}
      </Card>

      <HotSpots report={report} />

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 24
        }}
      >
        <Card title="Top projects" subtitle={`${report.projects.length} total · cost/prompt, not just cost`}>
          <div className={tableStyles.wrapper}>
            <table className={tableStyles.table}>
              <colgroup>
                <col />
                <col style={{ width: 92 }} />
                <col style={{ width: 96 }} />
                <col style={{ width: 80 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <HoverLabel tip={TIPS.col_project.short}>Project</HoverLabel>
                  </th>
                  <th className={tableStyles.num}>
                    <HoverLabel tip={TIPS.col_cost.short}>Cost</HoverLabel>
                  </th>
                  <th className={tableStyles.num}>
                    <HoverLabel tip={TIPS.col_cost_per_prompt.short}>$/prompt</HoverLabel>
                  </th>
                  <th className={tableStyles.num}>
                    <HoverLabel tip={TIPS.col_share.short}>Share</HoverLabel>
                  </th>
                </tr>
              </thead>
              <tbody>
                {topProjects.map((p) => {
                  const pct = maxProjectCost > 0 ? (p.cost_usd / maxProjectCost) * 100 : 0
                  const share = totalCost > 0 ? p.cost_usd / totalCost : 0
                  const cpp = p.user_prompts > 0 ? p.cost_usd / p.user_prompts : 0
                  return (
                    <tr key={p.name}>
                      <td className={tableStyles.cellWithBar} title={p.name}>
                        <div className={tableStyles.projectCell}>
                          <span className={tableStyles.projectName}>
                            {shortProjectName(p.name)}
                          </span>
                          <div className={tableStyles.bar}>
                            <div
                              className={tableStyles.barFill}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className={tableStyles.num}>{formatUSD(p.cost_usd)}</td>
                      <td className={tableStyles.num}>
                        {p.user_prompts > 0 ? formatUSD(cpp, 3) : '—'}
                      </td>
                      <td className={tableStyles.num}>{formatFraction(share, 0)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Models" subtitle="cost density = $ per 1K output tokens">
          <div className={tableStyles.wrapper}>
            <table className={tableStyles.table}>
              <colgroup>
                <col />
                <col style={{ width: 96 }} />
                <col style={{ width: 90 }} />
                <col style={{ width: 72 }} />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <HoverLabel tip={TIPS.col_model.short}>Model</HoverLabel>
                  </th>
                  <th className={tableStyles.num}>
                    <HoverLabel tip={TIPS.col_cost.short}>Cost</HoverLabel>
                  </th>
                  <th className={tableStyles.num}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                      <HoverLabel tip={TIPS.col_cost_per_1k_out.short}>$/1K out</HoverLabel>
                      <InfoTooltip title="$/1K output tokens" body={TIPS.col_cost_per_1k_out.body} />
                    </span>
                  </th>
                  <th className={tableStyles.num}>
                    <HoverLabel tip={TIPS.col_share.short}>Share</HoverLabel>
                  </th>
                </tr>
              </thead>
              <tbody>
                {topModels.map((m) => {
                  const d = deriveBucket(m)
                  const pct = maxModelCost > 0 ? (m.cost_usd / maxModelCost) * 100 : 0
                  const share = totalCost > 0 ? m.cost_usd / totalCost : 0
                  return (
                    <tr key={m.name}>
                      <td className={tableStyles.cellWithBar} title={m.name}>
                        <div className={tableStyles.projectCell}>
                          <span className={tableStyles.mono}>{shortModelName(m.name)}</span>
                          <div className={tableStyles.bar}>
                            <div
                              className={tableStyles.barFill}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className={tableStyles.num}>{formatUSD(m.cost_usd)}</td>
                      <td className={tableStyles.num}>
                        {formatUSD(d.cost_per_output_ktoken, 2)}
                      </td>
                      <td className={tableStyles.num}>{formatFraction(share, 0)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  )
}
