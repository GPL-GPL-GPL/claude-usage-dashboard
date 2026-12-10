// Snapshot service (main process). Three jobs:
//   1. Find the snapshot repository: a separate git checkout named by
//      CLAUDE_USAGE_SNAPSHOT_REPO. All snapshot reads/writes live in
//      <repoRoot>/snapshots/. Snapshots hold real project paths, session
//      times and spend, so they never go into the app's own checkout.
//   2. `pushSnapshot()` — generate fresh usage, write this machine's
//      snapshot file, commit + push.
//   3. `loadAggregate()` — read all snapshot files and fold them into a
//      single SourcedReport via aggregateSnapshots().
//
// All git operations shell out to the `git` CLI. No spawned editor flags;
// commits use -m so nothing can ask for input. If the user's git isn't
// configured (no user.email, no push permissions) we surface stderr.

import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, platform } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { SourcedReport } from '@shared/types'
import {
  aggregateSnapshots,
  sanitizeMachineId,
  SNAPSHOT_SCHEMA_VERSION,
  type Snapshot
} from '@shared/snapshot'
import { parseAllSessions } from './usage-parser'
import { getLogger, logError } from './logger'

const exec = promisify(execFile)

const SNAPSHOTS_DIR_NAME = 'snapshots'

export interface PushResult {
  machine_id: string
  hostname: string
  snapshot_path: string         // relative to repo root
  committed: boolean
  pushed: boolean
  message: string               // human-readable summary of what happened
}

export interface AggregateResult {
  report: SourcedReport
  machine_count: number
  machines: Array<{ machine_id: string; hostname: string; snapshot_at: string }>
  repo_root: string | null      // null if no repo found (renderer shows guidance)
}

// ----- repo discovery -------------------------------------------------------

// The snapshot repository is a git checkout the user owns, normally a private
// one, named by this variable as an absolute path. Unset, or not a git
// checkout, means the feature is off: we return null and the renderer says
// how to turn it on. The app's own checkout is never used, so running from a
// clone of a public repository cannot publish usage data.
export const SNAPSHOT_REPO_ENV = 'CLAUDE_USAGE_SNAPSHOT_REPO'

function findRepoRoot(): string | null {
  const configured = process.env[SNAPSHOT_REPO_ENV]?.trim()
  if (!configured) return null
  const dir = resolve(configured)
  return existsSync(join(dir, '.git')) ? dir : null
}

function snapshotsDir(repoRoot: string): string {
  return join(repoRoot, SNAPSHOTS_DIR_NAME)
}

// ----- machine id -----------------------------------------------------------

function machineId(): { machine_id: string; hostname: string } {
  const raw = hostname()
  return { machine_id: sanitizeMachineId(raw), hostname: raw }
}

// ----- snapshot read / aggregate -------------------------------------------

function readSnapshotsFromRepo(repoRoot: string): Snapshot[] {
  const dir = snapshotsDir(repoRoot)
  if (!existsSync(dir)) return []
  const out: Snapshot[] = []
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue
    const full = join(dir, entry)
    try {
      const raw = readFileSync(full, 'utf8')
      const parsed = JSON.parse(raw) as Snapshot
      // Forward-compat: future schemas might add fields, but unknown
      // *higher* schema_versions might omit fields we need. Reject those
      // explicitly so a partially-merged report can't silently truncate.
      if (parsed.schema_version > SNAPSHOT_SCHEMA_VERSION) {
        getLogger().warn(
          { file: entry, version: parsed.schema_version },
          'snapshot: skipping newer schema_version'
        )
        continue
      }
      out.push(parsed)
    } catch (err) {
      logError(`snapshot: failed to parse ${entry}`, err)
    }
  }
  return out
}

export async function loadAggregate(): Promise<AggregateResult> {
  const repoRoot = findRepoRoot()
  if (!repoRoot) {
    return {
      report: aggregateSnapshots([]),
      machine_count: 0,
      machines: [],
      repo_root: null
    }
  }
  const snapshots = readSnapshotsFromRepo(repoRoot)
  return {
    report: aggregateSnapshots(snapshots),
    machine_count: snapshots.length,
    machines: snapshots.map((s) => ({
      machine_id: s.machine_id,
      hostname: s.hostname,
      snapshot_at: s.snapshot_at
    })),
    repo_root: repoRoot
  }
}

// ----- snapshot write + push -----------------------------------------------

async function git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  try {
    return await exec('git', args, { cwd, maxBuffer: 50 * 1024 * 1024 })
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    const msg = (e.stderr || e.stdout || e.message || '').trim()
    throw new Error(`git ${args.join(' ')} failed: ${msg}`)
  }
}

async function currentBranch(repoRoot: string): Promise<string> {
  const { stdout } = await git(repoRoot, ['symbolic-ref', '--short', 'HEAD'])
  return stdout.trim()
}

export async function pushSnapshot(): Promise<PushResult> {
  const log = getLogger()
  const repoRoot = findRepoRoot()
  if (!repoRoot) {
    throw new Error(
      `No snapshot repository. Set ${SNAPSHOT_REPO_ENV} to the path of a git checkout you own (a private repository), then restart the app.`
    )
  }

  const { machine_id, hostname: host } = machineId()
  const dir = snapshotsDir(repoRoot)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const fileName = `${machine_id}.json`
  const fullPath = join(dir, fileName)
  const relPath = `${SNAPSHOTS_DIR_NAME}/${fileName}`

  log.info({ machine_id, relPath }, 'snapshot: pulling latest')
  const branch = await currentBranch(repoRoot)
  // Pull first so we land on top of any other machine's recent push.
  // Failure here is fatal — pushing on stale state would risk overwriting
  // a teammate machine's just-pushed snapshot.
  await git(repoRoot, ['pull', '--rebase', 'origin', branch])

  log.info({ machine_id }, 'snapshot: parsing usage')
  const report = await parseAllSessions()
  const snapshot: Snapshot = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    machine_id,
    hostname: host,
    platform: platform(),
    snapshot_at: new Date().toISOString(),
    report
  }
  writeFileSync(fullPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8')

  await git(repoRoot, ['add', '--', relPath])

  // Did anything change? `git diff --cached --quiet` exits 1 when staged
  // diff is non-empty; we want to skip commit+push if nothing changed.
  let staged = false
  try {
    await git(repoRoot, ['diff', '--cached', '--quiet', '--', relPath])
  } catch {
    staged = true
  }
  if (!staged) {
    return {
      machine_id,
      hostname: host,
      snapshot_path: relPath,
      committed: false,
      pushed: false,
      message: `Snapshot for ${host} unchanged — nothing to commit.`
    }
  }

  const commitMsg = `snapshot: ${machine_id} at ${snapshot.snapshot_at}`
  await git(repoRoot, ['commit', '-m', commitMsg])
  log.info({ machine_id, commitMsg }, 'snapshot: committed')

  await git(repoRoot, ['push', 'origin', branch])
  log.info({ machine_id, branch }, 'snapshot: pushed')

  return {
    machine_id,
    hostname: host,
    snapshot_path: relPath,
    committed: true,
    pushed: true,
    message: `Pushed snapshot for ${host} → ${relPath} on branch ${branch}.`
  }
}
