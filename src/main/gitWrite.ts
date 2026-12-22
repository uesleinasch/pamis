import type { GitOpKind, GitOpResult, GitStatus } from '@shared/gitTypes'
import { failure, openRepo, readStatus, runGit, type GitRun, type RunGit } from './git'
import {
  classifyCommit,
  classifyPush,
  classifyRemote,
  clipOutput,
  isIndexLocked,
  overwrittenFiles,
  safeRepoPath
} from './gitParse'

const LOCAL_MS = 10_000
const NET_MS = 60_000
const COMMIT_MS = 120_000
export const AUTO_FETCH_MS = 5 * 60_000
const LOCK_TRIES = 3
const LOCK_WAIT_MS = 250

type Env = Record<string, string | undefined>
type Failed = Extract<GitOpResult, { ok: false }>
type Outcome = Omit<Extract<GitOpResult, { ok: true }>, 'status'> | Omit<Failed, 'status'>

const PROMPTLESS: Env = {
  GIT_EDITOR: ':',
  GCM_INTERACTIVE: 'never',
  SSH_ASKPASS_REQUIRE: 'never',
  GIT_ASKPASS: undefined
}
// hooks herdam o env do git: com pathspec literal, um hook que passa glob ao git quebraria
const HOOK_ENV: Env = { ...PROMPTLESS, GIT_LITERAL_PATHSPECS: undefined }
const NO_ASKPASS = ['-c', 'core.askPass=']

type Lane = 'local' | 'net'
const lanes = new Map<string, Promise<unknown>>()
let opening: Promise<unknown> = Promise.resolve()

function enqueue<T>(root: string, lane: Lane, job: () => Promise<T>): Promise<T> {
  const key = `${lane}:${root}`
  const next = (lanes.get(key) ?? Promise.resolve()).then(job)
  const tail = next.catch(() => undefined)
  lanes.set(key, tail)
  void tail.then(() => {
    if (lanes.get(key) === tail) lanes.delete(key)
  })
  return next
}

interface Repo {
  root: string
  gitDir: string
}

function inRepo(
  dir: string | null,
  run: RunGit,
  lane: Lane,
  op: (repo: Repo) => Promise<GitOpResult>
): Promise<GitOpResult> {
  const opened = opening.then(() => openRepo(dir, run))
  opening = opened.catch(() => undefined)
  return opened.then((repo) =>
    'ok' in repo
      ? { ok: false, kind: repo.reason, ...(repo.message ? { output: repo.message } : {}) }
      : enqueue(repo.root, lane, () => op(repo))
  )
}

async function settle(root: string, run: RunGit, result: Outcome): Promise<GitOpResult> {
  return { ...result, status: await readStatus(root, run) } as GitOpResult
}

function failed(result: GitRun, kind: GitOpKind, timeoutMs: number): Omit<Failed, 'status'> {
  if (result.missing) return { ok: false, kind: 'git-missing' }
  const output = result.timedOut
    ? (failure(result, timeoutMs).message ?? '')
    : clipOutput(`${result.stdout}\n${result.stderr}`)
  return { ok: false, kind, output }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function runLocal(
  run: RunGit,
  root: string,
  args: string[],
  timeoutMs = LOCAL_MS,
  env = PROMPTLESS
): Promise<GitRun> {
  for (let attempt = 1; ; attempt++) {
    const result = await run(root, [...NO_ASKPASS, ...args], undefined, { timeoutMs, env })
    if (result.code === 0 || !isIndexLocked(result.stderr) || attempt === LOCK_TRIES) return result
    await sleep(LOCK_WAIT_MS)
  }
}

function localFailure(result: GitRun, timeoutMs = LOCAL_MS): Omit<Failed, 'status'> {
  return failed(result, isIndexLocked(result.stderr) ? 'locked' : 'error', timeoutMs)
}

function safePaths(paths: string[] | null): string[] | null | undefined {
  if (paths === null) return null
  const safe = paths.map(safeRepoPath)
  return safe.length > 0 && safe.every((p) => p !== null) ? (safe as string[]) : undefined
}

function changeIndex(
  dir: string | null,
  paths: string[] | null,
  run: RunGit,
  args: (paths: string[] | null) => string[]
): Promise<GitOpResult> {
  const safe = safePaths(paths)
  if (safe === undefined) return Promise.resolve({ ok: false, kind: 'bad-path' })
  return inRepo(dir, run, 'local', async ({ root }) => {
    const result = await runLocal(run, root, args(safe))
    return settle(root, run, result.code === 0 ? { ok: true } : localFailure(result))
  })
}

export function stage(
  dir: string | null,
  paths: string[] | null,
  run: RunGit = runGit
): Promise<GitOpResult> {
  return changeIndex(dir, paths, run, (safe) => ['add', '-A', ...(safe ? ['--', ...safe] : [])])
}

export function unstage(
  dir: string | null,
  paths: string[] | null,
  run: RunGit = runGit
): Promise<GitOpResult> {
  // sem pathspec, o reset apagaria o MERGE_HEAD de um merge em andamento
  return changeIndex(dir, paths, run, (safe) => ['reset', '-q', '--', ...(safe ?? ['.'])])
}

export function commit(
  dir: string | null,
  message: string,
  run: RunGit = runGit
): Promise<GitOpResult> {
  return inRepo(dir, run, 'local', async ({ root }) => {
    const staged = await run(root, ['diff', '--cached', '--quiet'])
    if (staged.code === 0) return settle(root, run, { ok: false, kind: 'nothing' })
    if (staged.code !== 1) return settle(root, run, localFailure(staged))
    const result = await runLocal(
      run,
      root,
      ['-c', 'commit.gpgsign=false', 'commit', '-m', message],
      COMMIT_MS,
      HOOK_ENV
    )
    if (result.code !== 0) {
      const kind = isIndexLocked(result.stderr) ? 'locked' : classifyCommit(result)
      return settle(root, run, failed(result, kind, COMMIT_MS))
    }
    const head = await run(root, ['rev-parse', '--short', 'HEAD'])
    return settle(root, run, { ok: true, hash: head.stdout.trim() })
  })
}

const offlineUntil = new Map<string, number>()

export function pickRemote(remotes: string[], pushDefault: string): string | null {
  if (pushDefault && remotes.includes(pushDefault)) return pushDefault
  if (remotes.includes('origin')) return 'origin'
  return remotes.length === 1 ? remotes[0] : null
}

async function configValue(run: RunGit, root: string, key: string): Promise<string> {
  const result = await run(root, ['config', '--get', key])
  return result.code === 0 ? result.stdout.trim() : ''
}

function runNet(run: RunGit, root: string, args: string[], env: Env): Promise<GitRun> {
  return run(root, [...NO_ASKPASS, ...args], undefined, { timeoutMs: NET_MS, env })
}

function remoteOp(
  dir: string | null,
  run: RunGit,
  needs: 'branch' | 'upstream' | null,
  op: (root: string, status: GitStatus, env: Env) => Promise<GitOpResult>
): Promise<GitOpResult> {
  return inRepo(dir, run, 'net', async ({ root }) => {
    const status = await readStatus(root, run)
    if (!status.ok) {
      return {
        ok: false,
        kind: status.reason,
        ...(status.message ? { output: status.message } : {})
      }
    }
    if (needs && !status.branch) return { ok: false, kind: 'no-branch', status }
    if (needs === 'upstream' && !status.upstream) return { ok: false, kind: 'no-upstream', status }
    const ssh =
      process.env.GIT_SSH_COMMAND || (await configValue(run, root, 'core.sshCommand')) || 'ssh'
    const env = { ...HOOK_ENV, GIT_SSH_COMMAND: `${ssh} -o BatchMode=yes -o ConnectTimeout=15` }
    return op(root, status, env)
  })
}

export function fetchRemote(
  dir: string | null,
  opts: { auto?: boolean } = {},
  run: RunGit = runGit
): Promise<GitOpResult> {
  return remoteOp(dir, run, null, async (root, status, env) => {
    const now = Date.now()
    const recent = status.lastFetch !== null && now - status.lastFetch < AUTO_FETCH_MS
    if (opts.auto && (recent || (offlineUntil.get(root) ?? 0) > now)) {
      return { ok: true, skipped: true, status }
    }
    const remote = status.upstream
      ? null
      : pickRemote(status.remotes, await configValue(run, root, 'remote.pushDefault'))
    if (!status.upstream && !remote) return { ok: true, skipped: true, status }
    const result = await runNet(run, root, remote ? ['fetch', '--', remote] : ['fetch'], env)
    if (result.code !== 0) {
      const kind = classifyRemote(result)
      if (opts.auto && kind === 'offline') offlineUntil.set(root, now + AUTO_FETCH_MS)
      return settle(root, run, failed(result, kind, NET_MS))
    }
    offlineUntil.delete(root)
    return settle(root, run, { ok: true })
  })
}

export function pull(dir: string | null, run: RunGit = runGit): Promise<GitOpResult> {
  return remoteOp(dir, run, 'upstream', async (root, _status, env) => {
    const fetched = await runNet(run, root, ['fetch'], env)
    if (fetched.code !== 0) {
      return settle(root, run, failed(fetched, classifyRemote(fetched), NET_MS))
    }
    const counts = await run(root, ['rev-list', '--left-right', '--count', 'HEAD...@{u}'])
    if (counts.code !== 0) return settle(root, run, failed(counts, 'error', LOCAL_MS))
    const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number)
    if (behind === 0) return settle(root, run, { ok: true, count: 0 })
    if (ahead > 0) return settle(root, run, { ok: false, kind: 'diverged' })
    const merged = await enqueue(root, 'local', () =>
      runLocal(run, root, ['merge', '--ff-only', '--no-autostash', '@{u}'], COMMIT_MS, HOOK_ENV)
    )
    if (merged.code === 0) return settle(root, run, { ok: true, count: behind })
    const files = overwrittenFiles(merged.stderr)
    if (files.length > 0) {
      return settle(root, run, { ...failed(merged, 'local-changes', COMMIT_MS), files })
    }
    return settle(
      root,
      run,
      failed(merged, isIndexLocked(merged.stderr) ? 'locked' : 'error', COMMIT_MS)
    )
  })
}

export function push(dir: string | null, run: RunGit = runGit): Promise<GitOpResult> {
  return remoteOp(dir, run, 'upstream', async (root, _status, env) => {
    const counted = await run(root, ['rev-list', '--count', '@{u}..HEAD'])
    if (counted.code !== 0) return settle(root, run, failed(counted, 'error', LOCAL_MS))
    const count = Number(counted.stdout.trim())
    if (count === 0) return settle(root, run, { ok: true, count, skipped: true })
    const result = await runNet(run, root, ['push'], env)
    if (result.code === 0) return settle(root, run, { ok: true, count })
    const kind = classifyPush(result)
    if (kind === 'diverged') await runNet(run, root, ['fetch'], env)
    return settle(root, run, failed(result, kind, NET_MS))
  })
}

export function publish(dir: string | null, run: RunGit = runGit): Promise<GitOpResult> {
  return remoteOp(dir, run, 'branch', async (root, status, env) => {
    const remote = pickRemote(status.remotes, await configValue(run, root, 'remote.pushDefault'))
    if (!remote) {
      const output =
        status.remotes.length === 0
          ? 'O repositório não tem remoto.'
          : 'Há mais de um remoto e nenhum origin: publique a branch pelo terminal.'
      return { ok: false, kind: 'no-remote', output, status }
    }
    const ref = `refs/heads/${status.branch}`
    const result = await runNet(run, root, ['push', '-u', '--', remote, `${ref}:${ref}`], env)
    return settle(
      root,
      run,
      result.code === 0 ? { ok: true } : failed(result, classifyPush(result), NET_MS)
    )
  })
}
