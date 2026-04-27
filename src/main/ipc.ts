import { ipcMain, shell } from 'electron'
import type { SourcedReport } from '@shared/types'
import { parseAllSessions, getClaudeDir, getCodexDir } from './usage-parser'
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

  ipcMain.on('log:error', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.error({ ...(meta ?? {}), source: 'renderer' }, msg)
  })
  ipcMain.on('log:info', (_e, msg: string, meta?: Record<string, unknown>) => {
    log.info({ ...(meta ?? {}), source: 'renderer' }, msg)
  })

  log.info('ipc: handlers registered')
}
