// Economics view: the "where do your dollars actually go" deep dive.
//
// Three questions, answered in sequence:
//
//   1. Token class attribution — of every dollar, how much is going to
//      fresh input, generated output, cache writes, and cache reads?
//      (Split is tracked at parse time, so it's accurate across model
//      mixes.)
//
//   2. Cache economics — is your cache investment actually paying back?
//      Each written token costs ~1.25x the base input rate. It needs to
//      be read at least once to break even, and 5+ times to really save
//      money. Shown as ROI over time plus the break-even line.
//
//   3. Verbosity + density — how much does the model write per prompt,
//      and what does a single 1K-token block of useful output really
//      cost after you amortize all the context re-processing.

import { useMemo } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import type { UsageReport } from '@shared/types'
import { deriveBucket, rolling7 } from '@shared/derive'
import Card from './Card'
import {
  formatUSD,
  formatTokens,
  formatFraction,
  formatRatio,
  shortModelName
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import { HoverLabel, InfoTooltip } from './InfoTooltip'

interface Props {
  report: UsageReport
}

const SEGMENT_COLORS: Record<string, string> = {
  Output: 'var(--color-chart-1)',
  'Fresh input': 'var(--color-chart-2)',
  'Cache write': 'var(--color-chart-3)',
  'Cache read': 'var(--color-chart-4)'
}

export default function EconomicsView({ report }: Props): JSX.Element {
  const d = deriveBucket(report.totals)

  // --- 1. Dollar attribution ------------------------------------------------
  const segments = useMemo(
    () => [
      {
        name: 'Output',
        cost: report.totals.cost_output,
        tokens: report.totals.output_tokens,
        share: d.output_share_of_cost,
        note: 'what the model wrote',
        tip: TIPS.econ_output_cost
      },
      {
        name: 'Fresh input',
        cost: report.totals.cost_input,
        tokens: report.totals.input_tokens,
        share: d.input_share_of_cost,
        note: 'uncached input you sent',
        tip: TIPS.econ_input_cost
      },
      {
        name: 'Cache write',
        cost: report.totals.cost_cache_write,
        tokens: report.totals.cache_write_tokens,
        share: d.cache_write_share_of_cost,
        note: 'investment into reusable context',
        tip: TIPS.econ_cache_write_cost
      },
      {
        name: 'Cache read',
        cost: report.totals.cost_cache_read,
        tokens: report.totals.cache_read_tokens,
        share: d.cache_read_share_of_cost,
        note: 'context rehydrated from cache',
        tip: TIPS.econ_cache_read_cost
      }
    ],
    [report.totals, d]
  )

  // --- 2. Rolling cache ROI + cost-per-prompt -------------------------------
  const rollingData = useMemo(
    () =>
      rolling7(report.days).map((r) => ({
        day: r.day,
        label: new Date(r.day + 'T00:00:00').toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric'
        }),
        roi: Number(r.cache_roi_ma7.toFixed(2)),
        cpp: Number(r.cost_per_prompt_ma7.toFixed(4)),
        freshShare: Number((r.fresh_share_ma7 * 100).toFixed(1))
      })),
    [report.days]
  )

  // --- 3. Model mix cost attribution ---------------------------------------
  const modelData = useMemo(() => {
    const total = report.totals.cost_usd
    return report.models.map((m) => {
      const md = deriveBucket(m)
      return {
        name: shortModelName(m.name),
        fullName: m.name,
        cost: Number(m.cost_usd.toFixed(2)),
        share: total > 0 ? m.cost_usd / total : 0,
        messages: m.messages,
        cost_per_output_ktoken: md.cost_per_output_ktoken
      }
    })
  }, [report.models, report.totals])

  const biggestSegment = segments.reduce((a, b) => (a.cost > b.cost ? a : b))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      {/* ---- Dollar attribution ---- */}
      <Card
        title="Where your dollars go"
        subtitle={`every dollar split by what you actually paid for · biggest line: ${biggestSegment.name.toLowerCase()} (${formatFraction(biggestSegment.share, 0)})`}
        titleTipShort="Each dollar broken down by the four token classes: output, fresh input, cache writes, and cache reads. Split is computed per assistant message so it stays accurate across mixed-model projects."
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Horizontal stacked bar */}
          <div
            style={{
              display: 'flex',
              width: '100%',
              height: 28,
              borderRadius: 8,
              overflow: 'hidden',
              border: '1px solid var(--color-border)'
            }}
          >
            {segments.map((s) => (
              <div
                key={s.name}
                style={{
                  width: `${s.share * 100}%`,
                  background: SEGMENT_COLORS[s.name],
                  minWidth: s.share > 0 ? 2 : 0
                }}
                title={`${s.name}: ${formatUSD(s.cost)} (${formatFraction(s.share, 1)})`}
              />
            ))}
          </div>
          {/* Legend table */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '10px 24px'
            }}
          >
            {segments.map((s) => (
              <div
                key={s.name}
                style={{
                  display: 'flex',
                  alignItems: 'baseline',
                  gap: 12,
                  padding: '6px 0',
                  borderBottom: '1px solid var(--color-border)'
                }}
              >
                <span
                  style={{
                    display: 'inline-block',
                    width: 10,
                    height: 10,
                    borderRadius: 2,
                    background: SEGMENT_COLORS[s.name],
                    flex: '0 0 auto'
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      color: 'var(--color-text)',
                      fontSize: 13,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 2
                    }}
                  >
                    <HoverLabel tip={s.tip.short}>{s.name}</HoverLabel>
                    {s.tip.body && <InfoTooltip title={s.name} body={s.tip.body} />}
                  </div>
                  <div style={{ color: 'var(--color-text-dim)', fontSize: 11 }}>
                    {s.note} · {formatTokens(s.tokens)} tokens
                  </div>
                </div>
                <div
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    textAlign: 'right',
                    minWidth: 110
                  }}
                >
                  <div style={{ color: 'var(--color-text)', fontSize: 13 }}>
                    {formatUSD(s.cost)}
                  </div>
                  <div style={{ color: 'var(--color-text-dim)', fontSize: 11 }}>
                    {formatFraction(s.share, 1)} of spend
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* ---- Cache economics ---- */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 24
        }}
      >
        <Card
          title="Cache ROI trend (7-day MA)"
          subtitle={`current: ${formatRatio(d.cache_roi, 1)} · break-even = 1×`}
          titleTipShort={TIPS.econ_cache_roi_trend.short}
          titleTipBody={TIPS.cache_roi.body}
        >
          <div style={{ width: '100%', height: 200 }}>
            <ResponsiveContainer>
              <LineChart
                data={rollingData}
                margin={{ top: 8, right: 12, left: 8, bottom: 8 }}
              >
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
                  tickFormatter={(v: number) => v + '×'}
                  width={40}
                />
                <Tooltip
                  formatter={(v: number) => [formatRatio(v, 1), 'ROI']}
                  cursor={{ stroke: 'var(--color-border-strong)' }}
                />
                <ReferenceLine
                  y={1}
                  stroke="var(--color-warning)"
                  strokeDasharray="4 4"
                  label={{ value: 'break-even', fill: 'var(--color-warning)', fontSize: 10, position: 'insideTopRight' }}
                />
                <Line
                  type="monotone"
                  dataKey="roi"
                  stroke="var(--color-accent)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card
          title="Cost / prompt trend (7-day MA)"
          subtitle="rolling efficiency of your user turns"
          titleTipShort={TIPS.econ_cost_per_prompt_trend.short}
          titleTipBody={TIPS.cost_per_prompt.body}
        >
          <div style={{ width: '100%', height: 200 }}>
            <ResponsiveContainer>
              <LineChart
                data={rollingData}
                margin={{ top: 8, right: 12, left: 8, bottom: 8 }}
              >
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
                  tickFormatter={(v: number) => '$' + v.toFixed(2)}
                  width={52}
                />
                <Tooltip
                  formatter={(v: number) => [formatUSD(v, 3), 'Cost/prompt']}
                  cursor={{ stroke: 'var(--color-border-strong)' }}
                />
                <Line
                  type="monotone"
                  dataKey="cpp"
                  stroke="var(--color-chart-2)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* ---- Model mix cost attribution ---- */}
      <Card
        title="Cost by model"
        subtitle="where your spend lands across the model lineup"
        titleTipShort={TIPS.econ_cost_by_model.short}
      >
        <div style={{ width: '100%', height: Math.max(140, modelData.length * 44) }}>
          <ResponsiveContainer>
            <BarChart
              data={modelData}
              layout="vertical"
              margin={{ top: 8, right: 32, left: 8, bottom: 8 }}
            >
              <CartesianGrid horizontal={false} stroke="var(--color-border)" />
              <XAxis
                type="number"
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => '$' + v}
              />
              <YAxis
                type="category"
                dataKey="name"
                stroke="var(--color-text-dim)"
                tickLine={false}
                axisLine={false}
                width={90}
              />
              <Tooltip
                formatter={(v: number) => [formatUSD(v), 'Cost']}
                cursor={{ fill: 'var(--color-bg-2)', opacity: 0.4 }}
              />
              <Bar dataKey="cost" radius={[0, 4, 4, 0]}>
                {modelData.map((_, i) => (
                  <Cell
                    key={i}
                    fill={`var(--color-chart-${(i % 6) + 1})`}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  )
}
