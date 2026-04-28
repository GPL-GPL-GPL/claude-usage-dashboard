import { ipcMain, shell } from 'electron'
import type {
  AssessmentProvider,
  InsightsReport,
  ProviderAvailability,
  SourceFilter,
  SourcedReport
} from '@shared/types'
import { parseAllSessions, getClaudeDir, getCodexDir } from './usage-parser'
import { generateInsights, checkAvailability } from './insights'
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

  ipcMain.on('log:error', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.error({ ...(meta ?? {}), source: 'renderer' }, msg)
  })
  ipcMain.on('log:info', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.info({ ...(meta ?? {}), source: 'renderer' }, msg)
  })

  log.info('ipc: handlers registered')
}
