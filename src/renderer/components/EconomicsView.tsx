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
import { priceForModel } from '@shared/pricing-list'
import Card from './Card'
import {
  formatUSD,
  formatTokens,
  formatFraction,
  formatRatio,
  formatInt,
  shortModelName
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import { HoverLabel, InfoTooltip } from './InfoTooltip'
import { useAppStore } from '../state/store'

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

  const descriptions = useAppStore((s) => s.descriptions)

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
        freshShare: Number((r.fresh_share_ma7 * 100).toFixed(1)),
        costPerLine: Number(r.cost_per_line_ma7.toFixed(4)),
        effectiveRate: Number(r.effective_rate_ma7.toFixed(3)),
        outputShare: Number((r.output_share_of_cost_ma7 * 100).toFixed(1))
      })),
    [report.days]
  )

  // Reference line for the effective-rate chart: blended list input rate
  // weighted by each model's $-share of total spend. If a model isn't in
  // the published table, it falls out of the weighted average.
  const blendedInputRate = useMemo(() => {
    const total = report.totals.cost_usd
    if (total === 0) return null
    let weighted = 0
    let coveredShare = 0
    for (const m of report.models) {
      const p = priceForModel(m.name)
      if (!p) continue
      const share = m.cost_usd / total
      weighted += p.input * share
      coveredShare += share
    }
    if (coveredShare === 0) return null
    return weighted / coveredShare
  }, [report.models, report.totals.cost_usd])

  // Wasted cache write: cache_creation tokens that never recouped their
  // write premium. Scope = sessions whose last activity is in the last 30
  // days. Per session: cost_cache_write * max(0, 1 - cache_roi).
  const wastedCache = useMemo(() => {
    const cutoff = Date.now() - 30 * 86400000
    let wasted = 0
    let count = 0
    for (const s of report.sessions) {
      if (!s.last_seen) continue
      if (new Date(s.last_seen).getTime() < cutoff) continue
      const roi = deriveBucket(s).cache_roi
      if (roi >= 1) continue
      const w = s.cost_cache_write * (1 - roi)
      if (w <= 0) continue
      wasted += w
      count += 1
    }
    return { wasted, count }
  }, [report.sessions])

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

      {/* ---- Long-horizon token-economy section ---- */}
      <LongHorizonSection
        rollingData={rollingData}
        blendedInputRate={blendedInputRate}
        wastedCache={wastedCache}
        descriptions={descriptions}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Long-horizon section
// ---------------------------------------------------------------------------
//
// These metrics are noisy week-to-week. They become signal over months as
// workflows mature and the industry shifts from R&D-mode usage (where
// time-to-output dominates) to economic-efficiency mode (where $/output
// dominates). Each chart's caption (in 'advanced' mode) explains what to
// watch for over a 6-month horizon, not what today's reading means.

interface RollingRow {
  day: string
  label: string
  costPerLine: number
  effectiveRate: number
  outputShare: number
}

interface WastedCache {
  wasted: number
  count: number
}

function LongHorizonSection({
  rollingData,
  blendedInputRate,
  wastedCache,
  descriptions
}: {
  rollingData: RollingRow[]
  blendedInputRate: number | null
  wastedCache: WastedCache
  descriptions: 'advanced' | 'normal' | 'none'
}): JSX.Element {
  const showBody = descriptions === 'advanced'
  const showTips = descriptions !== 'none'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24, marginTop: 8 }}>
      <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 24 }}>
        <h2
          style={{
            fontSize: 16,
            fontWeight: 600,
            color: 'var(--color-text)',
            margin: 0,
            letterSpacing: '-0.01em'
          }}
        >
          Long-horizon economy
        </h2>
        <p
          style={{
            margin: '4px 0 0',
            fontSize: 12,
            color: 'var(--color-text-dim)'
          }}
        >
          Noisy week-to-week, signal over months. Watch the trend, not the points.
        </p>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 24
        }}
      >
        <Card
          title="$/line trend (7-day MA)"
          subtitle="dollars spent per line of code added"
          titleTipShort={showTips ? TIPS.econ_dollars_per_line.short : undefined}
          titleTipBody={showTips ? TIPS.econ_dollars_per_line.body : undefined}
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
                  width={56}
                />
                <Tooltip
                  formatter={(v: number) => [formatUSD(v, 3), '$/line']}
                  cursor={{ stroke: 'var(--color-border-strong)' }}
                />
                <Line
                  type="monotone"
                  dataKey="costPerLine"
                  stroke="var(--color-chart-1)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {showBody && <HowToReadCaption text={TIPS.econ_dollars_per_line.body!} />}
        </Card>

        <Card
          title="Effective $/Mtoken trend (7-day MA)"
          subtitle={
            blendedInputRate !== null
              ? `dashed line = blended top-model input price ($${blendedInputRate.toFixed(2)}/M)`
              : 'your blended realized rate across all token classes'
          }
          titleTipShort={showTips ? TIPS.econ_effective_rate.short : undefined}
          titleTipBody={showTips ? TIPS.econ_effective_rate.body : undefined}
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
                  width={56}
                />
                <Tooltip
                  formatter={(v: number) => [`$${v.toFixed(2)}/M`, 'Effective rate']}
                  cursor={{ stroke: 'var(--color-border-strong)' }}
                />
                {blendedInputRate !== null && (
                  <ReferenceLine
                    y={blendedInputRate}
                    stroke="var(--color-warning)"
                    strokeDasharray="4 4"
                    label={{
                      value: 'list input',
                      fill: 'var(--color-warning)',
                      fontSize: 10,
                      position: 'insideTopRight'
                    }}
                  />
                )}
                <Line
                  type="monotone"
                  dataKey="effectiveRate"
                  stroke="var(--color-chart-2)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {showBody && <HowToReadCaption text={TIPS.econ_effective_rate.body!} />}
        </Card>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
          gap: 24
        }}
      >
        <Card
          title="Output share of cost (7-day MA)"
          subtitle="fraction of $ going to model output vs. context overhead"
          titleTipShort={showTips ? TIPS.econ_output_share_trend.short : undefined}
          titleTipBody={showTips ? TIPS.econ_output_share_trend.body : undefined}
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
                  tickFormatter={(v: number) => v + '%'}
                  domain={[0, 100]}
                  width={48}
                />
                <Tooltip
                  formatter={(v: number) => [v.toFixed(1) + '%', 'Output share']}
                  cursor={{ stroke: 'var(--color-border-strong)' }}
                />
                <Line
                  type="monotone"
                  dataKey="outputShare"
                  stroke="var(--color-chart-3)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {showBody && <HowToReadCaption text={TIPS.econ_output_share_trend.body!} />}
        </Card>

        <Card
          title="Wasted cache writes (last 30 days)"
          subtitle="cache writes that never recouped their premium"
          titleTipShort={showTips ? TIPS.econ_cache_waste.short : undefined}
          titleTipBody={showTips ? TIPS.econ_cache_waste.body : undefined}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 8,
              padding: '24px 4px'
            }}
          >
            <div
              style={{
                fontSize: 32,
                fontWeight: 600,
                color:
                  wastedCache.wasted > 1
                    ? 'var(--color-warning)'
                    : 'var(--color-text)',
                fontVariantNumeric: 'tabular-nums',
                letterSpacing: '-0.02em'
              }}
            >
              {formatUSD(wastedCache.wasted)}
            </div>
            <div style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>
              across {formatInt(wastedCache.count)}{' '}
              {wastedCache.count === 1 ? 'session' : 'sessions'} where
              cache writes outweighed reads
            </div>
          </div>
          {showBody && <HowToReadCaption text={TIPS.econ_cache_waste.body!} />}
        </Card>
      </div>
    </div>
  )
}

function HowToReadCaption({ text }: { text: string }): JSX.Element {
  return (
    <p
      style={{
        marginTop: 12,
        padding: '10px 12px',
        background: 'var(--color-bg-2)',
        borderLeft: '3px solid var(--color-accent)',
        borderRadius: 4,
        fontSize: 11,
        lineHeight: 1.55,
        color: 'var(--color-text-muted)'
      }}
    >
      <strong style={{ color: 'var(--color-text)', fontWeight: 600 }}>
        How to read this:
      </strong>{' '}
      {text}
    </p>
  )
}
