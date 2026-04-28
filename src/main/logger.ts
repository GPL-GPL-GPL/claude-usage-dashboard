import { app } from 'electron'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

// Minimal JSONL file logger. Writes to userData/logs/app.log. Pino was
// previously used here, but in packaged Electron windows it triggered
// EPIPE-on-stdout cascades that bounced the main process before
// `whenReady` could fire. The full pino API surface isn't needed — the
// app only ever calls .info / .warn / .error with a single object + msg.

// Pino-shaped overloads: either info('msg') or info({meta}, 'msg').
interface MinimalLogger {
  info(metaOrMsg: Record<string, unknown> | string, msg?: string): void
  warn(metaOrMsg: Record<string, unknown> | string, msg?: string): void
  error(metaOrMsg: Record<string, unknown> | string, msg?: string): void
}

let loggerInstance: MinimalLogger | null = null
let logFilePath: string | null = null

function ensureLogFile(): string {
  if (logFilePath) return logFilePath
  const logsDir = join(app.getPath('userData'), 'logs')
  if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true })
  logFilePath = join(logsDir, 'app.log')
  return logFilePath
}

function write(
  level: number,
  metaOrMsg: Record<string, unknown> | string,
  msg?: string
): void {
  try {
    const meta = typeof metaOrMsg === 'string' ? {} : metaOrMsg
    const finalMsg = typeof metaOrMsg === 'string' ? metaOrMsg : msg
    const line =
      JSON.stringify({
        level,
        time: new Date().toISOString(),
        pid: process.pid,
        app: 'claude-usage-dashboard',
        ...meta,
        ...(finalMsg ? { msg: finalMsg } : {})
      }) + '\n'
    appendFileSync(ensureLogFile(), line)
  } catch {
    // Logging must never crash the app.
  }
}

export function getLogger(): MinimalLogger {
  if (loggerInstance) return loggerInstance
  loggerInstance = {
    info: (m, s) => write(30, m, s),
    warn: (m, s) => write(40, m, s),
    error: (m, s) => write(50, m, s)
  }
  return loggerInstance
}

export function logError(msg: string, err: unknown, meta: Record<string, unknown> = {}): void {
  const errorMeta =
    err instanceof Error
      ? { err: { message: err.message, stack: err.stack, name: err.name } }
      : { err }
  getLogger().error({ ...meta, ...errorMeta }, msg)
}
