import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import type { GitOpResult } from '@shared/gitTypes'
import { commit, fetchRemote, pickRemote, publish, pull, push, stage, unstage } from './gitWrite'

const base = mkdtempSync(join(tmpdir(), 'pamis-git-write-'))
const globalConfig = join(base, 'gitconfig-vazio')
writeFileSync(globalConfig, '')
vi.stubEnv('GIT_CONFIG_GLOBAL', globalConfig)
vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
vi.stubEnv('GIT_SSH_COMMAND', undefined)
afterAll(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true })
})

const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: 'pipe' })

function configure(dir: string): void {
  git(dir, 'config', 'user.name', 't')
  git(dir, 'config', 'user.email', 't@t')
  git(dir, 'config', 'commit.gpgsign', 'false')
}

let count = 0
function repo(): string {
  const dir = join(base, `r${count++}`)
  mkdirSync(dir)
  git(dir, 'init', '-q', '-b', 'main')
  configure(dir)
  return dir
}

function write(dir: string, name: string, text = `${name}\n`): void {
  writeFileSync(join(dir, name), text)
}

function seeded(): string {
  const dir = repo()
  write(dir, 'a.txt')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', 'base')
  return dir
}

function brief(result: GitOpResult): string[] {
  const status = result.status
  if (!status?.ok) throw new Error(`sem status: ${JSON.stringify(result)}`)
  return status.files.map((f) => `${f.staged ? 'S' : 'W'} ${f.status} ${f.path}`).sort()
}

describe('stage e unstage', () => {
  it('caminho é literal; apagado entra no index; todos de uma vez', async () => {
    const dir = seeded()
    write(dir, '*.txt')
    write(dir, 'b.txt')
    rmSync(join(dir, 'a.txt'))
    const literal = await stage(dir, ['*.txt'])
    expect(brief(literal)).toEqual(['S A *.txt', 'W D a.txt', 'W U b.txt'])
    expect(brief(await stage(dir, ['a.txt']))).toEqual(['S A *.txt', 'S D a.txt', 'W U b.txt'])
    expect(brief(await stage(dir, null))).toEqual(['S A *.txt', 'S A b.txt', 'S D a.txt'])
    expect(brief(await unstage(dir, ['a.txt']))).toEqual(['S A *.txt', 'S A b.txt', 'W D a.txt'])
    expect(brief(await unstage(dir, null))).toEqual(['W D a.txt', 'W U *.txt', 'W U b.txt'])
  })

  it('unstage em repo sem commit', async () => {
    const dir = repo()
    write(dir, 'a.txt')
    write(dir, 'b.txt')
    await stage(dir, null)
    expect(brief(await unstage(dir, ['a.txt']))).toEqual(['S A b.txt', 'W U a.txt'])
    expect(brief(await unstage(dir, null))).toEqual(['W U a.txt', 'W U b.txt'])
  })

  it('unstage de todos preserva o merge em andamento', async () => {
    const dir = seeded()
    git(dir, 'switch', '-qc', 'outra')
    write(dir, 'c.txt')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'c')
    git(dir, 'switch', '-q', 'main')
    git(dir, 'merge', '-q', '--no-ff', '--no-commit', 'outra')
    expect(brief(await unstage(dir, null))).toEqual(['W U c.txt'])
    expect(existsSync(join(dir, '.git', 'MERGE_HEAD'))).toBe(true)
  })

  it('caminho perigoso ou lista vazia são recusados', async () => {
    const dir = seeded()
    expect(await stage(dir, ['../fora'])).toEqual({ ok: false, kind: 'bad-path' })
    expect(await unstage(dir, ['.git/config'])).toEqual({ ok: false, kind: 'bad-path' })
    expect(await stage(dir, [])).toEqual({ ok: false, kind: 'bad-path' })
  })

  it('pasta fora de repo e pasta que sumiu', async () => {
    const fora = join(base, 'fora')
    mkdirSync(fora)
    expect(await stage(fora, null)).toEqual({ ok: false, kind: 'not-repo' })
    expect(await stage(join(base, 'sumiu'), null)).toMatchObject({ kind: 'dir-missing' })
    expect(await commit(null, 'x')).toEqual({ ok: false, kind: 'no-dir' })
  })

  it('index.lock: espera o lock sair; preso vira locked e o lock fica', async () => {
    const dir = seeded()
    write(dir, 'b.txt')
    const lock = join(dir, '.git', 'index.lock')
    writeFileSync(lock, '')
    setTimeout(() => rmSync(lock), 300)
    expect(await stage(dir, null)).toMatchObject({ ok: true })

    writeFileSync(lock, '')
    write(dir, 'c.txt')
    expect(await stage(dir, null)).toMatchObject({
      ok: false,
      kind: 'locked',
      output: expect.stringContaining('index.lock')
    })
    expect(existsSync(lock)).toBe(true)
  })
})

describe('commit', () => {
  it('grava e devolve o hash; sem nada no stage é nothing', async () => {
    const dir = seeded()
    expect(await commit(dir, 'nada')).toMatchObject({ ok: false, kind: 'nothing' })
    write(dir, 'b.txt')
    await stage(dir, null)
    const done = await commit(dir, '-m não é opção')
    expect(done).toMatchObject({ ok: true, hash: git(dir, 'rev-parse', '--short', 'HEAD').trim() })
    expect(git(dir, 'log', '-1', '--format=%s')).toBe('-m não é opção\n')
    expect(brief(done)).toEqual([])
  })

  it('primeiro commit e assinatura desligada mesmo com commit.gpgsign', async () => {
    const dir = repo()
    git(dir, 'config', 'commit.gpgsign', 'true')
    git(dir, 'config', 'gpg.program', 'false')
    write(dir, 'a.txt')
    await stage(dir, null)
    expect(await commit(dir, 'primeiro')).toMatchObject({ ok: true })
  })

  it('hook que falha devolve a saída dele; o stage fica', async () => {
    const dir = seeded()
    const hooks = join(dir, 'ganchos')
    mkdirSync(hooks)
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\necho "lint falhou em b.txt"\nexit 1\n', {
      mode: 0o755
    })
    git(dir, 'config', 'core.hooksPath', hooks)
    write(dir, 'b.txt')
    await stage(dir, ['b.txt'])
    const result = await commit(dir, 'com hook')
    expect(result).toMatchObject({ ok: false, kind: 'hook-failed', output: 'lint falhou em b.txt' })
    expect(brief(result)).toContain('S A b.txt')
  })

  it('identidade ausente é erro', async () => {
    const dir = seeded()
    git(dir, 'config', 'user.useConfigOnly', 'true')
    git(dir, 'config', '--unset', 'user.name')
    git(dir, 'config', '--unset', 'user.email')
    write(dir, 'b.txt')
    await stage(dir, null)
    expect(await commit(dir, 'sem nome')).toMatchObject({ ok: false, kind: 'error' })
  })

  it('a fila do repo segue a ordem das chamadas', async () => {
    const dir = seeded()
    write(dir, 'b.txt')
    const [staged, done] = await Promise.all([stage(dir, null), commit(dir, 'na fila')])
    expect(staged.ok).toBe(true)
    expect(done).toMatchObject({ ok: true })
  })
})

function cloned(): { remote: string; a: string; b: string } {
  const remote = join(base, `remoto${count++}.git`)
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote])
  const clone = (): string => {
    const dir = join(base, `clone${count++}`)
    execFileSync('git', ['clone', '-q', remote, dir], { stdio: 'pipe' })
    configure(dir)
    return dir
  }
  const a = clone()
  write(a, 'a.txt')
  git(a, 'add', '-A')
  git(a, 'commit', '-qm', 'base')
  git(a, 'push', '-q', '-u', 'origin', 'main')
  return { remote, a, b: clone() }
}

function commitFile(dir: string, name: string, text?: string): void {
  write(dir, name, text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-qm', name)
}

function counts(result: GitOpResult): { ahead: number; behind: number; upstream: string | null } {
  const status = result.status
  if (!status?.ok) throw new Error(`sem status: ${JSON.stringify(result)}`)
  return { ahead: status.ahead, behind: status.behind, upstream: status.upstream }
}

describe('remoto', () => {
  it('escolhe pushDefault, depois origin, depois o único', () => {
    expect(pickRemote(['a', 'origin'], 'a')).toBe('a')
    expect(pickRemote(['a', 'origin'], 'sumiu')).toBe('origin')
    expect(pickRemote(['a'], '')).toBe('a')
    expect(pickRemote(['a', 'b'], '')).toBeNull()
    expect(pickRemote([], '')).toBeNull()
  })

  it('publish cria a branch no remoto e liga o upstream', async () => {
    const { a, remote } = cloned()
    git(a, 'switch', '-qc', 'feature/x')
    commitFile(a, 'b.txt')
    expect(await push(a)).toMatchObject({ ok: false, kind: 'no-upstream' })
    const result = await publish(a)
    expect(result).toMatchObject({ ok: true })
    expect(counts(result)).toEqual({ ahead: 0, behind: 0, upstream: 'origin/feature/x' })
    expect(git(remote, 'rev-parse', 'feature/x')).toBe(git(a, 'rev-parse', 'HEAD'))
  })

  it('publish recusa vários remotos sem origin; segue remote.pushDefault', async () => {
    const { a, remote } = cloned()
    git(a, 'remote', 'rename', 'origin', 'um')
    git(a, 'remote', 'add', 'dois', remote)
    git(a, 'switch', '-qc', 'nova')
    expect(await publish(a)).toMatchObject({ ok: false, kind: 'no-remote', output: /terminal/ })
    git(a, 'config', 'remote.pushDefault', 'dois')
    expect(counts(await publish(a)).upstream).toBe('dois/nova')
  })

  it('push conta os commits; em dia não chama o remoto', async () => {
    const { a } = cloned()
    commitFile(a, 'b.txt')
    commitFile(a, 'c.txt')
    const result = await push(a)
    expect(result).toMatchObject({ ok: true, count: 2 })
    expect(counts(result).ahead).toBe(0)
    expect(await push(a)).toMatchObject({ ok: true, count: 0, skipped: true })
  })

  it('push divergido busca e devolve o atraso real; pre-receive é recusa', async () => {
    const { a, b, remote } = cloned()
    commitFile(b, 'b.txt')
    git(b, 'push', '-q')
    commitFile(a, 'c.txt')
    const diverged = await push(a)
    expect(diverged).toMatchObject({ ok: false, kind: 'diverged', output: /fetch first/ })
    expect(counts(diverged)).toMatchObject({ ahead: 1, behind: 1 })

    writeFileSync(join(remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho proibido\nexit 1\n', {
      mode: 0o755
    })
    commitFile(b, 'd.txt')
    expect(await push(b)).toMatchObject({ ok: false, kind: 'rejected', output: /proibido/ })
  })

  it('fetch traz o atraso; o automático pula dentro de 5 min e sem remoto', async () => {
    const { a, b } = cloned()
    commitFile(b, 'b.txt')
    git(b, 'push', '-q')
    const fetched = await fetchRemote(a)
    expect(fetched).toMatchObject({ ok: true })
    expect(counts(fetched).behind).toBe(1)
    expect(await fetchRemote(a, { auto: true })).toMatchObject({ ok: true, skipped: true })
    expect(await fetchRemote(seeded())).toMatchObject({ ok: true, skipped: true })
  })

  it('fetch sem upstream busca no remoto escolhido', async () => {
    const { a, b } = cloned()
    git(a, 'switch', '-qc', 'solta')
    commitFile(b, 'b.txt')
    git(b, 'push', '-q')
    expect(await fetchRemote(a)).toMatchObject({ ok: true })
    expect(git(a, 'rev-parse', 'origin/main')).toBe(git(b, 'rev-parse', 'HEAD'))
  })

  it('pull só fast-forward: atualiza, em dia, divergido e mudança local', async () => {
    const { a, b } = cloned()
    commitFile(b, 'b.txt')
    git(b, 'push', '-q')
    const pulled = await pull(a)
    expect(pulled).toMatchObject({ ok: true, count: 1 })
    expect(counts(pulled).behind).toBe(0)
    expect(await pull(a)).toMatchObject({ ok: true, count: 0 })

    commitFile(b, 'a.txt', 'remoto\n')
    git(b, 'push', '-q')
    write(a, 'a.txt', 'local\n')
    write(a, 'novo.txt')
    expect(await pull(a)).toMatchObject({ ok: false, kind: 'local-changes', files: ['a.txt'] })

    git(a, 'checkout', '-q', '--', 'a.txt')
    commitFile(a, 'c.txt')
    const diverged = await pull(a)
    expect(diverged).toMatchObject({ ok: false, kind: 'diverged' })
    expect(counts(diverged)).toMatchObject({ ahead: 1, behind: 1 })
  })

  it('offline sem rede externa; o automático não repete', async () => {
    const dir = seeded()
    git(dir, 'remote', 'add', 'origin', 'https://127.0.0.1:1/x.git')
    expect(await fetchRemote(dir, { auto: true })).toMatchObject({ ok: false, kind: 'offline' })
    expect(await fetchRemote(dir, { auto: true })).toMatchObject({ ok: true, skipped: true })
    expect(await fetchRemote(dir)).toMatchObject({ ok: false, kind: 'offline' })
  })

  it('ssh roda em BatchMode sobre o core.sshCommand', async () => {
    const dir = seeded()
    const log = join(base, 'ssh-args.txt')
    const fake = join(base, 'ssh-falso', 'ssh')
    mkdirSync(join(base, 'ssh-falso'))
    writeFileSync(
      fake,
      `#!/bin/sh\necho "$@" > ${log}\necho "ssh: connect to host x port 22: Connection refused" >&2\nexit 255\n`,
      { mode: 0o755 }
    )
    git(dir, 'config', 'core.sshCommand', fake)
    git(dir, 'remote', 'add', 'origin', 'ssh://git@127.0.0.1:1/x.git')
    expect(await fetchRemote(dir)).toMatchObject({ ok: false, kind: 'offline' })
    expect(readFileSync(log, 'utf8')).toMatch(/-o BatchMode=yes -o ConnectTimeout=15/)
  })
})
