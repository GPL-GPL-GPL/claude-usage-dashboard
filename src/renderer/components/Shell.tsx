import { useMemo } from 'react'
import { useAppStore, type ViewKey } from '../state/store'
import { formatUSD, formatRelative } from '../lib/format'
import Overview from './Overview'
import EconomicsView from './EconomicsView'
import ActivityView from './ActivityView'
import ProjectsView from './ProjectsView'
import SessionsView from './SessionsView'
import ModelsView from './ModelsView'
import styles from './Shell.module.css'

interface NavEntry {
  key: ViewKey
  label: string
  count: (report: NonNullable<ReturnType<typeof useAppStore.getState>['report']>) => number
}

const NAV: NavEntry[] = [
  { key: 'overview', label: 'Overview', count: (r) => r.totals.messages },
  { key: 'economics', label: 'Economics', count: (r) => Math.round(r.totals.cost_usd) },
  { key: 'activity', label: 'Activity', count: (r) => r.totals.user_prompts },
  { key: 'projects', label: 'Projects', count: (r) => r.projects.length },
  { key: 'sessions', label: 'Sessions', count: (r) => r.sessions.length },
  { key: 'models', label: 'Models', count: (r) => r.models.length }
]

export default function Shell(): JSX.Element {
  const report = useAppStore((s) => s.report)
  const loading = useAppStore((s) => s.loading)
  const error = useAppStore((s) => s.error)
  const view = useAppStore((s) => s.view)
  const setView = useAppStore((s) => s.setView)
  const refresh = useAppStore((s) => s.refresh)

  const totalCost = report?.totals.cost_usd ?? 0
  const generated = report?.generated_at ?? null

  const body = useMemo(() => {
    if (error) {
      return <div className={styles.errorBanner}>Failed to load: {error}</div>
    }
    if (!report) {
      return <div className={styles.loadingBanner}>Scanning session files…</div>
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
      case 'overview':
      default:
        return <Overview report={report} />
    }
  }, [view, report, error])

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.brand}>
          <div className={styles.brandMark}>CU</div>
          <div className={styles.brandText}>Claude Usage</div>
          <div className={styles.brandDivider} />
          <div className={styles.brandSub}>local · read-only</div>
        </div>
        <div className={styles.spacer} />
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
          onClick={() => window.api.usage.openClaudeDir()}
          title="Open ~/.claude in Explorer"
        >
          Open Data Dir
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
            const count = report ? entry.count(report) : 0
            return (
              <button
                key={entry.key}
                className={
                  isActive ? `${styles.navItem} ${styles.navItemActive}` : styles.navItem
                }
                onClick={() => setView(entry.key)}
              >
                <span className={styles.navItemLabel}>{entry.label}</span>
                <span className={styles.navItemCount}>{count.toLocaleString()}</span>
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
