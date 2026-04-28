import { useEffect } from 'react'
import type {
  AssessmentProvider,
  InsightsReport,
  InsightSeverity
} from '@shared/types'
import { useActiveInsight, useAppStore } from '../state/store'
import { formatRelative } from '../lib/format'
import SegmentedToggle, { type SegmentedOption } from './SegmentedToggle'
import styles from './HabitsView.module.css'

const SEVERITY_LABEL: Record<InsightSeverity, string> = {
  good: 'GOOD',
  watch: 'WATCH',
  concerning: 'CONCERNING'
}

const SEVERITY_BORDER: Record<InsightSeverity, string> = {
  good: styles.insightGood,
  watch: styles.insightWatch,
  concerning: styles.insightConcerning
}

const SEVERITY_TAG: Record<InsightSeverity, string> = {
  good: styles.tagGood,
  watch: styles.tagWatch,
  concerning: styles.tagConcerning
}

const PROVIDER_OPTIONS: ReadonlyArray<SegmentedOption<AssessmentProvider>> = [
  { key: 'claude', label: 'Claude' },
  { key: 'codex', label: 'Codex' }
]

export default function HabitsView(): JSX.Element {
  const source = useAppStore((s) => s.source)
  const insightsState = useAppStore((s) => s.insights)
  const generate = useAppStore((s) => s.generateInsights)
  const checkAvailability = useAppStore((s) => s.checkAvailability)
  const setProvider = useAppStore((s) => s.setProvider)
  const current = useActiveInsight()

  useEffect(() => {
    void checkAvailability()
  }, [checkAvailability])

  const provider = insightsState.provider
  const availability = insightsState.availability
  const loading = insightsState.loading
  const error = insightsState.error

  const sourceLabel =
    source === 'all' ? 'all sources'
    : source === 'claude' ? 'Claude only'
    : 'Codex only'

  const providerLabel = provider === 'claude' ? 'Claude' : 'Codex'
  const cliCommand =
    provider === 'claude' ? 'claude login' : 'codex login'

  const providerOptions = PROVIDER_OPTIONS.map((o) => ({
    ...o,
    disabled: availability !== null && availability[o.key] === false
  }))

  const noProviders =
    availability !== null &&
    availability.claude === false &&
    availability.codex === false

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <div className={styles.intro}>
        <div className={styles.introHead}>
          <h1 className={styles.introTitle}>Habits</h1>
          <div className={styles.controls}>
            <SegmentedToggle
              ariaLabel="Assessment provider"
              active={provider}
              onChange={setProvider}
              options={providerOptions}
              size="small"
            />
            <button
              className={styles.generateButton}
              disabled={loading || noProviders}
              onClick={() => void generate(source, provider)}
            >
              {loading
                ? 'Assessing…'
                : current
                  ? `Regenerate (${providerLabel} · ${sourceLabel})`
                  : `Assess (${providerLabel} · ${sourceLabel})`}
            </button>
          </div>
        </div>
        <p className={styles.introBody}>
          Stats describe what happened. This view asks the model to read
          those stats and tell you what they say about your habits — what's
          healthy, what's drifting, what's worth changing. Assessment runs
          locally against whichever CLI you pick (Claude or Codex), using
          your existing subscription auth — no API key required. Results
          are cached per (source, provider) pair within this session.
        </p>
      </div>

      {noProviders && (
        <div className={styles.warning}>
          <strong>No CLIs available.</strong> Neither <code>claude</code> nor{' '}
          <code>codex</code> was found on PATH. Install at least one and
          authenticate (<code>claude login</code> or <code>codex login</code>),
          then refresh.
        </div>
      )}

      {availability !== null && availability[provider] === false && !noProviders && (
        <div className={styles.warning}>
          <strong>{providerLabel} CLI not available.</strong> Either it isn't
          installed or it's not on PATH. Switch to the other provider, or
          install it and run <code>{cliCommand}</code>.
        </div>
      )}

      {error && (
        <div className={styles.error}>
          <strong>Assessment failed.</strong> {error}
        </div>
      )}

      {loading && !current && (
        <div className={styles.thinking}>
          <span className={styles.spinner} />
          <div>
            Reading your usage with {providerLabel}. This typically takes
            30–90 seconds. The CLI is running in print mode in the background.
          </div>
        </div>
      )}

      {current && <Results report={current} />}

      {!current && !loading && !noProviders && !error && (
        <div className={styles.empty}>
          No assessment yet for {providerLabel} · {sourceLabel}. Click{' '}
          <strong>Assess</strong> to generate one. Switching either toggle
          shows that combination's assessment if you've already run it.
        </div>
      )}
    </div>
  )
}

function Results({ report }: { report: InsightsReport }): JSX.Element {
  const providerLabel = report.provider === 'claude' ? 'Claude' : 'Codex'
  const elapsedSeconds = Math.round(report.elapsed_ms / 1000)

  return (
    <>
      <div className={styles.summary}>
        <span className={styles.summaryLabel}>Overall read</span>
        {report.summary}
      </div>

      <div className={styles.meta}>
        <span className={styles.metaItem}>
          <span className={styles.metaLabel}>Generated</span>
          <span className={styles.metaValue}>
            {formatRelative(report.generated_at)}
          </span>
        </span>
        <span className={styles.metaItem}>
          <span className={styles.metaLabel}>Provider</span>
          <span className={styles.metaValue}>{providerLabel}</span>
        </span>
        {report.model && (
          <span className={styles.metaItem}>
            <span className={styles.metaLabel}>Model</span>
            <span className={styles.metaValue}>{report.model}</span>
          </span>
        )}
        <span className={styles.metaItem}>
          <span className={styles.metaLabel}>Elapsed</span>
          <span className={styles.metaValue}>{elapsedSeconds}s</span>
        </span>
      </div>

      <div className={styles.grid}>
        {report.insights.map((insight, i) => (
          <article
            key={i}
            className={`${styles.insight} ${SEVERITY_BORDER[insight.severity]}`}
          >
            <header className={styles.insightHeader}>
              <h3 className={styles.insightTitle}>{insight.title}</h3>
              <div className={styles.tags}>
                <span className={`${styles.tag} ${SEVERITY_TAG[insight.severity]}`}>
                  {SEVERITY_LABEL[insight.severity]}
                </span>
                <span className={styles.tag}>{insight.category}</span>
              </div>
            </header>
            <p className={styles.finding}>{insight.finding}</p>
            <p className={styles.explanation}>{insight.explanation}</p>
            {insight.evidence.length > 0 && (
              <ul className={styles.evidence}>
                {insight.evidence.map((e, j) => (
                  <li key={j} className={styles.evidenceItem}>
                    {e}
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>
    </>
  )
}
