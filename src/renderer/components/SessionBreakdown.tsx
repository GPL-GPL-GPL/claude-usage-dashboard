// Rich hover content for a single session: where its dollars went,
// broken into the same four classes the Economics tab shows (output,
// fresh input, cache write, cache read), plus a one-line diagnostic
// about whether the session's spending pattern looks efficient.
//
// Shown as the hover card on the Cost cell in SessionsView.

import type { SessionBucket } from '@shared/types'
import { deriveBucket } from '@shared/derive'
import { formatUSD, formatFraction, formatRatio } from '../lib/format'
import styles from './SessionBreakdown.module.css'

interface Props {
  session: SessionBucket
}

type SegmentName = 'Output' | 'Fresh input' | 'Cache write' | 'Cache read'

const COLORS: Record<SegmentName, string> = {
  Output: 'var(--color-chart-1)',
  'Fresh input': 'var(--color-chart-2)',
  'Cache write': 'var(--color-chart-3)',
  'Cache read': 'var(--color-chart-4)'
}

interface Segment {
  name: SegmentName
  cost: number
  share: number
  note: string
}

interface Insight {
  text: string
  tone: 'good' | 'warn' | 'neutral'
}

function diagnose(
  session: SessionBucket,
  d: ReturnType<typeof deriveBucket>
): Insight | null {
  if (session.cost_usd < 0.01) return null

  // Cache writes well in excess of reads = paid the premium, didn't amortize.
  if (
    session.cache_write_tokens > session.cache_read_tokens * 1.5 &&
    session.cache_write_tokens > 10_000
  ) {
    return {
      text: 'Cache writes outpaced reads — session ended before the cache paid off.',
      tone: 'warn'
    }
  }

  // Output-heavy = money went to actual answers.
  if (d.output_share_of_cost > 0.5) {
    return {
      text: 'Output-heavy — most spend went into actual answers.',
      tone: 'good'
    }
  }

  // Cache-read dominant = long, cached session running efficiently.
  if (d.cache_read_share_of_cost > 0.5 && d.cache_roi >= 3) {
    return {
      text: 'Cache is amortizing well — context re-reads are doing the work.',
      tone: 'good'
    }
  }

  // Input share large = sending lots of fresh context each turn.
  if (d.input_share_of_cost > 0.4) {
    return {
      text: 'Input-heavy — large prompts or lots of fresh context each turn.',
      tone: 'neutral'
    }
  }

  return null
}

export default function SessionBreakdown({ session }: Props): JSX.Element {
  const d = deriveBucket(session)

  const segments: Segment[] = [
    {
      name: 'Output',
      cost: session.cost_output,
      share: d.output_share_of_cost,
      note: 'what Claude wrote back'
    },
    {
      name: 'Fresh input',
      cost: session.cost_input,
      share: d.input_share_of_cost,
      note: 'new prompts you sent'
    },
    {
      name: 'Cache write',
      cost: session.cost_cache_write,
      share: d.cache_write_share_of_cost,
      note: 'saved for re-reading'
    },
    {
      name: 'Cache read',
      cost: session.cost_cache_read,
      share: d.cache_read_share_of_cost,
      note: 're-read from cache'
    }
  ]

  const insight = diagnose(session, d)
  const cpp =
    session.user_prompts > 0 ? session.cost_usd / session.user_prompts : 0

  const insightClass =
    insight?.tone === 'good'
      ? styles.insightGood
      : insight?.tone === 'warn'
        ? styles.insightWarn
        : styles.insightNeutral

  return (
    <div className={styles.wrap}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <span className={styles.label}>Session cost</span>
          <span className={styles.total}>{formatUSD(session.cost_usd)}</span>
        </div>
        <div className={styles.meta}>
          <div className={styles.metaItem}>
            <span className={styles.metaKey}>$/prompt</span>
            <span className={styles.metaVal}>
              {session.user_prompts > 0 ? formatUSD(cpp, 3) : '—'}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaKey}>Prompts</span>
            <span className={styles.metaVal}>{session.user_prompts}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaKey}>Cache hit</span>
            <span className={styles.metaVal}>
              {formatFraction(d.cache_hit_rate, 0)}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaKey}>Cache ROI</span>
            <span className={styles.metaVal}>{formatRatio(d.cache_roi, 1)}</span>
          </div>
        </div>
      </div>

      <div className={styles.bar}>
        {segments.map((s) =>
          s.share > 0 ? (
            <div
              key={s.name}
              className={styles.barSeg}
              style={{ width: `${s.share * 100}%`, background: COLORS[s.name] }}
              title={`${s.name} · ${formatFraction(s.share, 0)}`}
            />
          ) : null
        )}
      </div>

      <div className={styles.legend}>
        {segments.map((s) => (
          <div key={s.name} className={styles.legendCard}>
            <div className={styles.legendTop}>
              <span
                className={styles.swatch}
                style={{ background: COLORS[s.name] }}
              />
              <span className={styles.legendName}>{s.name}</span>
              <span className={styles.legendShare}>
                {formatFraction(s.share, 0)}
              </span>
            </div>
            <div className={styles.legendCost}>
              {formatUSD(s.cost, s.cost > 0 && s.cost < 0.1 ? 3 : 2)}
            </div>
            <div className={styles.legendNote}>{s.note}</div>
          </div>
        ))}
      </div>

      {insight && (
        <div className={`${styles.insight} ${insightClass}`}>{insight.text}</div>
      )}
    </div>
  )
}
