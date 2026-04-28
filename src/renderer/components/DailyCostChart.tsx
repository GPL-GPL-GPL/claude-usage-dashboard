// Bars for a discrete daily metric (correct viz for bucketed temporal
// data) overlaid with a 7-day moving-average line. The line is the
// derivative of the bars — it smooths day-to-day noise so the underlying
// rate is visible at a glance.
//
// The y-axis metric is selectable from the store: cost / lines added /
// sessions / prompts. When metric=cost, this is the original Daily Cost
// chart. When metric=sessions, the same shape is the agentification
// signal (sessions per day = parallel agents running). The intent is
// that a viewer can flip between abstract ($) and concrete (lines,
// sessions) views of the same period without rebuilding the chart.

import { useMemo } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { UsageReport } from '@shared/types'
import { formatUSD, formatInt } from '../lib/format'
import { useAppStore, type DailyMetric } from '../state/store'

interface Props {
  report: UsageReport
}

interface MetricSpec {
  // Pull the per-day value out of a DayBucket.
  pick: (d: UsageReport['days'][number]) => number
  // Pull the matching MA value out of a RollingPoint.
  pickMa: (r: UsageReport['rolling'][number]) => number
  // Y-axis tick formatter (compact form).
  tickFormat: (v: number) => string
  // Tooltip value formatter (full form) and the noun for the tooltip.
  tooltipFormat: (v: number) => string
  barLabel: string
  maLabel: string
  barColor: string
  lineColor: string
}

const SPECS: Record<DailyMetric, MetricSpec> = {
  cost: {
    pick: (d) => Number(d.cost_usd.toFixed(4)),
    pickMa: (r) => Number(r.cost_ma7.toFixed(4)),
    tickFormat: (v) => '$' + v,
    tooltipFormat: (v) => formatUSD(v),
    barLabel: 'Cost',
    maLabel: '7d avg',
    barColor: 'var(--color-accent)',
    lineColor: 'var(--color-chart-2)'
  },
  lines: {
    pick: (d) => d.lines_added,
    pickMa: (r) => Number(r.lines_added_ma7.toFixed(2)),
    tickFormat: (v) => formatInt(v),
    tooltipFormat: (v) => formatInt(v) + ' lines',
    barLabel: 'Lines added',
    maLabel: '7d avg',
    barColor: 'var(--color-chart-1)',
    lineColor: 'var(--color-chart-2)'
  },
  sessions: {
    pick: (d) => d.sessions,
    pickMa: (r) => Number(r.sessions_ma7.toFixed(2)),
    tickFormat: (v) => formatInt(v),
    tooltipFormat: (v) => formatInt(v) + ' sessions',
    barLabel: 'Sessions',
    maLabel: '7d avg',
    barColor: 'var(--color-chart-3)',
    lineColor: 'var(--color-chart-2)'
  },
  prompts: {
    pick: (d) => d.user_prompts,
    pickMa: (r) => Number(r.prompts_ma7.toFixed(2)),
    tickFormat: (v) => formatInt(v),
    tooltipFormat: (v) => formatInt(v) + ' prompts',
    barLabel: 'Prompts',
    maLabel: '7d avg',
    barColor: 'var(--color-chart-4)',
    lineColor: 'var(--color-chart-2)'
  }
}

export default function DailyCostChart({ report }: Props): JSX.Element {
  const metric = useAppStore((s) => s.dailyMetric)
  const spec = SPECS[metric]

  const data = useMemo(() => {
    const rollingByDay = new Map(report.rolling.map((r) => [r.day, r]))
    return report.days.map((d) => {
      const ma = rollingByDay.get(d.day)
      return {
        day: d.day,
        value: spec.pick(d),
        ma: ma ? spec.pickMa(ma) : 0,
        label: new Date(d.day + 'T00:00:00').toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric'
        })
      }
    })
  }, [report.days, report.rolling, spec])

  if (data.length === 0) {
    return <div style={{ padding: 24, color: 'var(--color-text-dim)' }}>No daily data yet.</div>
  }

  return (
    <div style={{ width: '100%', height: 280 }}>
      <ResponsiveContainer>
        <ComposedChart data={data} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
          <CartesianGrid vertical={false} stroke="var(--color-border)" />
          <XAxis
            dataKey="label"
            stroke="var(--color-text-dim)"
            tickLine={false}
            axisLine={false}
            interval="preserveStartEnd"
          />
          <YAxis
            stroke="var(--color-text-dim)"
            tickLine={false}
            axisLine={false}
            tickFormatter={spec.tickFormat}
            width={56}
          />
          <Tooltip
            formatter={(v: number, name: string) => [
              spec.tooltipFormat(v),
              name === 'value' ? spec.barLabel : spec.maLabel
            ]}
            labelFormatter={(l: string) => l}
            cursor={{ fill: 'var(--color-bg-2)', opacity: 0.4 }}
          />
          <Bar
            dataKey="value"
            fill={spec.barColor}
            radius={[4, 4, 0, 0]}
            maxBarSize={42}
          />
          <Line
            type="monotone"
            dataKey="ma"
            stroke={spec.lineColor}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
