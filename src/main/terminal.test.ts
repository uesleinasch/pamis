import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TerminalCreateResult } from '@shared/types'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  openPath: vi.fn(),
  cwd: '',
  exit: null as ((event: { exitCode: number }) => void) | null
}))

vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: never) => h.handlers.set(channel, fn) },
  dialog: {},
  shell: { openPath: h.openPath }
}))
vi.mock('./database', () => ({
  getTask: () => ({ name: 'Task', working_dir: h.cwd, start_command: null })
}))
vi.mock('./workflowService', () => ({}))
vi.mock('node-pty', () => ({
  spawn: () => ({
    process: 'sh',
    onData: () => undefined,
    onExit: (listener: typeof h.exit) => (h.exit = listener),
    write: () => undefined,
    resize: () => undefined,
    kill: () => undefined
  })
}))

const { killAllTerminals, registerTerminalIpc } = await import('./terminal')

registerTerminalIpc(() => null)
const invoke = (channel: string, ...args: unknown[]): unknown =>
  h.handlers.get(channel)!({}, ...args)
const openDirectory = (id: unknown): unknown => invoke('terminal:openDirectory', id)

let root = ''
let id = ''

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pamis-terminal-'))
  h.cwd = join(root, 'projeto')
  mkdirSync(h.cwd)
  h.openPath.mockReset().mockResolvedValue('')
  const created = (await invoke(
    'terminal:create',
    { kind: 'task', id: 1 },
    {}
  )) as TerminalCreateResult
  if (!created.ok) throw new Error(created.error)
  id = created.session.id
})

afterEach(() => {
  killAllTerminals()
  rmSync(root, { recursive: true, force: true })
})

describe('terminal:openDirectory', () => {
  it('abre exatamente a pasta em que a sessão começou, mesmo se a da task mudou', async () => {
    const opened = h.cwd
    h.cwd = root
    expect(await openDirectory(id)).toBe('')
    expect(h.openPath.mock.calls).toEqual([[opened]])
  })

  it('funciona depois do fim do processo', async () => {
    h.exit!({ exitCode: 0 })
    expect(await openDirectory(id)).toBe('')
    expect(h.openPath.mock.calls).toEqual([[h.cwd]])
  })

  it('recusa pasta apagada ou trocada por arquivo', async () => {
    const message = `O diretório não existe ou não é uma pasta: ${h.cwd}`
    rmSync(h.cwd, { recursive: true })
    expect(await openDirectory(id)).toBe(message)
    writeFileSync(h.cwd, '')
    expect(await openDirectory(id)).toBe(message)
    expect(h.openPath).not.toHaveBeenCalled()
  })

  it('recusa id desconhecido, caminho no lugar do id e valor que não é texto', async () => {
    for (const bad of ['t1-999', h.cwd, '/', '', undefined, null, 1, [id], { id }])
      expect(await openDirectory(bad)).toBe('Terminal não encontrado.')
    expect(h.openPath).not.toHaveBeenCalled()
  })

  it('repassa o erro do sistema', async () => {
    h.openPath.mockResolvedValue('Failed to open path')
    expect(await openDirectory(id)).toBe('Não foi possível abrir o diretório: Failed to open path')
  })
})
