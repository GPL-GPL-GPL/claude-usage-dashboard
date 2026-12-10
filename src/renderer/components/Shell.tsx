import { useMemo } from 'react'
import {
  useAppStore,
  useActiveReport,
  useActiveSourcedReport,
  type ViewKey,
  type SourceFilter,
  type DescriptionsLevel,
  type Scope
} from '../state/store'
import { formatUSD, formatRelative } from '../lib/format'
import Overview from './Overview'
import EconomicsView from './EconomicsView'
import ActivityView from './ActivityView'
import ProjectsView from './ProjectsView'
import SessionsView from './SessionsView'
import ModelsView from './ModelsView'
import HabitsView from './HabitsView'
import SegmentedToggle, { type SegmentedOption } from './SegmentedToggle'
import styles from './Shell.module.css'

interface NavEntry {
  key: ViewKey
  label: string
  // Sidebar count next to each entry. Habits doesn't have a stat-style
  // count; we surface the number of insights from the active scope instead
  // (handled inline below since it depends on store state, not the report).
  count: (report: NonNullable<ReturnType<typeof useActiveReport>>) => number
}

const NAV: NavEntry[] = [
  { key: 'overview', label: 'Overview', count: (r) => r.totals.messages },
  { key: 'economics', label: 'Economics', count: (r) => Math.round(r.totals.cost_usd) },
  { key: 'activity', label: 'Activity', count: (r) => r.totals.user_prompts },
  { key: 'projects', label: 'Projects', count: (r) => r.projects.length },
  { key: 'sessions', label: 'Sessions', count: (r) => r.sessions.length },
  { key: 'models', label: 'Models', count: (r) => r.models.length },
  { key: 'habits', label: 'Habits', count: () => 0 }
]

const SOURCES: ReadonlyArray<SegmentedOption<SourceFilter>> = [
  { key: 'all', label: 'All' },
  { key: 'claude', label: 'Claude' },
  { key: 'codex', label: 'Codex' }
]

const SCOPES: ReadonlyArray<SegmentedOption<Scope>> = [
  { key: 'local', label: 'This machine', title: 'Live stats parsed from ~/.claude and ~/.codex' },
  {
    key: 'all-machines',
    label: 'All machines',
    title: 'Sum of every snapshot file in the snapshot repository'
  }
]

const DESCRIPTION_LEVELS: ReadonlyArray<SegmentedOption<DescriptionsLevel>> = [
  { key: 'normal', label: 'Normal', title: 'Hover for tips, click (i) for full text' },
  { key: 'advanced', label: 'Advanced', title: 'Show "how to read this" prose inline' },
  { key: 'none', label: 'None', title: 'Hide all explanatory chrome' }
]

export default function Shell(): JSX.Element {
  const sourcedReport = useActiveSourcedReport()
  const loading = useAppStore((s) => s.loading)
  const error = useAppStore((s) => s.error)
  const view = useAppStore((s) => s.view)
  const source = useAppStore((s) => s.source)
  const scope = useAppStore((s) => s.scope)
  const descriptions = useAppStore((s) => s.descriptions)
  const setView = useAppStore((s) => s.setView)
  const setSource = useAppStore((s) => s.setSource)
  const setScope = useAppStore((s) => s.setScope)
  const setDescriptions = useAppStore((s) => s.setDescriptions)
  const refresh = useAppStore((s) => s.refresh)
  const pushSnapshot = useAppStore((s) => s.pushSnapshot)
  const snapshotState = useAppStore((s) => s.snapshot)
  const aggregateLoading = snapshotState.loadingAggregate
  const aggregateError = snapshotState.aggregateError
  const machineCount = snapshotState.aggregate?.machine_count ?? 0
  const repoRoot = snapshotState.aggregate?.repo_root ?? null
  const lastPush = snapshotState.lastPush
  const pushing = snapshotState.pushing
  const pushError = snapshotState.pushError

  const report = useActiveReport()
  const totalCost = report?.totals.cost_usd ?? 0
  const generated = report?.generated_at ?? null
  const claudeCost = sourcedReport?.claude.totals.cost_usd ?? 0
  const codexCost = sourcedReport?.codex.totals.cost_usd ?? 0
  const insightCount = useAppStore(
    (s) =>
      s.insights.byScope[`${s.source}:${s.insights.provider}`]?.insights.length ??
      0
  )

  const aggregateUnavailable =
    scope === 'all-machines' && !aggregateLoading && repoRoot === null
  const aggregateEmpty =
    scope === 'all-machines' &&
    !aggregateLoading &&
    repoRoot !== null &&
    machineCount === 0

  const body = useMemo(() => {
    if (scope === 'all-machines' && aggregateError) {
      return (
        <div className={styles.errorBanner}>
          Aggregate load failed: {aggregateError}
        </div>
      )
    }
    if (aggregateUnavailable) {
      return (
        <div className={styles.errorBanner}>
          No snapshot repository. The All Machines view reads snapshot files
          from the <code>snapshots/</code> directory of a separate git checkout
          — set <code>CLAUDE_USAGE_SNAPSHOT_REPO</code> to the path of a
          repository you own (a private one), then restart the app.
        </div>
      )
    }
    if (aggregateEmpty) {
      return (
        <div className={styles.loadingBanner}>
          No snapshots in the snapshot repository yet. Click <strong>Snapshot &amp; Push</strong>
          {' '}to upload this machine's stats.
        </div>
      )
    }
    if (error) {
      return <div className={styles.errorBanner}>Failed to load: {error}</div>
    }
    if (!report) {
      return (
        <div className={styles.loadingBanner}>
          {scope === 'all-machines' ? 'Reading snapshots…' : 'Scanning session files…'}
        </div>
      )
    }
    switch (view) {
      case 'economics':
        return <EconomicsView report={report} />
      case 'activity':
        return <ActivityView report={report} />
      case 'projects':
        return <ProjectsView report={report} />
      case 'sessions':
        return <SessionsView report={report} />
      case 'models':
        return <ModelsView report={report} />
      case 'habits':
        return <HabitsView />
      case 'overview':
      default:
        return <Overview report={report} />
    }
  }, [
    view,
    report,
    error,
    scope,
    aggregateError,
    aggregateUnavailable,
    aggregateEmpty
  ])

  const pushTitle =
    pushError
      ? `Last push failed: ${pushError}`
      : lastPush
        ? lastPush.message
        : 'Write this machine\'s stats to snapshots/<hostname>.json and git push'

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <div className={styles.brandMark}>AI</div>
          <div className={styles.brandText}>AI Coding Usage</div>
          <div className={styles.brandDivider} />
          <div className={styles.brandSub}>
            {scope === 'all-machines'
              ? `all machines · ${machineCount} snapshot${machineCount === 1 ? '' : 's'}`
              : 'local · read-only'}
          </div>
        </div>

        <SegmentedToggle
          ariaLabel="Scope"
          active={scope}
          onChange={setScope}
          options={SCOPES}
        />

        <SegmentedToggle
          ariaLabel="Source filter"
          active={source}
          onChange={setSource}
          options={SOURCES.map((o) => ({
            ...o,
            disabled:
              o.key !== 'all' &&
              sourcedReport !== null &&
              sourcedReport[o.key].totals.messages === 0
          }))}
        />

        <div className={styles.toggleGroupLabel}>Descriptions</div>
        <SegmentedToggle
          ariaLabel="Descriptions verbosity"
          active={descriptions}
          onChange={setDescriptions}
          options={DESCRIPTION_LEVELS}
        />

        <div className={styles.spacer} />

        {sourcedReport && source === 'all' && (
          <div className={styles.sourceSplit}>
            <span>
              Claude <strong>{formatUSD(claudeCost)}</strong>
            </span>
            <span>·</span>
            <span>
              Codex <strong>{formatUSD(codexCost)}</strong>
            </span>
          </div>
        )}

        <div className={styles.meta}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Total</span>
            <span className={styles.metaValue}>{formatUSD(totalCost)}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Updated</span>
            <span className={styles.metaValue}>{formatRelative(generated)}</span>
          </div>
        </div>
        <button
          className={styles.topbarButton}
          onClick={() =>
            source === 'codex'
              ? window.api.usage.openCodexDir()
              : window.api.usage.openClaudeDir()
          }
          disabled={scope === 'all-machines'}
          title={
            scope === 'all-machines'
              ? 'No single data dir in All Machines scope'
              : source === 'codex'
                ? 'Open ~/.codex in Explorer'
                : 'Open ~/.claude in Explorer'
          }
        >
          Open Data Dir
        </button>
        <button
          className={styles.topbarButton}
          onClick={() => pushSnapshot()}
          disabled={pushing}
          title={pushTitle}
        >
          {pushing ? 'Pushing…' : 'Snapshot & Push'}
        </button>
        <button
          className={styles.topbarButton}
          onClick={() => refresh()}
          disabled={loading}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </header>

      <div className={styles.main}>
        <nav className={styles.sidebar}>
          <div className={styles.navSectionLabel}>Views</div>
          {NAV.map((entry) => {
            const isActive = view === entry.key
            const count =
              entry.key === 'habits'
                ? insightCount
                : report ? entry.count(report) : 0
            const display =
              entry.key === 'habits' && count === 0 ? '—' : count.toLocaleString()
            return (
              <button
                key={entry.key}
                className={
                  isActive ? `${styles.navItem} ${styles.navItemActive}` : styles.navItem
                }
                onClick={() => setView(entry.key)}
              >
                <span className={styles.navItemLabel}>{entry.label}</span>
                <span className={styles.navItemCount}>{display}</span>
              </button>
            )
          })}

          <div className={styles.sidebarFooter}>
            <div className={styles.sidebarFooterRow}>
              <span>Files</span>
              <span className={styles.sidebarFooterValue}>{report?.file_count ?? 0}</span>
            </div>
            <div className={styles.sidebarFooterRow}>
              <span>Parse</span>
              <span className={styles.sidebarFooterValue}>{report?.parse_ms ?? 0}ms</span>
            </div>
          </div>
        </nav>

        <main className={styles.content}>
          <div className={styles.contentInner}>{body}</div>
        </main>
      </div>
    </div>
  )
}
