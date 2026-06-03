import { ipcMain, shell } from 'electron'
import type {
  AggregateReport,
  AssessmentProvider,
  InsightsReport,
  ProviderAvailability,
  PushSnapshotResult,
  SourceFilter,
  SourcedReport
} from '@shared/types'
import { parseAllSessions, getClaudeDir, getCodexDir } from './usage-parser'
import { generateInsights, checkAvailability } from './insights'
import { loadAggregate, pushSnapshot } from './snapshot'
import { getLogger, logError } from './logger'

// Central registration of every IPC channel the preload bridge exposes.

export function registerIpc(): void {
  const log = getLogger()

  ipcMain.handle('usage:load', async (): Promise<SourcedReport> => {
    try {
      return await parseAllSessions()
    } catch (err) {
      logError('ipc usage:load failed', err)
      throw new Error((err as Error).message ?? 'failed to parse sessions')
    }
  })

  ipcMain.handle('usage:openClaudeDir', async (): Promise<void> => {
    try {
      await shell.openPath(getClaudeDir())
    } catch (err) {
      logError('ipc usage:openClaudeDir failed', err)
    }
  })

  ipcMain.handle('usage:openCodexDir', async (): Promise<void> => {
    try {
      await shell.openPath(getCodexDir())
    } catch (err) {
      logError('ipc usage:openCodexDir failed', err)
    }
  })

  ipcMain.handle(
    'insights:generate',
    async (
      _e,
      source: SourceFilter,
      provider: AssessmentProvider
    ): Promise<InsightsReport> => {
      try {
        const sourced = await parseAllSessions()
        const report =
          source === 'all' ? sourced.all
          : source === 'claude' ? sourced.claude
          : sourced.codex
        return await generateInsights(report, source, provider)
      } catch (err) {
        logError('ipc insights:generate failed', err)
        throw new Error(
          (err as Error).message ?? 'failed to generate insights'
        )
      }
    }
  )

  ipcMain.handle(
    'insights:availability',
    async (): Promise<ProviderAvailability> => {
      try {
        return await checkAvailability()
      } catch (err) {
        logError('ipc insights:availability failed', err)
        return { claude: false, codex: false }
      }
    }
  )

  ipcMain.handle('snapshot:push', async (): Promise<PushSnapshotResult> => {
    try {
      return await pushSnapshot()
    } catch (err) {
      logError('ipc snapshot:push failed', err)
      throw new Error((err as Error).message ?? 'snapshot push failed')
    }
  })

  ipcMain.handle('snapshot:loadAggregate', async (): Promise<AggregateReport> => {
    try {
      return await loadAggregate()
    } catch (err) {
      logError('ipc snapshot:loadAggregate failed', err)
      throw new Error((err as Error).message ?? 'snapshot aggregate failed')
    }
  })

  ipcMain.on('log:error', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.error({ ...(meta ?? {}), source: 'renderer' }, msg)
  })
  ipcMain.on('log:info', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.info({ ...(meta ?? {}), source: 'renderer' }, msg)
  })

  log.info('ipc: handlers registered')
}
