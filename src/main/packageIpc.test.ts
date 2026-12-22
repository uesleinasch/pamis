import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportPreview, ImportResult, PackageResult } from '@shared/packageTypes'
import type { SqliteLike } from './tagQueries'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  showSaveDialog: vi.fn(),
  showOpenDialog: vi.fn(),
  refresh: vi.fn(),
  db: null as unknown
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '9.9.9' },
  ipcMain: { handle: (channel: string, fn: never) => h.handlers.set(channel, fn) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showSaveDialog: h.showSaveDialog, showOpenDialog: h.showOpenDialog }
}))
vi.mock('./database', () => ({ workflowDb: () => h.db }))
vi.mock('./workflowService', () => ({ refreshWorkflows: h.refresh }))
vi.mock('./claudeDiscovery', async (original) => ({
  ...(await original<typeof import('./claudeDiscovery')>()),
  discoverInstalledClaude: () => ({ agents: [], skills: [] })
}))

const { registerPackageIpc } = await import('./packageIpc')
const { ensureTeamSchema } = await import('./teamQueries')
const { createSkill, ensureWorkflowSchema, listSkills } = await import('./workflowQueries')

registerPackageIpc()
const invoke = (channel: string, ...args: unknown[]): Promise<unknown> =>
  h.handlers.get(channel)!({ sender: {} }, ...args)

let dir = ''
let skill = 0

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pamis-pacote-'))
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, working_dir TEXT, status TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT);
  `)
  const db: SqliteLike = { prepare: (sql) => raw.prepare(sql), transaction: (fn) => fn }
  h.db = db
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  skill = createSkill(db, { name: 'Revisão de código', body: 'Revise.' }).id
  h.showSaveDialog.mockReset()
  h.showOpenDialog.mockReset()
  h.refresh.mockReset()
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const choose = (filePath: string): void => {
  h.showSaveDialog.mockResolvedValue({ canceled: false, filePath })
}

describe('package:export', () => {
  it('sugere o nome do item e grava o mesmo conteúdo da prévia', async () => {
    const path = join(dir, 'x.pamis.json')
    choose(path)
    expect(await invoke('package:export', { kind: 'skill', id: skill })).toEqual({
      ok: true,
      data: { path }
    })
    expect(h.showSaveDialog.mock.calls[0][0].defaultPath).toBe('revisao-de-codigo.pamis.json')
    const file = JSON.parse(readFileSync(path, 'utf8'))
    expect(file).toEqual({
      format: 'pamis-package',
      version: 1,
      app_version: '9.9.9',
      exported_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
      root: 'skill-1',
      teams: [],
      workflows: [],
      agents: [],
      skills: [
        { ref: 'skill-1', team: null, name: 'Revisão de código', description: '', body: 'Revise.' }
      ]
    })
    const preview = (await invoke('package:preview', { kind: 'skill', id: skill })) as {
      data: { items: { ref: string }[] }
    }
    expect(preview.data.items.map((i) => i.ref)).toEqual(['skill-1'])
  })

  it('cancelar o diálogo devolve null e não grava', async () => {
    h.showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
    expect(await invoke('package:export', { kind: 'skill', id: skill })).toEqual({
      ok: true,
      data: null
    })
  })

  it.skipIf(process.getuid?.() === 0)('pasta sem permissão vira io com a pasta', async () => {
    const locked = join(dir, 'fechada')
    mkdirSync(locked)
    chmodSync(locked, 0o500)
    choose(join(locked, 'x.pamis.json'))
    expect(await invoke('package:export', { kind: 'skill', id: skill })).toEqual({
      ok: false,
      reason: 'io',
      message: `Sem permissão para gravar em ${locked}. Escolha outra pasta.`
    })
  })

  it('outra falha de escrita também vira io, sem culpar a permissão', async () => {
    const gone = join(dir, 'sumiu')
    choose(join(gone, 'x.pamis.json'))
    expect(await invoke('package:export', { kind: 'skill', id: skill })).toEqual({
      ok: false,
      reason: 'io',
      message: `Não foi possível gravar em ${gone}. Escolha outra pasta.`
    })
    expect(existsSync(gone)).toBe(false)
  })

  it('texto acima do limite é recusado já na prévia e não abre o diálogo', async () => {
    const id = createSkill(h.db as SqliteLike, { name: 'enorme', body: 'a'.repeat(100_001) }).id
    for (const channel of ['package:preview', 'package:export']) {
      expect(await invoke(channel, { kind: 'skill', id })).toMatchObject({
        ok: false,
        reason: 'too_large',
        message: expect.stringContaining('da skill enorme')
      })
    }
    expect(h.showSaveDialog).not.toHaveBeenCalled()
  })

  it('item que sumiu é recusado sem abrir o diálogo', async () => {
    expect(await invoke('package:export', { kind: 'skill', id: 404 })).toMatchObject({
      ok: false,
      reason: 'not_found'
    })
    expect(h.showSaveDialog).not.toHaveBeenCalled()
  })
})

describe('entrada do renderer', () => {
  it.each([
    null,
    { kind: 'skill' },
    { kind: 'projeto', id: 1 },
    { kind: 'skill', id: '1' },
    { kind: 'skill', id: 1, path: '/etc/passwd' }
  ])('%j é recusada nos dois canais', async (input) => {
    for (const channel of ['package:preview', 'package:export']) {
      await expect((async () => invoke(channel, input))()).rejects.toThrow('Entrada inválida')
    }
    expect(h.showSaveDialog).not.toHaveBeenCalled()
  })
})

describe('package:open e package:import', () => {
  const pack = (name: string): string => {
    const path = join(dir, `${name}.pamis.json`)
    const skills = [{ ref: 'skill-1', team: null, name, description: '', body: 'Texto.' }]
    const header = { format: 'pamis-package', version: 1, app_version: '1', exported_at: '' }
    const content = { root: 'skill-1', teams: [], workflows: [], agents: [], skills }
    writeFileSync(path, JSON.stringify({ ...header, ...content }))
    return path
  }
  const open = (path: string | null): Promise<PackageResult<ImportPreview | null>> => {
    h.showOpenDialog.mockResolvedValue({ canceled: !path, filePaths: path ? [path] : [] })
    return invoke('package:open') as Promise<PackageResult<ImportPreview | null>>
  }
  const tokenOf = async (path: string): Promise<string> => {
    const result = await open(path)
    if (!result.ok || !result.data) throw new Error('não abriu')
    return result.data.token
  }
  const importing = async (input: object): Promise<PackageResult<ImportResult>> =>
    (await invoke('package:import', {
      choices: {},
      keep_permissions: false,
      ...input
    })) as PackageResult<ImportResult>
  const names = (): string[] => listSkills(h.db as SqliteLike).map((s) => s.name)
  const expired = {
    ok: false,
    reason: 'expired',
    message: 'Nada foi gravado. Escolha o arquivo de novo para importar.'
  }

  it('abre, mostra a prévia sem gravar, importa, avisa as telas uma vez e gasta o token', async () => {
    const token = await tokenOf(pack('tdd'))
    expect(names()).toEqual(['Revisão de código'])
    expect(await importing({ token })).toMatchObject({ ok: true, data: { created: { skill: 1 } } })
    expect(names()).toEqual(['Revisão de código', 'tdd'])
    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(await importing({ token })).toEqual(expired)
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it('cancelar devolve null; arquivo ruim devolve o motivo, e nada é gravado', async () => {
    expect(await open(null)).toEqual({ ok: true, data: null })
    const bad = join(dir, 'ruim.json')
    writeFileSync(bad, '{')
    expect(await open(bad)).toMatchObject({ ok: false, reason: 'invalid' })
    expect(names()).toEqual(['Revisão de código'])
  })

  it('abrir outro pacote vence o token do anterior', async () => {
    const first = await tokenOf(pack('a'))
    const second = await tokenOf(pack('b'))
    expect(await importing({ token: first })).toEqual(expired)
    expect(await importing({ token: second })).toMatchObject({ ok: true })
    expect(names()).toEqual(['Revisão de código', 'b'])
  })

  it('depois de falhar ao gravar, o mesmo token serve para tentar de novo', async () => {
    const token = await tokenOf(pack('tdd'))
    const db = h.db as SqliteLike
    db.prepare(
      `CREATE TRIGGER quebra BEFORE INSERT ON agent_skills BEGIN SELECT RAISE(ABORT, 'x'); END`
    ).run()
    expect(await importing({ token })).toMatchObject({ ok: false, reason: 'io' })
    expect(h.refresh).not.toHaveBeenCalled()
    db.prepare('DROP TRIGGER quebra').run()
    expect(await importing({ token })).toMatchObject({ ok: true })
  })

  it.each([
    { token: 1 },
    { choices: { 'skill-1': 'apagar' } },
    { choices: { __proto: 'usar' } },
    { keep_permissions: 'sim' },
    { path: '/etc/passwd' }
  ])('entrada %j é recusada', async (extra) => {
    const token = await tokenOf(pack('tdd'))
    await expect(importing({ token, ...extra })).rejects.toThrow('Entrada inválida')
    expect(names()).toEqual(['Revisão de código'])
  })
})
