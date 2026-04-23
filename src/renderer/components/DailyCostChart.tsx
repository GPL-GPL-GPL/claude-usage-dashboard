// Bars for discrete daily cost (correct viz for bucketed temporal data)
// overlaid with a 7-day moving-average line. The line is the derivative
// of the bars — it smooths day-to-day noise so the underlying burn rate
// is visible at a glance.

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
import { formatUSD } from '../lib/format'

interface Props {
  report: UsageReport
}

export default function DailyCostChart({ report }: Props): JSX.Element {
  const data = useMemo(() => {
    const rollingByDay = new Map(report.rolling.map((r) => [r.day, r.cost_ma7]))
    return report.days.map((d) => ({
      day: d.day,
      cost: Number(d.cost_usd.toFixed(4)),
      ma7: Number((rollingByDay.get(d.day) ?? 0).toFixed(4)),
      label: new Date(d.day + 'T00:00:00').toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric'
      })
    }))
  }, [report.days, report.rolling])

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
            tickFormatter={(v: number) => '$' + v}
            width={48}
          />
          <Tooltip
            formatter={(v: number, name: string) => [formatUSD(v), name === 'cost' ? 'Cost' : '7d avg']}
            labelFormatter={(l: string) => l}
            cursor={{ fill: 'var(--color-bg-2)', opacity: 0.4 }}
          />
          <Bar
            dataKey="cost"
            fill="var(--color-accent)"
            radius={[4, 4, 0, 0]}
            maxBarSize={42}
          />
          <Line
            type="monotone"
            dataKey="ma7"
            stroke="var(--color-chart-2)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
