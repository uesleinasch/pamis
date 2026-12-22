import { posix } from 'node:path'
import type { GitDiffHunk, GitDiffLine, GitFile, GitFileStatus, GitOpKind } from '@shared/gitTypes'

export const MAX_STATUS_FILES = 2000
export const MAX_DIFF_LINES = 5000
export const MAX_LINE_CHARS = 2000

export interface ParsedStatus {
  branch: string | null
  head: string | null
  initial: boolean
  upstream: string | null
  ahead: number
  behind: number
  files: GitFile[]
}

const STATUS_OF: Record<string, GitFileStatus | undefined> = {
  M: 'M',
  T: 'M',
  A: 'A',
  C: 'A',
  D: 'D',
  R: 'R'
}

function fieldsOf(entry: string, count: number): string[] {
  const parts = entry.split(' ')
  return [...parts.slice(0, count - 1), parts.slice(count - 1).join(' ')]
}

function file(path: string, status: GitFileStatus, staged: boolean): GitFile {
  return { path, status, staged, binary: false, additions: null, deletions: null }
}

export function parseStatus(raw: string): ParsedStatus {
  const out: ParsedStatus = {
    branch: null,
    head: null,
    initial: false,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: []
  }
  let upstream: string | null = null
  let hasAb = false
  const push = (xy: string, path: string, from?: string): void => {
    ;[xy[0], xy[1]].forEach((code, i) => {
      const status = STATUS_OF[code]
      if (!status) return
      const entry = file(path, status, i === 0)
      if (status === 'R' && from !== undefined) entry.from = from
      out.files.push(entry)
    })
  }
  const entries = raw.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry.startsWith('# ')) {
      const [key, ...rest] = entry.slice(2).split(' ')
      const value = rest.join(' ')
      if (key === 'branch.oid') {
        out.initial = value === '(initial)'
        out.head = out.initial ? null : value.slice(0, 7)
      } else if (key === 'branch.head') out.branch = value === '(detached)' ? null : value
      else if (key === 'branch.upstream') upstream = value
      else if (key === 'branch.ab') {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        if (match) {
          hasAb = true
          out.ahead = Number(match[1])
          out.behind = Number(match[2])
        }
      }
    } else if (entry.startsWith('1 ')) {
      const fields = fieldsOf(entry, 9)
      push(fields[1], fields[8])
    } else if (entry.startsWith('2 ')) {
      const fields = fieldsOf(entry, 10)
      push(fields[1], fields[9], entries[++i])
    } else if (entry.startsWith('u ')) {
      out.files.push({ ...file(fieldsOf(entry, 11)[10], 'M', false), conflicted: true })
    } else if (entry.startsWith('? ')) {
      out.files.push(file(entry.slice(2), 'U', false))
    }
  }
  out.upstream = hasAb ? upstream : null
  return out
}

export interface FileStats {
  additions: number | null
  deletions: number | null
  binary: boolean
}

export function parseNumstat(raw: string): Map<string, FileStats> {
  const stats = new Map<string, FileStats>()
  const entries = raw.split('\0')
  for (let i = 0; i < entries.length; i++) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(entries[i])
    if (!match) continue
    let path = match[3]
    if (path === '') {
      i++
      path = entries[++i] ?? ''
    }
    const binary = match[1] === '-'
    stats.set(path, {
      binary,
      additions: binary ? null : Number(match[1]),
      deletions: binary ? null : Number(match[2])
    })
  }
  return stats
}

export function mergeStats(
  files: GitFile[],
  unstaged: Map<string, FileStats>,
  staged: Map<string, FileStats>
): GitFile[] {
  return files.map((f) => {
    const stats = (f.staged ? staged : unstaged).get(f.path)
    return stats ? { ...f, ...stats } : f
  })
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

export function parseDiff(raw: string): {
  binary: boolean
  hunks: GitDiffHunk[]
  truncated: boolean
} {
  const hunks: GitDiffHunk[] = []
  let binary = false
  let truncated = false
  let count = 0
  let hunk: GitDiffHunk | null = null
  let oldNo = 0
  let newNo = 0
  let oldLeft = 0
  let newLeft = 0
  for (const line of raw.split('\n')) {
    if (line.startsWith('\\')) {
      const last = hunk?.lines.at(-1)
      if (last) last.noEol = true
      continue
    }
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      if (count === MAX_DIFF_LINES) {
        truncated = true
        break
      }
      const type: GitDiffLine['type'] =
        line[0] === '+' ? 'add' : line[0] === '-' ? 'del' : 'context'
      let text = line.slice(1)
      if (text.length > MAX_LINE_CHARS) {
        text = text.slice(0, MAX_LINE_CHARS)
        truncated = true
      }
      hunk.lines.push({
        type,
        oldLine: type === 'add' ? null : oldNo++,
        newLine: type === 'del' ? null : newNo++,
        text
      })
      if (type !== 'add') oldLeft--
      if (type !== 'del') newLeft--
      count++
      continue
    }
    const match = HUNK_HEADER.exec(line)
    if (match) {
      oldNo = Number(match[1])
      oldLeft = match[2] === undefined ? 1 : Number(match[2])
      newNo = Number(match[3])
      newLeft = match[4] === undefined ? 1 : Number(match[4])
      hunk = { header: line, lines: [] }
      hunks.push(hunk)
    } else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      binary = true
    }
  }
  return { binary, hunks, truncated }
}

export function safeRepoPath(path: string): string | null {
  if (!path || path.includes('\0') || posix.isAbsolute(path)) return null
  const normalized = posix.normalize(path)
  const segments = normalized.split('/')
  if (segments.some((s) => s === '.' || s === '..' || s.toLowerCase() === '.git')) return null
  return normalized
}

export function countText(bytes: Uint8Array): { binary: boolean; lines: number } {
  if (bytes.subarray(0, 8000).includes(0)) return { binary: true, lines: 0 }
  let lines = 0
  for (const byte of bytes) if (byte === 10) lines++
  if (bytes.length > 0 && bytes[bytes.length - 1] !== 10) lines++
  return { binary: false, lines }
}

export const MAX_OP_OUTPUT = 20_000

export interface GitOutput {
  stderr: string
  timedOut: boolean
}

const OFFLINE =
  /could not resolve host|failed to connect to|could not connect to server|connection refused|connection timed out|operation timed out|network is unreachable|no route to host/i
const AUTH =
  /terminal prompts disabled|authentication failed|permission denied \(|could not read (username|password)|host key verification failed|returned error: 40[13]\b/i

export function clipOutput(text: string): string {
  const trimmed = text.trim()
  return trimmed.length > MAX_OP_OUTPUT ? `${trimmed.slice(0, MAX_OP_OUTPUT)}\n…` : trimmed
}

export function classifyRemote(run: GitOutput): GitOpKind {
  if (run.timedOut || OFFLINE.test(run.stderr)) return 'offline'
  return AUTH.test(run.stderr) ? 'auth' : 'error'
}

export function classifyPush(run: GitOutput): GitOpKind {
  if (/\[rejected\].*\((fetch first|non-fast-forward)\)/.test(run.stderr)) return 'diverged'
  if (/\[remote rejected\]/.test(run.stderr)) return 'rejected'
  return classifyRemote(run)
}

export function overwrittenFiles(stderr: string): string[] {
  const files: string[] = []
  let inList = false
  for (const line of stderr.split('\n')) {
    if (/would be overwritten by merge:$/.test(line)) inList = true
    else if (inList && line.startsWith('\t')) files.push(line.slice(1))
    else inList = false
  }
  return files
}

export function classifyCommit(run: GitOutput): GitOpKind {
  if (run.timedOut || /please tell me who you are|gpg failed|fatal:/i.test(run.stderr)) {
    return 'error'
  }
  return 'hook-failed'
}

export function isIndexLocked(stderr: string): boolean {
  return /index\.lock': File exists/.test(stderr)
}
