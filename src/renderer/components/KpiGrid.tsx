// Three-tier KPI grid.
//
// Tier 1 — Volume: raw counts. "What has happened."
// Tier 2 — Efficiency: first-derivative ratios. "How costly is each unit."
// Tier 3 — Trend: second-derivative changes. "Which direction are ratios moving."
//
// Each tier answers a progressively sharper question. Volume alone can
// mislead (big projects look expensive because they're big, not because
// they're inefficient); efficiency alone lacks scale context; trend
// alone can't tell you whether a move is material.

import type { UsageReport } from '@shared/types'
import { deriveReport, deriveBucket } from '@shared/derive'
import {
  formatUSD,
  formatTokens,
  formatInt,
  formatDelta,
  formatFraction,
  formatRatio,
  formatDuration
} from '../lib/format'
import { TIPS } from '../lib/tooltips'
import { HoverLabel, InfoTooltip } from './InfoTooltip'
import styles from './KpiGrid.module.css'

interface Props {
  report: UsageReport
}

interface Kpi {
  label: string
  value: string
  hint: string
  tone?: 'positive' | 'negative' | 'accent' | 'default'
  tipShort?: string
  tipBody?: string
}

function renderKpis(kpis: Kpi[]): JSX.Element {
  return (
    <div className={styles.grid}>
      {kpis.map((k) => (
        <div
          key={k.label}
          className={
            k.tone === 'accent' ? `${styles.kpi} ${styles.kpiAccent}` : styles.kpi
          }
        >
          <div className={styles.label}>
            {k.tipShort ? (
              <HoverLabel tip={k.tipShort}>{k.label}</HoverLabel>
            ) : (
              <span>{k.label}</span>
            )}
            {k.tipBody && <InfoTooltip title={k.label} body={k.tipBody} />}
          </div>
          <div
            className={
              k.tone === 'accent'
                ? `${styles.value} ${styles.accentValue}`
                : styles.value
            }
          >
            {k.value}
          </div>
          <div
            className={
              k.tone === 'positive'
                ? `${styles.hint} ${styles.hintPositive}`
                : k.tone === 'negative'
                  ? `${styles.hint} ${styles.hintNegative}`
                  : styles.hint
            }
          >
            {k.hint}
          </div>
        </div>
      ))}
    </div>
  )
}

export default function KpiGrid({ report }: Props): JSX.Element {
  const t = report.totals
  const d = deriveReport(report)
  const totalsD = deriveBucket(t)

  // --- Tier 1: Volume -------------------------------------------------------
  const volume: Kpi[] = [
    {
      label: 'Total cost',
      value: formatUSD(t.cost_usd),
      hint: `${t.days_active} active days · ${formatUSD(d.costPerDay)}/day avg`,
      tone: 'accent',
      tipShort: TIPS.cost_total.short,
      tipBody: TIPS.cost_total.body
    },
    {
      label: 'Total tokens',
      value: formatTokens(totalsD.total_tokens),
      hint: `${formatTokens(totalsD.fresh_tokens)} fresh · ${formatTokens(totalsD.context_tokens)} rehydrated`,
      tipShort: TIPS.tokens_total.short,
      tipBody: TIPS.tokens_total.body
    },
    {
      label: 'Sessions',
      value: formatInt(t.sessions),
      hint: `${formatInt(t.user_prompts)} user prompts`,
      tipShort: TIPS.sessions.short
    },
    {
      label: 'Total time',
      value: formatDuration(t.total_duration_sec),
      hint: `${formatInt(t.active_session_count)} timed sessions · wall-clock`,
      tipShort: TIPS.total_time.short,
      tipBody: TIPS.total_time.body
    },
    {
      label: 'Avg session length',
      value: formatDuration(d.durationAvgSec),
      hint: 'mean of session first→last message',
      tipShort: TIPS.avg_session_length.short,
      tipBody: TIPS.avg_session_length.body
    },
    {
      label: 'Projects',
      value: formatInt(report.projects.length),
      hint: `top project holds ${formatFraction(d.topProjectShare, 0)} of cost`,
      tipShort: TIPS.projects.short,
      tipBody: TIPS.projects.body
    },
    {
      label: 'Lines written',
      value: formatInt(t.lines_added),
      hint:
        t.lines_removed > 0
          ? `${formatInt(t.lines_removed)} removed · net ${formatInt(t.lines_added - t.lines_removed)}`
          : 'Edit / Write / MultiEdit / apply_patch',
      tipShort: TIPS.lines_written.short,
      tipBody: TIPS.lines_written.body
    }
  ]

  // --- Tier 2: Efficiency ---------------------------------------------------
  const efficiency: Kpi[] = [
    {
      label: 'Cost / prompt',
      value: formatUSD(d.costPerPrompt, 3),
      hint: 'what one user turn costs you',
      tipShort: TIPS.cost_per_prompt.short,
      tipBody: TIPS.cost_per_prompt.body
    },
    {
      label: 'Cost / output token',
      value: formatUSD(totalsD.cost_per_output_ktoken, 2) + '/K',
      hint: '$ per 1K tokens the model actually wrote',
      tipShort: TIPS.cost_per_output_ktoken.short,
      tipBody: TIPS.cost_per_output_ktoken.body
    },
    {
      label: 'Cache hit rate',
      value: formatFraction(totalsD.cache_hit_rate, 0),
      hint: totalsD.cache_hit_rate >= 0.85 ? 'saturated — good' : 'headroom to improve',
      tone: totalsD.cache_hit_rate >= 0.85 ? 'positive' : 'default',
      tipShort: TIPS.cache_hit_rate.short,
      tipBody: TIPS.cache_hit_rate.body
    },
    {
      label: 'Cache ROI',
      value: formatRatio(totalsD.cache_roi, 1),
      hint:
        totalsD.cache_roi >= 4
          ? 'each write amortized well'
          : totalsD.cache_roi >= 1
            ? 'paying off but thin'
            : 'cache writes not recouped',
      tone:
        totalsD.cache_roi >= 4 ? 'positive' : totalsD.cache_roi >= 1 ? 'default' : 'negative',
      tipShort: TIPS.cache_roi.short,
      tipBody: TIPS.cache_roi.body
    },
    {
      label: 'Prompts / session',
      value: d.promptsPerSession.toFixed(1),
      hint: `${d.messagesPerPrompt.toFixed(1)} model msgs per prompt`,
      tipShort: TIPS.prompts_per_session.short,
      tipBody: TIPS.prompts_per_session.body
    },
    {
      label: 'Fresh-work share',
      value: formatFraction(totalsD.fresh_share, 1),
      hint: `${formatFraction(1 - totalsD.fresh_share, 1)} is cache/rehydration`,
      tipShort: TIPS.fresh_work_share.short,
      tipBody: TIPS.fresh_work_share.body
    }
  ]

  // --- Tier 3: Trend (second derivative) -----------------------------------
  const wow = d.wow
  const trend: Kpi[] = [
    {
      label: 'Cost — last 7d',
      value: formatUSD(wow.last.cost_usd),
      hint:
        wow.prior.cost_usd > 0
          ? `${formatDelta(wow.costDelta, 0)} vs prior 7d`
          : 'no prior week',
      tone:
        wow.prior.cost_usd > 0
          ? wow.costDelta > 0.1
            ? 'negative'
            : wow.costDelta < -0.1
              ? 'positive'
              : 'default'
          : 'default',
      tipShort: TIPS.wow_cost.short,
      tipBody: TIPS.wow_cost.body
    },
    {
      label: 'Prompts — last 7d',
      value: formatInt(wow.last.user_prompts),
      hint:
        wow.prior.user_prompts > 0
          ? `${formatDelta(wow.promptDelta, 0)} vs prior 7d`
          : 'no prior week',
      tipShort: TIPS.wow_prompts.short
    },
    {
      label: 'Cost/prompt — last 7d',
      value: formatUSD(
        wow.last.user_prompts > 0 ? wow.last.cost_usd / wow.last.user_prompts : 0,
        3
      ),
      hint:
        wow.prior.user_prompts > 0
          ? `${formatDelta(wow.costPerPromptDelta, 0)} vs prior 7d`
          : 'no prior week',
      tone:
        wow.prior.user_prompts > 0
          ? wow.costPerPromptDelta > 0.1
            ? 'negative'
            : wow.costPerPromptDelta < -0.1
              ? 'positive'
              : 'default'
          : 'default',
      tipShort: TIPS.wow_cost_per_prompt.short,
      tipBody: TIPS.wow_cost_per_prompt.body
    },
    {
      label: 'Cache ROI — last 7d',
      value: formatRatio(deriveBucket(wow.last).cache_roi, 1),
      hint:
        wow.prior.cache_write_tokens > 0
          ? `${formatDelta(wow.cacheRoiDelta, 0)} vs prior 7d`
          : 'no prior week',
      tone:
        wow.prior.cache_write_tokens > 0
          ? wow.cacheRoiDelta > 0.1
            ? 'positive'
            : wow.cacheRoiDelta < -0.1
              ? 'negative'
              : 'default'
          : 'default',
      tipShort: TIPS.wow_cache_roi.short,
      tipBody: TIPS.wow_cache_roi.body
    }
  ]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className={styles.tier}>
        <div className={styles.tierLabel}>
          <span className={styles.tierTitle}>Volume</span>
          <span className={styles.tierHint}>raw counts — what has happened</span>
        </div>
        {renderKpis(volume)}
      </div>
      <div className={styles.tier}>
        <div className={styles.tierLabel}>
          <span className={styles.tierTitle}>Efficiency</span>
          <span className={styles.tierHint}>
            first derivative — what each unit costs you
          </span>
        </div>
        {renderKpis(efficiency)}
      </div>
      <div className={styles.tier}>
        <div className={styles.tierLabel}>
          <span className={styles.tierTitle}>Trend</span>
          <span className={styles.tierHint}>
            second derivative — which direction the ratios are moving
          </span>
        </div>
        {renderKpis(trend)}
      </div>
    </div>
  )
}
