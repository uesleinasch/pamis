import { execFile } from 'node:child_process'
import type { Stats } from 'node:fs'
import { lstat, readFile, readlink, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative } from 'node:path'
import type {
  GitDiff,
  GitDiffRequest,
  GitDiffResult,
  GitFailure,
  GitFile,
  GitStatusResult
} from '@shared/gitTypes'
import {
  MAX_STATUS_FILES,
  countText,
  mergeStats,
  parseDiff,
  parseNumstat,
  parseStatus,
  safeRepoPath
} from './gitParse'

export interface GitRun {
  code: number | null
  stdout: string
  stderr: string
  missing: boolean
  timedOut: boolean
  overflow: boolean
}

export interface RunGitOptions {
  timeoutMs?: number
  env?: Record<string, string | undefined>
}

export type RunGit = (
  dir: string,
  args: string[],
  maxBuffer?: number,
  opts?: RunGitOptions
) => Promise<GitRun>

export const TIMEOUT_MS = 10_000
const STATUS_MAX_BUFFER = 16 * 1024 * 1024
export const DIFF_MAX_BUFFER = 2 * 1024 * 1024
const UNTRACKED_COUNT_FILES = 200
const UNTRACKED_COUNT_BYTES = 1024 * 1024
const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv']

function gitEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
    GIT_LITERAL_PATHSPECS: '1',
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_INDEX_FILE: undefined,
    ...extra
  }
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key]
  return env
}

export const runGit: RunGit = (dir, args, maxBuffer = DIFF_MAX_BUFFER, opts = {}) =>
  new Promise((resolve) => {
    execFile(
      'git',
      [
        '--no-optional-locks',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.quotepath=false',
        '-C',
        dir,
        ...args
      ],
      {
        env: gitEnv(opts.env),
        timeout: opts.timeoutMs ?? TIMEOUT_MS,
        maxBuffer,
        encoding: 'utf8'
      },
      (error, stdout, stderr) => {
        const code = (error as { code?: unknown } | null)?.code
        const overflow = code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
        resolve({
          code: error ? (typeof code === 'number' ? code : null) : 0,
          stdout,
          stderr,
          missing: code === 'ENOENT',
          timedOut: Boolean(error?.killed) && !overflow,
          overflow
        })
      }
    )
  })

export function failure(run: GitRun, timeoutMs = TIMEOUT_MS): GitFailure {
  if (run.missing) return { ok: false, reason: 'git-missing' }
  if (run.code === 128 && /not a git repository|must be run in a work tree/.test(run.stderr)) {
    return { ok: false, reason: 'not-repo' }
  }
  const message = run.timedOut
    ? `O git não respondeu em ${timeoutMs / 1000} s.`
    : run.overflow
      ? 'A saída do git passou do limite.'
      : run.stderr.trim() || `O git saiu com o código ${run.code}.`
  return { ok: false, reason: 'error', message }
}

async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path)
  } catch {
    return null
  }
}

export async function openRepo(
  dir: string | null,
  run: RunGit
): Promise<{ root: string; gitDir: string } | GitFailure> {
  if (!dir) return { ok: false, reason: 'no-dir' }
  if (!(await statOrNull(dir))?.isDirectory()) {
    return { ok: false, reason: 'dir-missing', message: dir }
  }
  const result = await run(dir, ['rev-parse', '--show-toplevel', '--absolute-git-dir'])
  if (result.code !== 0) return failure(result)
  const [root, gitDir] = result.stdout.split('\n')
  return { root, gitDir }
}

async function countUntracked(root: string, files: GitFile[]): Promise<GitFile[]> {
  let budget = UNTRACKED_COUNT_FILES
  return Promise.all(
    files.map(async (f) => {
      if (f.status !== 'U' || budget-- <= 0) return f
      try {
        const full = join(root, f.path)
        const info = await lstat(full)
        if (!info.isFile() || info.size > UNTRACKED_COUNT_BYTES) return f
        const { binary, lines } = countText(await readFile(full))
        return binary ? { ...f, binary } : { ...f, additions: lines, deletions: 0 }
      } catch {
        return f
      }
    })
  )
}

export async function readStatus(
  dir: string | null,
  run: RunGit = runGit
): Promise<GitStatusResult> {
  const repo = await openRepo(dir, run)
  if ('ok' in repo) return repo
  const numstat = ['--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv']
  const [status, unstaged, staged, remotes, fetchHead] = await Promise.all([
    run(
      repo.root,
      ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'],
      STATUS_MAX_BUFFER
    ),
    run(repo.root, ['diff', ...numstat], STATUS_MAX_BUFFER),
    run(repo.root, ['diff', '--cached', ...numstat], STATUS_MAX_BUFFER),
    run(repo.root, ['remote']),
    statOrNull(join(repo.gitDir, 'FETCH_HEAD'))
  ])
  if (status.code !== 0) return failure(status)
  const parsed = parseStatus(status.stdout)
  const files = mergeStats(
    parsed.files.slice(0, MAX_STATUS_FILES),
    parseNumstat(unstaged.code === 0 ? unstaged.stdout : ''),
    parseNumstat(staged.code === 0 ? staged.stdout : '')
  )
  return {
    ok: true,
    root: repo.root,
    branch: parsed.branch,
    head: parsed.head,
    initial: parsed.initial,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    remotes: remotes.code === 0 ? remotes.stdout.split('\n').filter(Boolean) : [],
    lastFetch: fetchHead?.mtimeMs ?? null,
    files: await countUntracked(repo.root, files),
    truncated: parsed.files.length > MAX_STATUS_FILES
  }
}

function toDiff(run: GitRun): GitDiff {
  const diff = parseDiff(run.stdout)
  return { ok: true, ...diff, truncated: diff.truncated || run.overflow }
}

const EMPTY_DIFF: GitDiff = { ok: true, binary: false, hunks: [], truncated: false }

async function untrackedDiff(root: string, path: string, run: RunGit): Promise<GitDiffResult> {
  const full = join(root, path)
  let info: Stats
  let link: string | null = null
  try {
    const parent = relative(await realpath(root), await realpath(dirname(full)))
    if (!safeRepoPath(join(parent, basename(full)))) return { ok: false, reason: 'bad-path' }
    info = await lstat(full)
    if (info.isSymbolicLink()) link = await readlink(full)
  } catch {
    return { ok: false, reason: 'error', message: 'O arquivo não existe mais.' }
  }
  if (link !== null) {
    const line = {
      type: 'add' as const,
      oldLine: null,
      newLine: 1,
      text: link,
      noEol: true as const
    }
    return { ...EMPTY_DIFF, hunks: [{ header: '@@ -0,0 +1 @@', lines: [line] }] }
  }
  if (!info.isFile()) return EMPTY_DIFF
  if (info.size > DIFF_MAX_BUFFER) return { ...EMPTY_DIFF, truncated: true }
  const result = await run(
    root,
    ['diff', '--no-index', ...DIFF_FLAGS, '-U3', '--', '/dev/null', path],
    DIFF_MAX_BUFFER
  )
  const differs = result.code === 1 && (result.stdout !== '' || result.stderr === '')
  if (result.code !== 0 && !differs && !result.overflow) return failure(result)
  return toDiff(result)
}

export async function readDiff(
  dir: string | null,
  request: GitDiffRequest,
  run: RunGit = runGit
): Promise<GitDiffResult> {
  const path = safeRepoPath(request.path)
  const from = request.from === undefined ? undefined : safeRepoPath(request.from)
  if (!path || from === null) return { ok: false, reason: 'bad-path' }
  const repo = await openRepo(dir, run)
  if ('ok' in repo) return repo
  if (request.untracked) return untrackedDiff(repo.root, path, run)
  const result = await run(
    repo.root,
    [
      'diff',
      // --ours: arquivo em conflito sairia em diff combinado (@@@), que o parseDiff não lê
      request.staged ? '--cached' : '--ours',
      ...DIFF_FLAGS,
      '-M',
      '-U3',
      '--',
      ...(request.staged && from ? [from] : []),
      path
    ],
    DIFF_MAX_BUFFER
  )
  if (result.code !== 0 && !result.overflow) return failure(result)
  return toDiff(result)
}
