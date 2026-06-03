import { contextBridge, ipcRenderer } from 'electron'
import type {
  AggregateReport,
  Api,
  AssessmentProvider,
  InsightsReport,
  ProviderAvailability,
  PushSnapshotResult,
  SourceFilter,
  SourcedReport
} from '@shared/types'

// The only surface the renderer is allowed to touch from main.

const api: Api = {
  usage: {
    load: (): Promise<SourcedReport> => ipcRenderer.invoke('usage:load'),
    openClaudeDir: (): Promise<void> => ipcRenderer.invoke('usage:openClaudeDir'),
    openCodexDir: (): Promise<void> => ipcRenderer.invoke('usage:openCodexDir')
  },
  insights: {
    generate: (
      source: SourceFilter,
      provider: AssessmentProvider
    ): Promise<InsightsReport> =>
      ipcRenderer.invoke('insights:generate', source, provider),
    availability: (): Promise<ProviderAvailability> =>
      ipcRenderer.invoke('insights:availability')
  },
  snapshot: {
    push: (): Promise<PushSnapshotResult> => ipcRenderer.invoke('snapshot:push'),
    loadAggregate: (): Promise<AggregateReport> =>
      ipcRenderer.invoke('snapshot:loadAggregate')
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
