import { contextBridge, ipcRenderer } from 'electron'
import type { Api, UsageReport } from '@shared/types'

// The only surface the renderer is allowed to touch from main.

const api: Api = {
  usage: {
    load: (): Promise<UsageReport> => ipcRenderer.invoke('usage:load'),
    openClaudeDir: (): Promise<void> => ipcRenderer.invoke('usage:openClaudeDir')
  },
  log: {
    error: (msg: string, meta?: Record<string, unknown>): void => {
      ipcRenderer.send('log:error', msg, meta)
    },
    info: (msg: string, meta?: Record<string, unknown>): void => {
      ipcRenderer.send('log:info', msg, meta)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
