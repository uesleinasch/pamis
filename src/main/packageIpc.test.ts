import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SqliteLike } from './tagQueries'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
  showSaveDialog: vi.fn(),
  db: null as unknown
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '9.9.9' },
  ipcMain: { handle: (channel: string, fn: never) => h.handlers.set(channel, fn) },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showSaveDialog: h.showSaveDialog }
}))
vi.mock('./database', () => ({ workflowDb: () => h.db }))
vi.mock('./claudeDiscovery', async (original) => ({
  ...(await original<typeof import('./claudeDiscovery')>()),
  discoverInstalledClaude: () => ({ agents: [], skills: [] })
}))

const { registerPackageIpc } = await import('./packageIpc')
const { ensureTeamSchema } = await import('./teamQueries')
const { createSkill, ensureWorkflowSchema } = await import('./workflowQueries')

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
