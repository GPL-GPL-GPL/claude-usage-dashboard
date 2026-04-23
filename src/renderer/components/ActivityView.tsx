// Activity view: temporal patterns. Answers "when do you work with
// Claude, and how does the model behave at those hours?"
//
// Two orthogonal axes:
//
//   - Hour of day: captures workflow rhythm (morning deep work vs late-
//     night fixes). Cost per hour can reveal when you're spending the
//     most — often not when you'd expect.
//
//   - Weekday: captures weekly rhythm. Same idea, different resolution.
//
// Both bucket the *assistant message timestamp*, so hours with heavy
// cache-read context rehydration show up just like hours with fresh
// generation — you're paying for both.

import { useMemo } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { UsageReport } from '@shared/types'
import Card from './Card'
import { formatUSD, formatInt, formatHour, formatWeekday } from '../lib/format'
import { TIPS } from '../lib/tooltips'

interface Props {
  report: UsageReport
}

export default function ActivityView({ report }: Props): JSX.Element {
  const hoursData = useMemo(() => {
    const byHour = new Map(report.hours.map((h) => [h.hour, h]))
    return Array.from({ length: 24 }, (_, hour) => {
      const h = byHour.get(hour)
      return {
        hour,
        label: formatHour(hour),
        cost: h ? Number(h.cost_usd.toFixed(2)) : 0,
        prompts: h?.user_prompts ?? 0,
        messages: h?.messages ?? 0
      }
    })
  }, [report.hours])

  const weekdayData = useMemo(() => {
    const byWday = new Map(report.weekdays.map((w) => [w.weekday, w]))
    return Array.from({ length: 7 }, (_, wday) => {
      const w = byWday.get(wday)
      return {
        weekday: wday,
        label: formatWeekday(wday),
        cost: w ? Number(w.cost_usd.toFixed(2)) : 0,
        prompts: w?.user_prompts ?? 0,
        messages: w?.messages ?? 0
      }
    })
  }, [report.weekdays])

  const peakHour = hoursData.reduce(
    (best, h) => (h.cost > best.cost ? h : best),
    hoursData[0]
  )
  const peakWday = weekdayData.reduce(
    (best, w) => (w.cost > best.cost ? w : best),
    weekdayData[0]
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <Card
        title="Spend by hour of day"
        subtitle={
          peakHour.cost > 0
            ? `peak: ${peakHour.label} (${formatUSD(peakHour.cost)})`
            : 'no activity yet'
        }
        titleTipShort={TIPS.activity_hour.short}
        titleTipBody={TIPS.activity_hour.body}
      >
        <div style={{ width: '100%', height: 240 }}>
          <ResponsiveContainer>
            <BarChart data={hoursData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
              <CartesianGrid vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="label"
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
                interval={1}
              />
              <YAxis
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => '$' + v}
                width={48}
              />
              <Tooltip
                formatter={(v: number, _name: string, entry) => {
                  const p = (entry as unknown as { payload: { prompts: number } }).payload
                  return [
                    `${formatUSD(v)} · ${formatInt(p.prompts)} prompts`,
                    'Cost'
                  ]
                }}
                cursor={{ fill: 'var(--color-bg-2)', opacity: 0.4 }}
              />
              <Bar
                dataKey="cost"
                fill="var(--color-chart-1)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card
        title="Spend by day of week"
        subtitle={
          peakWday.cost > 0
            ? `peak: ${peakWday.label} (${formatUSD(peakWday.cost)})`
            : 'no activity yet'
        }
        titleTipShort={TIPS.activity_weekday.short}
        titleTipBody={TIPS.activity_weekday.body}
      >
        <div style={{ width: '100%', height: 220 }}>
          <ResponsiveContainer>
            <BarChart data={weekdayData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
              <CartesianGrid vertical={false} stroke="var(--color-border)" />
              <XAxis
                dataKey="label"
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => '$' + v}
                width={48}
              />
              <Tooltip
                formatter={(v: number, _name: string, entry) => {
                  const p = (entry as unknown as { payload: { prompts: number } }).payload
                  return [
                    `${formatUSD(v)} · ${formatInt(p.prompts)} prompts`,
                    'Cost'
                  ]
                }}
                cursor={{ fill: 'var(--color-bg-2)', opacity: 0.4 }}
              />
              <Bar
                dataKey="cost"
                fill="var(--color-chart-2)"
                radius={[4, 4, 0, 0]}
                maxBarSize={60}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  )
}
