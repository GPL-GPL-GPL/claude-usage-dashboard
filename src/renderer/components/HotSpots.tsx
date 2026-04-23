// Outlier surface: the "which specific thing is dominating each metric"
// card. Aggregate KPIs tell you the average; hot spots tell you which
// single entity owns the variance.

import type { UsageReport, SessionBucket, NamedBucket, DayBucket } from '@shared/types'
import { deriveBucket, costPerPrompt } from '@shared/derive'
import Card from './Card'
import {
  formatUSD,
  formatTokens,
  formatInt,
  formatRatio,
  formatFraction,
  shortProjectName,
  formatDuration
} from '../lib/format'
import { TIPS } from '../lib/tooltips'

interface Props {
  report: UsageReport
}

interface Row {
  label: string
  what: string
  value: string
  detail: string
}

function mostExpensiveSession(sessions: SessionBucket[]): SessionBucket | null {
  return sessions.length > 0 ? sessions[0] : null
}

function worstCacheRoiSession(sessions: SessionBucket[]): SessionBucket | null {
  const candidates = sessions.filter(
    (s) => s.cache_write_tokens > 10_000 && s.cost_usd > 1
  )
  if (candidates.length === 0) return null
  let worst = candidates[0]
  let worstRoi = deriveBucket(worst).cache_roi
  for (const s of candidates) {
    const roi = deriveBucket(s).cache_roi
    if (roi < worstRoi) {
      worst = s
      worstRoi = roi
    }
  }
  return worst
}

function mostExpensivePrompt(sessions: SessionBucket[]): SessionBucket | null {
  const eligible = sessions.filter((s) => s.user_prompts > 0 && s.cost_usd > 1)
  if (eligible.length === 0) return null
  return eligible.reduce((best, s) =>
    costPerPrompt(s.cost_usd, s.user_prompts) >
    costPerPrompt(best.cost_usd, best.user_prompts)
      ? s
      : best
  )
}

function mostExpensiveDay(days: DayBucket[]): DayBucket | null {
  if (days.length === 0) return null
  return days.reduce((best, d) => (d.cost_usd > best.cost_usd ? d : best))
}

function leastEfficientProject(projects: NamedBucket[]): NamedBucket | null {
  const eligible = projects.filter((p) => p.user_prompts >= 5 && p.cost_usd > 1)
  if (eligible.length === 0) return null
  return eligible.reduce((worst, p) =>
    p.cost_usd / p.user_prompts > worst.cost_usd / worst.user_prompts ? p : worst
  )
}

function longestSession(sessions: SessionBucket[]): SessionBucket | null {
  if (sessions.length === 0) return null
  return sessions.reduce((best, s) => (s.duration_sec > best.duration_sec ? s : best))
}

export default function HotSpots({ report }: Props): JSX.Element {
  const rows: Row[] = []

  const d = mostExpensiveDay(report.days)
  if (d) {
    rows.push({
      label: 'Most expensive day',
      what: new Date(d.day + 'T00:00:00').toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      }),
      value: formatUSD(d.cost_usd),
      detail: `${formatInt(d.user_prompts)} prompts · ${formatInt(d.sessions)} sessions · top ${d.top_model ?? '—'}`
    })
  }

  const s = mostExpensiveSession(report.sessions)
  if (s) {
    rows.push({
      label: 'Most expensive session',
      what: `${shortProjectName(s.project)} · ${s.session_id.slice(0, 8)}`,
      value: formatUSD(s.cost_usd),
      detail: `${formatInt(s.user_prompts)} prompts · ${formatDuration(s.duration_sec)} · ${formatTokens(s.input_tokens + s.output_tokens + s.cache_read_tokens + s.cache_write_tokens)} tokens`
    })
  }

  const exp = mostExpensivePrompt(report.sessions)
  if (exp) {
    rows.push({
      label: 'Most expensive prompt',
      what: `${shortProjectName(exp.project)} · ${exp.session_id.slice(0, 8)}`,
      value: formatUSD(costPerPrompt(exp.cost_usd, exp.user_prompts), 2),
      detail: `${formatUSD(exp.cost_usd)} total over ${formatInt(exp.user_prompts)} prompts`
    })
  }

  const worst = worstCacheRoiSession(report.sessions)
  if (worst) {
    const dv = deriveBucket(worst)
    rows.push({
      label: 'Worst cache ROI session',
      what: `${shortProjectName(worst.project)} · ${worst.session_id.slice(0, 8)}`,
      value: formatRatio(dv.cache_roi, 2),
      detail: `${formatTokens(worst.cache_write_tokens)} written · ${formatTokens(worst.cache_read_tokens)} read back`
    })
  }

  const p = leastEfficientProject(report.projects)
  if (p) {
    rows.push({
      label: 'Least efficient project',
      what: shortProjectName(p.name),
      value: formatUSD(p.cost_usd / p.user_prompts, 3) + '/prompt',
      detail: `${formatInt(p.user_prompts)} prompts · ${formatUSD(p.cost_usd)} total · ${formatFraction(deriveBucket(p).cache_hit_rate, 0)} cache hit`
    })
  }

  const long = longestSession(report.sessions)
  if (long) {
    rows.push({
      label: 'Longest session',
      what: `${shortProjectName(long.project)} · ${long.session_id.slice(0, 8)}`,
      value: formatDuration(long.duration_sec),
      detail: `${formatInt(long.user_prompts)} prompts · ${formatUSD(long.cost_usd)}`
    })
  }

  return (
    <Card
      title="Hot spots"
      subtitle="specific entities driving the aggregate numbers"
      titleTipShort={TIPS.hotspots.short}
      titleTipBody={TIPS.hotspots.body}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {rows.map((r) => (
          <div
            key={r.label}
            style={{
              display: 'grid',
              gridTemplateColumns: '160px 1fr auto',
              gap: 12,
              alignItems: 'baseline',
              padding: '8px 0',
              borderBottom: '1px solid var(--color-border)'
            }}
          >
            <div
              style={{
                fontSize: 10,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: 'var(--color-text-dim)',
                fontWeight: 600
              }}
            >
              {r.label}
            </div>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 13,
                  color: 'var(--color-text)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
                title={r.what}
              >
                {r.what}
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: 'var(--color-text-muted)',
                  marginTop: 2
                }}
              >
                {r.detail}
              </div>
            </div>
            <div
              style={{
                fontSize: 15,
                color: 'var(--color-accent)',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 600,
                textAlign: 'right'
              }}
            >
              {r.value}
            </div>
          </div>
        ))}
      </div>
    </Card>
  )
}
