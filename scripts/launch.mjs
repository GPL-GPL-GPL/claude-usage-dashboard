// Tiny launcher that spawns electron-vite / electron-builder with
// ELECTRON_RUN_AS_NODE deleted from the environment. Some dev shells
// leave that var set, which forces Electron to behave as plain Node
// and breaks the main process entry. cross-env can only set values,
// not unset them, so we use this wrapper instead.
//
// Usage:
//   node scripts/launch.mjs <command> [args...]

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args.length === 0) {
  console.error('launch.mjs: no command provided')
  process.exit(2)
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE

const [cmd, ...rest] = args

const binDir = join(process.cwd(), 'node_modules', '.bin')
const isWin = process.platform === 'win32'
const candidates = isWin
  ? [join(binDir, `${cmd}.cmd`), join(binDir, `${cmd}.exe`), join(binDir, cmd)]
  : [join(binDir, cmd)]
const resolved = candidates.find((p) => existsSync(p)) ?? cmd

const child = spawn(resolved, rest, {
  env,
  stdio: 'inherit',
  shell: isWin && resolved.endsWith('.cmd')
})

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal)
  } else {
    process.exit(code ?? 1)
  }
})
