export type GitFileStatus = 'M' | 'A' | 'D' | 'R' | 'U'

export interface GitFile {
  path: string
  from?: string
  status: GitFileStatus
  staged: boolean
  conflicted?: true
  binary: boolean
  additions: number | null
  deletions: number | null
}

export type GitFailureReason = 'no-dir' | 'dir-missing' | 'not-repo' | 'git-missing' | 'error'

export interface GitFailure {
  ok: false
  reason: GitFailureReason
  message?: string
}

export interface GitStatus {
  ok: true
  root: string
  branch: string | null
  head: string | null
  initial: boolean
  upstream: string | null
  ahead: number
  behind: number
  remotes: string[]
  lastFetch: number | null
  files: GitFile[]
  truncated: boolean
}

export type GitStatusResult = GitStatus | GitFailure

export interface GitDiffLine {
  type: 'context' | 'add' | 'del'
  oldLine: number | null
  newLine: number | null
  text: string
  noEol?: true
}

export interface GitDiffHunk {
  header: string
  lines: GitDiffLine[]
}

export interface GitDiffRequest {
  path: string
  staged: boolean
  from?: string
  untracked?: boolean
}

export interface GitDiff {
  ok: true
  binary: boolean
  hunks: GitDiffHunk[]
  truncated: boolean
}

export type GitDiffResult =
  | GitDiff
  | GitFailure
  | { ok: false; reason: 'bad-path'; message?: string }

export type GitOpKind =
  | GitFailureReason
  | 'bad-path'
  | 'offline'
  | 'auth'
  | 'diverged'
  | 'rejected'
  | 'local-changes'
  | 'hook-failed'
  | 'locked'
  | 'nothing'
  | 'no-branch'
  | 'no-upstream'
  | 'no-remote'

export type GitOpResult =
  | { ok: true; status: GitStatusResult; count?: number; hash?: string; skipped?: true }
  | {
      ok: false
      kind: GitOpKind
      output?: string
      files?: string[]
      status?: GitStatusResult
    }

export interface RepoNeighbor {
  id: number
  name: string
  dir: string
  same_dir: boolean
}
