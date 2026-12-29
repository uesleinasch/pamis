import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { createConfirmStore } from '../confirmGuard'
import type { ToolContext } from '../toolContext'
import * as db from '../../database'
import * as service from '../../workflowService'
import { registerStructureTools } from './structure'
import { registerTaskTools } from './tasks'

vi.mock('../../database', () => ({
  atomically: (fn: () => unknown) => fn(),
  createTaskWithSubtasks: vi.fn(() => ({ parent: { id: 9 }, subtasks: [] })),
  getTask: vi.fn(() => ({ id: 5, status: 'inbox', project_id: null })),
  listProjects: () => [{ id: 1, name: 'Site' }],
  setTaskWorkspace: vi.fn(),
  updateProject: vi.fn(),
  updateTask: vi.fn(),
  workflowDb: () => ({ prepare: () => ({ all: () => [{ id: 2, name: 'Ops' }] }) })
}))
vi.mock('../../teamQueries', () => ({ listTeams: () => [{ id: 2, name: 'Ops' }] }))
vi.mock('../effects', () => ({
  afterTaskWrite: vi.fn(),
  broadcastRefresh: vi.fn(),
  recordOperation: vi.fn()
}))
vi.mock('../../workflowService', () => ({
  assignTaskToTeam: vi.fn(),
  getTeam: () => ({ id: 2, name: 'Ops' }),
  projectDirChanges: vi.fn(),
  taskDirChanges: vi.fn(() => []),
  teamIntakeDirChanges: vi.fn()
}))

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function tools(): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  const ctx = { caller: { kind: 'user' }, confirmStore: createConfirmStore() } as ToolContext
  registerStructureTools(server, ctx)
  registerTaskTools(server, ctx)
  return registered
}

function body(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const CHANGE = 'permissão total na pasta /nova (workflow "Deploy")'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('manage_structure: pasta do projeto', () => {
  const update = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    entity: 'project',
    action: 'update',
    target: 1,
    fields: { working_dir: '/nova' },
    ...extra
  })

  it('pede confirmação quando muda a pasta de workflow com permissão total', async () => {
    vi.mocked(service.projectDirChanges).mockReturnValue([CHANGE])
    const manage = tools().get('manage_structure')!
    const first = body(await manage(update()))
    expect(first).toMatchObject({ code: 'needs_confirmation', preview: { changes: [CHANGE] } })
    expect(first.message).toContain('projeto "Site"')
    expect(db.updateProject).not.toHaveBeenCalled()

    const dryRun = vi.mocked(service.projectDirChanges).mock.calls[0]
    expect(dryRun[0]).toBe(1)
    dryRun[1]()
    expect(db.updateProject).toHaveBeenCalledWith(1, { working_dir: '/nova' })
    vi.mocked(db.updateProject).mockClear()

    const other = await manage(
      update({ fields: { working_dir: '/outra' }, confirm_token: first.confirm_token })
    )
    expect(body(other).code).toBe('invalid_token')
    const token = body(await manage(update())).confirm_token
    const done = await manage(update({ confirm_token: token }))
    expect(done.isError).toBeUndefined()
    expect(db.updateProject).toHaveBeenCalledWith(1, { working_dir: '/nova' })
  })

  it('sem workflow com permissão total afetado, grava direto', async () => {
    vi.mocked(service.projectDirChanges).mockReturnValue([])
    const done = await tools().get('manage_structure')!(update())
    expect(done.isError).toBeUndefined()
    expect(db.updateProject).toHaveBeenCalledWith(1, { working_dir: '/nova' })
  })

  it('não confere pasta quando working_dir não muda', async () => {
    await tools().get('manage_structure')!(update({ fields: { color: '#fff' } }))
    expect(service.projectDirChanges).not.toHaveBeenCalled()
    expect(db.updateProject).toHaveBeenCalledWith(1, { color: '#fff' })
  })
})

describe('entrega ao time pelo MCP', () => {
  it('update_task pede confirmação antes de entregar ao time', async () => {
    vi.mocked(service.teamIntakeDirChanges).mockReturnValue([CHANGE])
    const updateTask = tools().get('update_task')!
    const first = body(await updateTask({ id: 5, team: 'Ops', working_dir: '/nova' }))
    expect(first).toMatchObject({ code: 'needs_confirmation', preview: { changes: [CHANGE] } })
    expect(first.message).toContain('time "Ops"')
    expect(service.assignTaskToTeam).not.toHaveBeenCalled()
    expect(db.setTaskWorkspace).not.toHaveBeenCalled()

    const [teamId, prepare] = vi.mocked(service.teamIntakeDirChanges).mock.calls[0]
    expect(teamId).toBe(2)
    expect(prepare()).toBe(5)
    expect(db.setTaskWorkspace).toHaveBeenCalledWith(5, { working_dir: '/nova' })

    const done = await updateTask({
      id: 5,
      team: 'Ops',
      working_dir: '/nova',
      confirm_token: first.confirm_token
    })
    expect(done.isError).toBeUndefined()
    expect(service.assignTaskToTeam).toHaveBeenCalledWith(5, 2, 'mcp')
  })

  it('update_task sem mudança de pasta entrega direto', async () => {
    vi.mocked(service.teamIntakeDirChanges).mockReturnValue([])
    const done = await tools().get('update_task')!({ id: 5, team: 2 })
    expect(done.isError).toBeUndefined()
    expect(service.assignTaskToTeam).toHaveBeenCalledWith(5, 2, 'mcp')
  })

  it('update_task tirando do time não confere pasta', async () => {
    await tools().get('update_task')!({ id: 5, team: null })
    expect(service.teamIntakeDirChanges).not.toHaveBeenCalled()
    expect(service.assignTaskToTeam).toHaveBeenCalledWith(5, null, 'mcp')
  })

  it('create_task pede confirmação antes de criar a task', async () => {
    vi.mocked(service.teamIntakeDirChanges).mockReturnValue([CHANGE])
    const first = body(await tools().get('create_task')!({ name: 'Nova', team: 'Ops' }))
    expect(first.code).toBe('needs_confirmation')
    expect(db.createTaskWithSubtasks).not.toHaveBeenCalled()
    const [, prepare] = vi.mocked(service.teamIntakeDirChanges).mock.calls[0]
    expect(prepare()).toBe(9)
  })
})

describe('pasta da task pelo MCP', () => {
  const DIR_CHANGE = { run_id: 63, workflow: 'Deploy', team: null, from: '/velha', to: '/nova' }

  it('update_task com working_dir pede confirmação quando muda a pasta de execução na fila', async () => {
    vi.mocked(service.taskDirChanges).mockReturnValue([DIR_CHANGE])
    const updateTask = tools().get('update_task')!
    const first = body(await updateTask({ id: 5, working_dir: '/nova' }))
    expect(first).toMatchObject({ code: 'needs_confirmation', preview: { changes: [CHANGE] } })
    expect(first.message).toContain('task #5')
    expect(service.taskDirChanges).toHaveBeenCalledWith(5, { working_dir: '/nova' })
    expect(db.setTaskWorkspace).not.toHaveBeenCalled()

    const done = await updateTask({
      id: 5,
      working_dir: '/nova',
      confirm_token: first.confirm_token
    })
    expect(done.isError).toBeUndefined()
    expect(db.setTaskWorkspace).toHaveBeenCalledWith(5, {
      working_dir: '/nova',
      start_command: undefined
    })
  })

  it('update_task com project confere a pasta antes de gravar', async () => {
    vi.mocked(service.taskDirChanges).mockReturnValue([DIR_CHANGE])
    const first = body(await tools().get('update_task')!({ id: 5, project: 'Site' }))
    expect(first.code).toBe('needs_confirmation')
    expect(service.taskDirChanges).toHaveBeenCalledWith(5, { project_id: 1 })
    expect(db.updateTask).not.toHaveBeenCalled()
  })

  it('sem execução afetada, grava direto; sem pasta nem projeto, não confere', async () => {
    vi.mocked(service.taskDirChanges).mockReturnValue([])
    const updateTask = tools().get('update_task')!
    expect((await updateTask({ id: 5, project: 1 })).isError).toBeUndefined()
    expect(db.updateTask).toHaveBeenCalledWith(5, { project_id: 1 })
    vi.mocked(service.taskDirChanges).mockClear()
    await updateTask({ id: 5, name: 'Outro' })
    expect(service.taskDirChanges).not.toHaveBeenCalled()
  })

  it('com time junto, um token só cobre a pasta da task e a entrada do time', async () => {
    vi.mocked(service.taskDirChanges).mockReturnValue([DIR_CHANGE])
    vi.mocked(service.teamIntakeDirChanges).mockReturnValue([])
    const updateTask = tools().get('update_task')!
    const first = body(await updateTask({ id: 5, team: 'Ops', working_dir: '/nova' }))
    expect(first).toMatchObject({ code: 'needs_confirmation', preview: { changes: [CHANGE] } })
    const done = await updateTask({
      id: 5,
      team: 'Ops',
      working_dir: '/nova',
      confirm_token: first.confirm_token
    })
    expect(done.isError).toBeUndefined()
    expect(service.assignTaskToTeam).toHaveBeenCalledWith(5, 2, 'mcp')
  })

  it('bulk_update_tasks recusa mover de projeto quando a pasta de execução na fila muda', async () => {
    vi.mocked(service.taskDirChanges).mockReturnValue([DIR_CHANGE])
    const refused = body(await tools().get('bulk_update_tasks')!({ ids: [5], project: 1 }))
    expect(refused.code).toBe('app_state')
    expect(refused.message).toContain('#5')
    expect(service.taskDirChanges).toHaveBeenCalledWith(5, { project_id: 1 })
  })
})

describe('pasta protegida pelo MCP', () => {
  type Def = { inputSchema: Record<string, { safeParse: (v: unknown) => { success: boolean } }> }

  function defs(): Map<string, Def> {
    const registered = new Map<string, Def>()
    const server = {
      registerTool: (name: string, def: Def) => registered.set(name, def)
    } as unknown as McpServer
    const ctx = { caller: { kind: 'user' }, confirmStore: createConfirmStore() } as ToolContext
    registerTaskTools(server, ctx)
    return registered
  }

  it('create_task e update_task recusam no schema, subpasta do HOME passa', () => {
    const all = defs()
    for (const name of ['create_task', 'update_task']) {
      const dir = all.get(name)!.inputSchema.working_dir
      expect(dir.safeParse('/etc').success).toBe(false)
      expect(dir.safeParse('/').success).toBe(false)
      expect(dir.safeParse('/srv/app').success).toBe(true)
    }
  })

  it('create_task e update_task recusam start_command destrutivo no schema', () => {
    const all = defs()
    for (const name of ['create_task', 'update_task']) {
      const command = all.get(name)!.inputSchema.start_command
      expect(command.safeParse('git reset --hard && npm run dev').success).toBe(false)
      expect(command.safeParse('rm -rf node_modules; npm i').success).toBe(false)
      expect(command.safeParse('npm run dev').success).toBe(true)
    }
  })

  it('manage_structure recusa a pasta do projeto sem gravar', async () => {
    const result = body(
      await tools().get('manage_structure')!({
        entity: 'project',
        action: 'update',
        target: 1,
        fields: { working_dir: '/etc/nginx' }
      })
    )
    expect(result.code).toBe('validation')
    expect(result.message).toMatch(/Pasta protegida/)
    expect(db.updateProject).not.toHaveBeenCalled()
    expect(service.projectDirChanges).not.toHaveBeenCalled()
  })
})
