import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  MAX_DIFF_LINES,
  MAX_LINE_CHARS,
  MAX_OP_OUTPUT,
  classifyCommit,
  classifyPush,
  classifyRemote,
  clipOutput,
  countText,
  isIndexLocked,
  overwrittenFiles,
  mergeStats,
  parseDiff,
  parseNumstat,
  parseStatus,
  safeRepoPath,
  type GitOutput
} from './gitParse'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'git', name), 'utf8')

const brief = (files: ReturnType<typeof parseStatus>['files']): string[] =>
  files.map(
    (f) =>
      `${f.staged ? 'S' : 'W'} ${f.status} ${f.path}${f.from ? ` <- ${f.from}` : ''}${f.conflicted ? ' !' : ''}`
  )

describe('parseStatus', () => {
  it('lê branch, upstream e cada lado do XY como entrada própria', () => {
    const status = parseStatus(fixture('status-work.bin'))
    expect(status).toMatchObject({
      branch: 'main',
      head: expect.stringMatching(/^[0-9a-f]{7}$/),
      initial: false,
      upstream: 'origin/main',
      ahead: 1,
      behind: 1
    })
    expect(brief(status.files)).toEqual([
      'W M a.txt',
      'S M b.txt',
      'W M bin.dat',
      'S M c.txt',
      'W M c.txt',
      'W D gone.txt',
      'S A new.txt',
      'S R nome novo ç.txt <- old name.txt',
      'W M nonl.txt',
      'S R ren3.txt <- ren2.txt',
      'W M ren3.txt',
      'W U dir/untr.bin',
      'W U dir/untr.txt'
    ])
  })

  it('HEAD solto não tem branch nem upstream', () => {
    const status = parseStatus(fixture('status-detached.bin'))
    expect(status.branch).toBeNull()
    expect(status.upstream).toBeNull()
    expect(status.ahead).toBe(0)
  })

  it('repo sem commit', () => {
    const status = parseStatus(fixture('status-initial.bin'))
    expect(status).toMatchObject({ branch: 'main', head: null, initial: true, upstream: null })
    expect(brief(status.files)).toEqual(['S A x.txt'])
  })

  it('conflito vai em Changes como M marcado', () => {
    expect(brief(parseStatus(fixture('status-conflict.bin')).files)).toEqual(['W M f.txt !'])
  })

  it('upstream sem branch.ab (apagado no remoto) conta como sem upstream', () => {
    const raw = '# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0'
    expect(parseStatus(raw).upstream).toBeNull()
  })
})

describe('parseNumstat + mergeStats', () => {
  it('soma por lado, com binário e rename', () => {
    const unstaged = parseNumstat(fixture('numstat-unstaged.bin'))
    const staged = parseNumstat(fixture('numstat-staged.bin'))
    expect(unstaged.get('a.txt')).toEqual({ additions: 2, deletions: 1, binary: false })
    expect(unstaged.get('bin.dat')).toEqual({ additions: null, deletions: null, binary: true })
    expect(staged.get('nome novo ç.txt')).toEqual({ additions: 0, deletions: 0, binary: false })
    expect(staged.has('old name.txt')).toBe(false)

    const files = mergeStats(parseStatus(fixture('status-work.bin')).files, unstaged, staged)
    const c = files.filter((f) => f.path === 'c.txt').map((f) => [f.staged, f.additions])
    expect(c).toEqual([
      [true, 1],
      [false, 1]
    ])
    expect(files.find((f) => f.path === 'dir/untr.txt')?.additions).toBeNull()
  })
})

describe('parseDiff', () => {
  it('numera as linhas dos dois lados', () => {
    const diff = parseDiff(fixture('diff-modified.txt'))
    expect(diff.binary).toBe(false)
    expect(diff.hunks).toHaveLength(1)
    expect(diff.hunks[0].header).toBe('@@ -1,5 +1,6 @@')
    expect(diff.hunks[0].lines.slice(0, 3)).toEqual([
      { type: 'context', oldLine: 1, newLine: 1, text: 'linha 1' },
      { type: 'del', oldLine: 2, newLine: null, text: 'linha 2' },
      { type: 'add', oldLine: null, newLine: 2, text: 'linha 2 mudou' }
    ])
    expect(diff.hunks[0].lines.at(-1)).toEqual({
      type: 'add',
      oldLine: null,
      newLine: 6,
      text: 'linha 6'
    })
  })

  it('marca a falta de quebra no fim', () => {
    const lines = parseDiff(fixture('diff-no-newline.txt')).hunks[0].lines
    expect(lines).toEqual([
      { type: 'del', oldLine: 1, newLine: null, text: 'sem fim', noEol: true },
      { type: 'add', oldLine: null, newLine: 1, text: 'sem fim mudou', noEol: true }
    ])
  })

  it('binário, rename puro e conflito', () => {
    expect(parseDiff(fixture('diff-binary.txt'))).toEqual({
      binary: true,
      hunks: [],
      truncated: false
    })
    expect(parseDiff(fixture('diff-rename.txt')).hunks).toEqual([])
    const conflict = parseDiff(fixture('diff-conflict.txt')).hunks[0].lines
    expect(conflict.map((l) => l.type + ':' + l.text)).toContain('add:<<<<<<< HEAD')
  })

  it('arquivo novo (untracked) começa do zero', () => {
    const lines = parseDiff(fixture('diff-untracked.txt')).hunks[0].lines
    expect(lines).toEqual([
      { type: 'add', oldLine: null, newLine: 1, text: 'u1' },
      { type: 'add', oldLine: null, newLine: 2, text: 'u2' }
    ])
  })

  it('corta linha longa e diff grande', () => {
    const long = parseDiff(`@@ -0,0 +1 @@\n+${'x'.repeat(MAX_LINE_CHARS + 5)}\n`)
    expect(long.truncated).toBe(true)
    expect(long.hunks[0].lines[0].text).toHaveLength(MAX_LINE_CHARS)

    const n = MAX_DIFF_LINES + 10
    const big = parseDiff(`@@ -0,0 +1,${n} @@\n${'+a\n'.repeat(n)}`)
    expect(big.truncated).toBe(true)
    expect(big.hunks[0].lines).toHaveLength(MAX_DIFF_LINES)
  })
})

describe('safeRepoPath', () => {
  it('aceita caminho relativo dentro do repo', () => {
    expect(safeRepoPath('src/a.ts')).toBe('src/a.ts')
    expect(safeRepoPath('src/./x/../a.ts')).toBe('src/a.ts')
    expect(safeRepoPath('-rf')).toBe('-rf')
    expect(safeRepoPath('nome novo ç.txt')).toBe('nome novo ç.txt')
  })

  it.each(['', '.', './', '/etc/passwd', '../x', 'a/../../x', 'a\0b', '.git/config', 'a/.GIT/x'])(
    'recusa %j',
    (path) => expect(safeRepoPath(path)).toBeNull()
  )
})

describe('countText', () => {
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s)
  it('conta linhas com e sem quebra no fim', () => {
    expect(countText(bytes(''))).toEqual({ binary: false, lines: 0 })
    expect(countText(bytes('a\nb\n'))).toEqual({ binary: false, lines: 2 })
    expect(countText(bytes('a\nb'))).toEqual({ binary: false, lines: 2 })
  })
  it('NUL no começo = binário', () => {
    expect(countText(bytes('a\0b')).binary).toBe(true)
    expect(countText(bytes('a'.repeat(8000) + '\0')).binary).toBe(false)
  })
})

const err = (name: string): GitOutput => ({ stderr: fixture(`err-${name}.txt`), timedOut: false })

describe('classificação da saída de escrita', () => {
  it('rede: offline antes de "Could not read from remote", depois auth', () => {
    for (const name of ['offline-https', 'offline-ssh', 'offline-dns-ssh', 'offline-dns-https']) {
      expect(classifyRemote(err(name)), name).toBe('offline')
    }
    expect(classifyRemote({ stderr: '', timedOut: true })).toBe('offline')
    expect(classifyRemote(err('auth-https'))).toBe('auth')
    const ssh = (line: string): GitOutput => ({
      stderr: `${line}\nfatal: Could not read from remote repository.\n`,
      timedOut: false
    })
    expect(classifyRemote(ssh('git@github.com: Permission denied (publickey).'))).toBe('auth')
    expect(classifyRemote(ssh('Host key verification failed.'))).toBe('auth')
    expect(
      classifyRemote({
        stderr: "fatal: unable to access 'https://x/y.git/': The requested URL returned error: 403",
        timedOut: false
      })
    ).toBe('auth')
    expect(classifyRemote({ stderr: 'fatal: bad object HEAD', timedOut: false })).toBe('error')
  })

  it('push: fetch first e non-fast-forward divergem; remote rejected é recusa', () => {
    expect(classifyPush(err('push-fetch-first'))).toBe('diverged')
    expect(classifyPush(err('push-non-ff'))).toBe('diverged')
    expect(classifyPush(err('push-remote-rejected'))).toBe('rejected')
    expect(classifyPush(err('offline-ssh'))).toBe('offline')
  })

  it('merge: lista os arquivos que seriam sobrescritos, rastreados e untracked', () => {
    expect(overwrittenFiles(fixture('err-merge-local-changes.txt'))).toEqual(['b.txt', 'x.txt'])
    expect(overwrittenFiles(fixture('err-merge-diverged.txt'))).toEqual([])
  })

  it('commit: identidade e fatal são erro; o resto é hook', () => {
    expect(classifyCommit(err('commit-identity'))).toBe('error')
    expect(classifyCommit(err('commit-hook'))).toBe('hook-failed')
    expect(classifyCommit({ stderr: 'lint falhou', timedOut: true })).toBe('error')
  })

  it('index.lock ocupado', () => {
    expect(isIndexLocked(fixture('err-index-lock.txt'))).toBe(true)
    expect(isIndexLocked(fixture('err-commit-hook.txt'))).toBe(false)
  })

  it('saída cortada no limite', () => {
    expect(clipOutput('  ok \n')).toBe('ok')
    expect(clipOutput('x'.repeat(MAX_OP_OUTPUT + 5))).toHaveLength(MAX_OP_OUTPUT + 2)
  })
})
