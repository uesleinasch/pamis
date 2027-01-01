import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Task } from '@shared/types'
import { createConfirmStore } from '../confirmGuard'
import type { ToolContext } from '../toolContext'
import * as database from '../../database'
import { registerBriefingTools } from './briefing'
import { registerTaskTools } from './tasks'
import { registerWorkSessionTools } from './workSession'

vi.mock('../../database', () => {
  const none = (): unknown[] => []
  return {
    addTaskHistory: vi.fn(),
    countTasks: () => 0,
    getActiveTimeEntry: () => undefined,
    getLastCheckpointsFor: () => new Map(),
    getSessionOpenings: none,
    getSubtasks: vi.fn(none),
    getTask: vi.fn(),
    getTaskDependencies: none,
    getTaskDependents: none,
    getTaskHistory: none,
    getTaskLastCheckpoint: () => null,
    getTaskLastSession: () => null,
    getTasksForDate: none,
    getTimeBlocksForDate: none,
    getTimeEntries: none,
    listOpenTasksWithWorkingDir: none,
    listProjects: none,
    listRunningTasks: none,
    listTasks: none,
    listTasksInProgress: vi.fn(none),
    workflowDb: () => ({})
  }
})
vi.mock('../../teamIntake', () => ({ taskTeamState: () => null }))
vi.mock('../../repoNeighbors', () => ({ repoNeighbors: async () => [] }))
vi.mock('../../memoryService', () => ({ countDelivery: vi.fn() }))
vi.mock('../../memorySuggestionService', () => ({ suggestFromTask: vi.fn() }))
vi.mock('../effects', () => ({
  afterTaskWrite: vi.fn(),
  changeTaskStatus: vi.fn(),
  startTaskTimer: vi.fn()
}))
vi.mock('./findings', () => ({ currentIn: () => () => true, openFindings: () => [] }))
vi.mock('./projectMemory', () => ({
  factFolder: () => null,
  memoryFor: () => [],
  projectOf: () => null
}))

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

const registered = new Map<string, Handler>()
const server = {
  registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
} as unknown as McpServer
registerTaskTools(server, {
  caller: { kind: 'user' },
  confirmStore: createConfirmStore()
} as ToolContext)
registerWorkSessionTools(server)
registerBriefingTools(server)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(name: string, args: Record<string, unknown>): Promise<any> {
  const [first] = (await registered.get(name)!(args)).content
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const MODE = '{"model":"claude-fable-5-2","subagents":true,"max_subagents":2}'
const LINE =
  'Modelo: Fable 5.2. Se a sessão principal não roda nele, ela delega a execução ao agente pamis-fable-5-2 (subagent_type pamis-fable-5-2), sem o parâmetro model. No máximo 2 subagentes ao mesmo tempo. Commit, push e merge na sessão principal.'

function given(modes: Partial<Task>): void {
  const task = { id: 5, name: 'Análise', status: 'executando', ...modes } as Task
  vi.mocked(database.getTask).mockReturnValue(task)
  vi.mocked(database.listTasksInProgress).mockReturnValue([task])
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe.each([
  ['da própria task', { work_mode: MODE }],
  ['da task pai', { parent_work_mode: MODE }],
  ['do projeto', { project_work_mode: MODE }]
])('modo de trabalho %s', (_, modes) => {
  beforeEach(() => given(modes))

  it.each([
    ['work_session', { action: 'start', task_id: 5 }],
    ['get_task', { id: 5 }]
  ])('%s começa pelo resumo', async (name, args) => {
    const reply = await call(name, args)
    expect(Object.entries(reply)[0]).toEqual(['work_mode_summary', LINE])
    const { work_mode } = reply.reading ?? reply
    expect(work_mode.instructions[0]).toMatch(/^Modelo: Fable 5\.2 \(claude-fable-5-2\)/)
    expect(reply.reading ?? {}).not.toHaveProperty('work_mode_summary')
  })

  it('a cápsula traz o resumo logo depois do título', async () => {
    const { capsule } = await call('task_capsule', { task_id: 5 })
    expect(capsule.split('\n').slice(0, 2)).toEqual([
      '# Cápsula da task #5: Análise',
      `Modo de trabalho: ${LINE}`
    ])
  })

  it('o briefing traz o resumo na task em executando', async () => {
    const { executando } = await call('briefing', {})
    expect(executando.items).toMatchObject([{ id: 5, work_mode_summary: LINE }])
  })
})

it('sem modo de trabalho, nenhuma resposta ganha o campo', async () => {
  given({})
  const replies = [
    await call('work_session', { action: 'start', task_id: 5 }),
    await call('get_task', { id: 5 }),
    await call('task_capsule', { task_id: 5 }),
    await call('briefing', {})
  ]
  expect(replies[0].task.id).toBe(5)
  expect(JSON.stringify(replies)).not.toMatch(/work_mode|Modo de trabalho/)
})
