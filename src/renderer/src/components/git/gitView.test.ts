import { describe, expect, it } from 'vitest'
import type { GitFile, GitStatus } from '@shared/gitTypes'
import {
  changedCount,
  commitBlock,
  commitOutcome,
  commitsText,
  emptyView,
  fetchTip,
  fileKey,
  nextSelection,
  opAlert,
  opNotice,
  splitPath,
  syncBlock
} from './gitView'

function file(path: string, staged: boolean, extra: Partial<GitFile> = {}): GitFile {
  return { path, status: 'M', staged, binary: false, additions: 1, deletions: 0, ...extra }
}

function status(extra: Partial<GitStatus> = {}): GitStatus {
  return {
    ok: true,
    root: '/repo',
    branch: 'main',
    head: 'a1b2c3d',
    initial: false,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    remotes: ['origin'],
    lastFetch: null,
    files: [],
    truncated: false,
    ...extra
  }
}

describe('nextSelection', () => {
  const files = [file('a.ts', true), file('b.ts', false)]

  it('mantém o arquivo que continua no mesmo grupo', () => {
    expect(nextSelection(files, 'changes:b.ts')).toBe('changes:b.ts')
  })

  it('segue o arquivo que mudou de grupo', () => {
    expect(nextSelection(files, 'changes:a.ts')).toBe('staged:a.ts')
  })

  it('solta a seleção quando o arquivo some', () => {
    expect(nextSelection(files, 'staged:c.ts')).toBeNull()
    expect(nextSelection(files, null)).toBeNull()
  })

  it('aceita caminho com dois-pontos', () => {
    const odd = [file('x:y.ts', true)]
    expect(nextSelection(odd, 'changes:x:y.ts')).toBe(fileKey(odd[0]))
  })
})

describe('textos da aba Git', () => {
  it('conta commits no singular e no plural', () => {
    expect(commitsText(1)).toBe('1 commit')
    expect(commitsText(3)).toBe('3 commits')
  })

  it('separa pasta e nome', () => {
    expect(splitPath('docs/ui/a.md')).toEqual(['docs/ui', 'a.md'])
    expect(splitPath('a.md')).toEqual(['', 'a.md'])
  })

  it('conta arquivos uma vez mesmo nos dois grupos', () => {
    const s = status({ files: [file('a', true), file('a', false), file('b', false)] })
    expect(changedCount(s)).toBe(2)
    expect(changedCount({ ok: false, reason: 'no-dir' })).toBe(0)
    expect(changedCount(undefined)).toBe(0)
  })

  it('trava a sincronia sem branch ou sem remoto', () => {
    expect(syncBlock(status({ branch: null }))).toMatch(/HEAD solto/)
    expect(syncBlock(status({ remotes: [] }))).toBe('Este repositório não tem remoto.')
    expect(syncBlock(status())).toBeNull()
  })

  it('mostra o último fetch', () => {
    const now = 10 * 60_000
    expect(fetchTip(status(), now)).toBe('Nenhum fetch ainda')
    expect(fetchTip(status({ lastFetch: now - 3 * 60_000 }), now)).toBe('Último fetch há 3 min')
    expect(fetchTip(status({ lastFetch: now }), now)).toBe('Último fetch agora mesmo')
    expect(fetchTip(status({ remotes: [] }), now)).toBe('Reler a pasta')
  })

  it('bloqueia o commit sem Staged Changes ou sem mensagem', () => {
    expect(commitBlock(0, 'x')).toMatch(/Nada em Staged Changes/)
    expect(commitBlock(1, '  ')).toBe('Escreva a mensagem do commit.')
    expect(commitBlock(1, 'feat: x')).toBeNull()
  })

  it('escolhe o vazio pelo motivo', () => {
    expect(emptyView('no-dir')).toMatchObject({ action: 'choose', showDir: false })
    expect(emptyView('dir-missing')).toMatchObject({ action: 'choose', showDir: true })
    expect(emptyView('not-repo')).toMatchObject({ action: 'terminal' })
    expect(emptyView('git-missing').action).toBeNull()
    expect(emptyView('error').action).toBe('retry')
  })
})

describe('avisos das operações', () => {
  it('fetch pulado sem remoto ou com vários remotos só relê', () => {
    const none = opNotice('fetch', {
      ok: true,
      skipped: true,
      status: status({ upstream: null, remotes: [] })
    })
    expect(none).toEqual({ type: 'info', text: 'Pasta relida. Este repositório não tem remoto.' })
    const many = opNotice('fetch', {
      ok: true,
      skipped: true,
      status: status({ upstream: null, remotes: ['a', 'b'] })
    })
    expect(many.text).toMatch(/nenhum se chama origin/)
  })

  it('fetch feito conta o que chegou', () => {
    expect(opNotice('fetch', { ok: true, status: status({ behind: 3 }) }).text).toBe(
      'Fetch feito: 3 commits para receber.'
    )
    expect(opNotice('fetch', { ok: true, status: status() }).text).toBe(
      'Fetch feito: nada de novo no remoto.'
    )
  })

  it('pull e push contam os commits', () => {
    expect(opNotice('pull', { ok: true, count: 1, status: status() }).text).toBe(
      'Pull feito: 1 commit recebido.'
    )
    expect(opNotice('pull', { ok: true, count: 0, status: status() }).text).toMatch(
      /já está em dia/
    )
    expect(opNotice('push', { ok: true, count: 2, status: status() }).text).toBe(
      'Push feito: 2 commits enviados.'
    )
  })

  it('branch divergida manda ao terminal com as contagens', () => {
    const view = opAlert('push', {
      ok: false,
      kind: 'diverged',
      status: status({ ahead: 1, behind: 3 })
    })
    expect(view.title).toBe('O push foi recusado.')
    expect(view.text).toContain('3 commits para receber e 1 para enviar')
    expect(view.terminal).toBe(true)
    expect(opAlert('pull', { ok: false, kind: 'diverged' }).title).toBe('O pull não foi feito.')
  })

  it('sem conexão e repositório ocupado não oferecem terminal', () => {
    expect(opAlert('fetch', { ok: false, kind: 'offline' })).toMatchObject({
      title: 'O fetch falhou.',
      terminal: false
    })
    expect(opAlert('pull', { ok: false, kind: 'locked' })).toMatchObject({
      title: 'O pull não foi feito.',
      terminal: false
    })
  })

  it('login, recusa do remoto, alterações locais e erro', () => {
    expect(opAlert('push', { ok: false, kind: 'auth' }).text).toBe(
      'Faça o primeiro push pelo terminal.'
    )
    expect(opAlert('fetch', { ok: false, kind: 'auth' }).text).toBe(
      'Faça o primeiro acesso pelo terminal.'
    )
    expect(opAlert('push', { ok: false, kind: 'rejected' }).text).toMatch(/não aceitou o push/)
    const local = opAlert('pull', { ok: false, kind: 'local-changes', files: ['a', 'b'] })
    expect(local.files).toEqual(['a', 'b'])
    expect(opAlert('fetch', { ok: false, kind: 'error', output: 'x' })).toMatchObject({
      title: 'O fetch falhou.',
      output: 'x'
    })
  })

  it('publish sem remoto distingue nenhum de vários sem origin', () => {
    const many = opAlert('publish', {
      ok: false,
      kind: 'no-remote',
      status: status({ upstream: null, remotes: ['a', 'b'] })
    })
    expect(many).toMatchObject({ title: 'O publish não foi feito.', terminal: true })
    const none = opAlert('publish', {
      ok: false,
      kind: 'no-remote',
      status: status({ upstream: null, remotes: [] })
    })
    expect(none.text).toBe('Este repositório não tem remoto.')
  })

  it('commit recusado, falho, ocupado e feito', () => {
    expect(commitOutcome({ ok: true, hash: 'a1b2c3d', status: status() })).toEqual({
      kind: 'done',
      hash: 'a1b2c3d'
    })
    const hook = commitOutcome({ ok: false, kind: 'hook-failed', output: 'husky' })
    expect(hook.kind === 'alert' && hook.view.title).toBe('O commit foi recusado.')
    const error = commitOutcome({ ok: false, kind: 'error' })
    expect(error.kind === 'alert' && error.view.title).toBe('O commit falhou.')
    const locked = commitOutcome({ ok: false, kind: 'locked' })
    expect(locked.kind === 'message' && locked.text).toMatch(/^O commit não foi feito\./)
  })
})
