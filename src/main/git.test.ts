import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { failure, readDiff, readStatus, runGit, type GitRun, type RunGit } from './git'

const ok = (stdout = ''): GitRun => ({
  code: 0,
  stdout,
  stderr: '',
  missing: false,
  timedOut: false,
  overflow: false
})

function fakeRun(...results: GitRun[]): RunGit & { mock: { calls: unknown[][] } } {
  const fn = vi.fn<RunGit>()
  for (const r of results) fn.mockResolvedValueOnce(r)
  fn.mockResolvedValue(ok())
  return fn
}

const here = tmpdir()
const repoInfo = ok(`${here}\n${here}/.git\n`)

describe('readStatus (git falso)', () => {
  it('sem pasta e pasta que sumiu não chamam o git', async () => {
    const run = fakeRun()
    expect(await readStatus(null, run)).toEqual({ ok: false, reason: 'no-dir' })
    expect(await readStatus('/nao/existe/mesmo', run)).toMatchObject({ reason: 'dir-missing' })
    expect(run).not.toHaveBeenCalled()
  })

  it('distingue git ausente, não-repo e erro', async () => {
    const missing = fakeRun({ ...ok(), code: null, missing: true })
    expect(await readStatus(here, missing)).toEqual({ ok: false, reason: 'git-missing' })

    const notRepo = fakeRun({
      ...ok(),
      code: 128,
      stderr: 'fatal: not a git repository (or any of the parent directories): .git'
    })
    expect(await readStatus(here, notRepo)).toEqual({ ok: false, reason: 'not-repo' })

    const broken = fakeRun({ ...ok(), code: 128, stderr: 'fatal: bad config line 1\n' })
    expect(await readStatus(here, broken)).toEqual({
      ok: false,
      reason: 'error',
      message: 'fatal: bad config line 1'
    })

    const slow = fakeRun(repoInfo, { ...ok(), code: null, timedOut: true })
    expect(await readStatus(here, slow)).toMatchObject({ reason: 'error', message: /10 s/ })
  })
})

describe('runGit', () => {
  it('env por chamada soma e apaga variáveis; timeout na mensagem é o real', async () => {
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', 'pamis.teste')
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'sim')
    try {
      expect((await runGit(here, ['config', '--get', 'pamis.teste'])).stdout).toBe('sim\n')
      const apagada = await runGit(here, ['config', '--get', 'pamis.teste'], undefined, {
        env: { GIT_CONFIG_COUNT: undefined }
      })
      expect(apagada.code).toBe(1)
    } finally {
      vi.unstubAllEnvs()
    }
    expect(failure({ ...ok(), code: null, timedOut: true }, 60_000)).toMatchObject({
      message: 'O git não respondeu em 60 s.'
    })
  })
})

describe('readDiff (git falso)', () => {
  it('caminho perigoso é recusado antes do git', async () => {
    const run = fakeRun()
    expect(await readDiff(here, { path: '../x', staged: false }, run)).toEqual({
      ok: false,
      reason: 'bad-path'
    })
    expect(await readDiff(here, { path: 'a', from: '.git/HEAD', staged: true }, run)).toEqual({
      ok: false,
      reason: 'bad-path'
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('monta os argumentos com -- antes do caminho', async () => {
    const staged = fakeRun(repoInfo)
    await readDiff(here, { path: 'novo.txt', from: 'velho.txt', staged: true }, staged)
    expect(staged.mock.calls[1][1]).toEqual([
      'diff',
      '--cached',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '-M',
      '-U3',
      '--',
      'velho.txt',
      'novo.txt'
    ])

    const unstaged = fakeRun(repoInfo)
    await readDiff(here, { path: '-x', from: 'velho.txt', staged: false }, unstaged)
    expect(unstaged.mock.calls[1][1]).toEqual([
      'diff',
      '--ours',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '-M',
      '-U3',
      '--',
      '-x'
    ])
  })

  it('saída cortada pelo limite vira truncated, não erro', async () => {
    const run = fakeRun(repoInfo, {
      ...ok('@@ -1 +1 @@\n-a\n+b\n'),
      code: null,
      overflow: true
    })
    expect(await readDiff(here, { path: 'a', staged: false }, run)).toMatchObject({
      ok: true,
      truncated: true,
      hunks: [{ lines: [{ text: 'a' }, { text: 'b' }] }]
    })
  })
})

describe('git de verdade num repo temporário', () => {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t'
  }
  const base = mkdtempSync(join(tmpdir(), 'pamis-git-'))
  const root = join(base, 'repo')
  const outside = join(base, 'fora')
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8' })
  mkdirSync(join(root, 'sub'), { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(outside, 'segredo.txt'), 'nao\n')
  git('init', '-q', '-b', 'main')
  writeFileSync(join(root, 'sub', 'a.txt'), 'um\ndois\n')
  git('add', '.')
  git('commit', '-qm', 'base')
  writeFileSync(join(root, 'sub', 'a.txt'), 'um\ndois mudou\ntres\n')
  writeFileSync(join(root, 'novo.txt'), 'x\ny\nz')
  writeFileSync(join(root, '*.txt'), 'curinga\n')
  symlinkSync(outside, join(root, 'atalho'))
  const marker = join(base, 'fsmonitor-rodou')
  writeFileSync(join(base, 'monitor.sh'), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 })
  git('config', 'core.fsmonitor', join(base, 'monitor.sh'))

  it('subpasta mostra o repo inteiro, caminhos a partir da raiz', async () => {
    const status = await readStatus(join(root, 'sub'))
    if (!status.ok) throw new Error(status.reason)
    expect(status.root).toBe(root)
    expect(status).toMatchObject({ branch: 'main', initial: false, upstream: null, remotes: [] })
    expect(status.lastFetch).toBeNull()
    const files = Object.fromEntries(status.files.map((f) => [f.path, f]))
    expect(files['sub/a.txt']).toMatchObject({ status: 'M', additions: 2, deletions: 1 })
    expect(files['novo.txt']).toMatchObject({ status: 'U', additions: 3, deletions: 0 })
    expect(files['atalho']).toMatchObject({ status: 'U', additions: null })
    expect(existsSync(marker)).toBe(false)
  })

  it('diff do modificado, do untracked e caminho literal', async () => {
    const modified = await readDiff(root, { path: 'sub/a.txt', staged: false })
    expect(modified).toMatchObject({ ok: true, hunks: [{ header: '@@ -1,2 +1,3 @@' }] })

    const untracked = await readDiff(root, { path: 'novo.txt', staged: false, untracked: true })
    expect(untracked).toMatchObject({
      ok: true,
      hunks: [{ lines: [{ text: 'x' }, { text: 'y' }, { text: 'z', noEol: true }] }]
    })

    const literal = await readDiff(root, { path: '*.txt', staged: false, untracked: true })
    expect(literal).toMatchObject({ ok: true, hunks: [{ lines: [{ text: 'curinga' }] }] })
    const tracked = await readDiff(root, { path: '*.txt', staged: false })
    expect(tracked).toEqual({ ok: true, binary: false, hunks: [], truncated: false })
  })

  it('untracked não segue link para fora do repo; o próprio link mostra o alvo', async () => {
    expect(
      await readDiff(root, { path: 'atalho/segredo.txt', staged: false, untracked: true })
    ).toEqual({ ok: false, reason: 'bad-path' })
    expect(await readDiff(root, { path: 'atalho', staged: false, untracked: true })).toMatchObject({
      ok: true,
      hunks: [{ lines: [{ text: outside }] }]
    })
  })

  it('pasta fora de repo', async () => {
    expect(await readStatus(outside)).toEqual({ ok: false, reason: 'not-repo' })
  })
})
