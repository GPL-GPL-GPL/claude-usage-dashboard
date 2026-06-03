import { app, BrowserWindow, shell } from 'electron'
import { appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getLogger, logError } from './logger'
import { registerIpc } from './ipc'
import { pushSnapshot } from './snapshot'

// Boot trace — writes to %TEMP%\ai-coding-usage-boot.log before Electron's
// own paths are available, so a silent crash leaves a fingerprint.
const BOOT_LOG = join(tmpdir(), 'ai-coding-usage-boot.log')
function bootLog(stage: string, extra?: string): void {
  try {
    appendFileSync(
      BOOT_LOG,
      `${new Date().toISOString()} pid=${process.pid} ${stage}${extra ? ' ' + extra : ''}\n`
    )
  } catch {
    // ignore
  }
}
bootLog('module-load', `argv=${process.argv.join('|')}`)

const log = (): ReturnType<typeof getLogger> => getLogger()

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#0d0f14',
    autoHideMenuBar: true,
    titleBarStyle: 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  win.on('ready-to-show', () => win.show())

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

// Headless mode: --push-snapshot runs the same pushSnapshot() the IPC
// handler uses, prints a single JSON line to stdout, and exits. Useful
// for cron/automation and for verifying the snapshot pipeline without
// driving the UI.
const HEADLESS_PUSH = process.argv.includes('--push-snapshot')

bootLog('whenReady-pending', HEADLESS_PUSH ? 'headless=push-snapshot' : '')
app
  .whenReady()
  .then(async () => {
    bootLog('whenReady-fired')
    if (HEADLESS_PUSH) {
      try {
        const result = await pushSnapshot()
        process.stdout.write(JSON.stringify({ ok: true, result }) + '\n')
        bootLog('headless-push-done')
        app.exit(0)
      } catch (err) {
        const message = (err as Error)?.message ?? String(err)
        process.stdout.write(
          JSON.stringify({ ok: false, error: message }) + '\n'
        )
        bootLog('headless-push-failed', message)
        app.exit(1)
      }
      return
    }
    try {
      log().info('app ready')
      registerIpc()
      bootLog('ipc-registered')
      createWindow()
      bootLog('window-created')

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow()
      })
    } catch (err) {
      bootLog('startup-error', String((err as Error)?.message ?? err))
      logError('fatal error during app startup', err)
      app.quit()
    }
  })
  .catch((err) => {
    bootLog('whenReady-rejected', String(err?.message ?? err))
  })

app.on('window-all-closed', () => {
  bootLog('window-all-closed')
  if (process.platform !== 'darwin') app.quit()
})

process.on('uncaughtException', (err) => {
  bootLog('uncaughtException', String(err?.message ?? err))
  logError('uncaughtException', err)
})
process.on('unhandledRejection', (reason) => {
  bootLog('unhandledRejection', String(reason))
  logError('unhandledRejection', reason)
})
