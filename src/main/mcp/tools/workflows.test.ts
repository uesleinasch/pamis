import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { WorkflowRunDetail, WorkflowRunStepNode } from '@shared/types'
import type { McpCaller } from '../auth'
import { createConfirmStore } from '../confirmGuard'
import type { ToolContext } from '../toolContext'
import * as service from '../../workflowService'
import * as runner from '../../workflowRunner'
import { registerWorkflowTools } from './workflows'

vi.mock('../../database', () => ({ workflowDb: () => ({}) }))
const telemetryReport = vi.hoisted(() => vi.fn())
vi.mock('../../workflowQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflowQueries')>()),
  runTreeIds: () => [1, 5],
  stepTelemetryReport: telemetryReport
}))
vi.mock('../../teamQueries', () => ({
  listMembers: () => [{ id: 7, role: 'Revisor' }]
}))
vi.mock('../../workflowService', () => ({
  runWorkflow: vi.fn(),
  getWorkflow: vi.fn(),
  getTeam: vi.fn(),
  workflowRunDir: vi.fn(),
  listRuns: vi.fn(),
  getRunDetail: vi.fn(),
  getRunTimes: vi.fn(),
  readStepLog: vi.fn(),
  cancelWorkflowRun: vi.fn(),
  resumeWorkflowRun: vi.fn(),
  retryStoppedStep: vi.fn(),
  setRunAutoMode: vi.fn(),
  runRoute: (id: number) => `/workflows/runs/${id}`
}))
vi.mock('../../workflowRunner', () => ({ runMemberWorkflow: vi.fn() }))

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<CallToolResult>

function tools(caller: McpCaller = { kind: 'user' }): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  registerWorkflowTools(server, { caller, confirmStore: createConfirmStore() } as ToolContext)
  return registered
}

function body(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const step = (id: number, extra: Partial<WorkflowRunStepNode> = {}): WorkflowRunStepNode => ({
  id,
  run_id: 1,
  node_id: null,
  node_type: 'agente',
  member_id: null,
  parent_step_id: null,
  delegated_by_member_id: null,
  depth: 0,
  instruction: null,
  iteration: 0,
  status: 'ok',
  model: null,
  claude_session_id: 'sess',
  session_mode: 'nova',
  output: 'saída',
  error: null,
  cost_usd: 0.01,
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_creation_tokens: null,
  num_turns: null,
  tool_calls: null,
  bash_seconds: null,
  other_tool_seconds: null,
  actual_model: null,
  started_at: '2026-12-04 10:00:00',
  ended_at: '2026-12-04 10:01:00',
  children: [],
  ...extra
})

const detail = (extra: Partial<WorkflowRunDetail> = {}): WorkflowRunDetail => ({
  id: 1,
  workflow_id: 3,
  workflow_name: 'Revisão',
  origin: 'mcp',
  task_id: null,
  team_id: 2,
  intake_id: null,
  intake_position: null,
  intake_mode: null,
  parent_step_id: null,
  input: null,
  output: 'fim',
  status: 'ok',
  pause_reason: null,
  created_at: '2026-12-04 10:00:00',
  started_at: '2026-12-04 10:00:00',
  ended_at: '2026-12-04 10:02:00',
  error: null,
  cost_usd: 0.02,
  graph_snapshot: {
    nodes: [{ id: 'm', type: 'membro', position: { x: 0, y: 0 }, title: 'Revisar' }],
    edges: []
  },
  team_snapshot: null,
  delivery_project: null,
  steps: [
    step(10, {
      node_id: 'm',
      node_type: 'membro',
      member_id: 7,
      children: [step(11, { node_type: 'delegacao', parent_step_id: 10 })]
    })
  ],
  ...extra
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(service.getWorkflow).mockReturnValue({
    id: 3,
    name: 'Revisão',
    team_id: 2,
    shared_with: [],
    permission_mode: null
  } as ReturnType<typeof service.getWorkflow>)
  vi.mocked(service.getTeam).mockReturnValue({
    id: 2,
    permission_mode: null
  } as ReturnType<typeof service.getTeam>)
  vi.mocked(service.workflowRunDir).mockImplementation((_w, taskId) =>
    taskId ? '/tarefa' : '/workflow'
  )
})

describe('run_workflow', () => {
  it('põe na fila com origem mcp e devolve o run_id', async () => {
    vi.mocked(service.runWorkflow).mockReturnValue({
      ...detail({ status: 'fila', task_id: 5 }),
      id: 42
    })
    const result = await tools().get('run_workflow')!({ workflow_id: 3, task_id: 5, input: 'x' })
    expect(service.runWorkflow).toHaveBeenCalledWith(
      { workflow_id: 3, task_id: 5, input: 'x' },
      'mcp',
      'mcp'
    )
    expect(body(result)).toEqual({
      run_id: 42,
      workflow_name: 'Revisão',
      status: 'fila',
      task_id: 5,
      route: '/workflows/runs/42'
    })
  })

  it('permissão total numa pasta que não é a do workflow pede confirmação', async () => {
    vi.mocked(service.getTeam).mockReturnValue({
      id: 2,
      permission_mode: 'total'
    } as ReturnType<typeof service.getTeam>)
    vi.mocked(service.runWorkflow).mockReturnValue({ ...detail({ status: 'fila' }), id: 42 })
    const run = tools().get('run_workflow')!
    const first = body(await run({ workflow_id: 3, task_id: 5 }))
    expect(first).toMatchObject({
      code: 'needs_confirmation',
      preview: { changes: ['permissão total na pasta /tarefa'] }
    })
    expect(first.message).toContain('/tarefa')
    expect(service.runWorkflow).not.toHaveBeenCalled()
    expect(
      body(await run({ workflow_id: 3, task_id: 6, confirm_token: first.confirm_token })).code
    ).toBe('invalid_token')
    const again = body(await run({ workflow_id: 3, task_id: 5 })).confirm_token
    const result = await run({ workflow_id: 3, task_id: 5, confirm_token: again })
    expect(result.isError).toBeUndefined()
    expect(service.runWorkflow).toHaveBeenCalledWith(
      { workflow_id: 3, task_id: 5, input: undefined },
      'mcp',
      'mcp'
    )
  })

  it('permissão total na pasta do próprio workflow roda sem confirmação', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue({
      id: 3,
      name: 'Revisão',
      team_id: null,
      shared_with: [],
      permission_mode: 'total'
    } as ReturnType<typeof service.getWorkflow>)
    vi.mocked(service.workflowRunDir).mockReturnValue('/workflow')
    vi.mocked(service.runWorkflow).mockReturnValue({ ...detail({ status: 'fila' }), id: 42 })
    const result = await tools().get('run_workflow')!({ workflow_id: 3, task_id: 5 })
    expect(result.isError).toBeUndefined()
    expect(service.runWorkflow).toHaveBeenCalled()
  })

  describe('com o time de outro', () => {
    const asTeams = (owner: string | null, other: string | null): void =>
      vi
        .mocked(service.getTeam)
        .mockImplementation(
          (id) =>
            ({ id, permission_mode: id === 2 ? owner : other }) as ReturnType<
              typeof service.getTeam
            >
        )
    const shared = (linked: boolean): void =>
      void vi.mocked(service.getWorkflow).mockReturnValue({
        id: 3,
        name: 'Revisão',
        team_id: 2,
        permission_mode: null,
        shared_with: linked ? [{ team_id: 7 }] : []
      } as unknown as ReturnType<typeof service.getWorkflow>)

    beforeEach(() => {
      vi.mocked(service.workflowRunDir).mockImplementation((w) => `/time${w.team_id}`)
      vi.mocked(service.runWorkflow).mockReturnValue({ ...detail({ status: 'fila' }), id: 42 })
    })

    it('time ligado roda com a permissão que já tem, sem confirmar', async () => {
      asTeams(null, 'total')
      shared(true)
      const result = await tools().get('run_workflow')!({ workflow_id: 3, team_id: 7 })
      expect(result.isError).toBeUndefined()
      expect(vi.mocked(service.runWorkflow).mock.calls[0][0]).toMatchObject({ team_id: 7 })
    })

    it('time sem vínculo e com acesso total pede confirmação; restrito, não', async () => {
      asTeams(null, 'total')
      shared(false)
      const run = tools().get('run_workflow')!
      expect(body(await run({ workflow_id: 3, team_id: 7 }))).toMatchObject({
        code: 'needs_confirmation',
        preview: { changes: ['permissão total na pasta /time7'] }
      })
      asTeams('total', null)
      expect((await run({ workflow_id: 3, team_id: 7 })).isError).toBeUndefined()
    })
  })

  it('traduz erro de não encontrado', async () => {
    vi.mocked(service.runWorkflow).mockImplementation(() => {
      throw new Error('Workflow não encontrado.')
    })
    const result = await tools().get('run_workflow')!({ workflow_id: 9 })
    expect(result.isError).toBe(true)
    expect(body(result).code).toBe('not_found')
  })

  const stepCaller: McpCaller = {
    kind: 'step',
    runId: 1,
    stepId: 2,
    memberId: 5,
    teamId: 9,
    depth: 0
  }
  const extra = { signal: new AbortController().signal, sendNotification: vi.fn() }

  it('com token do passo roda o workflow do membro como sub-run e espera a saída', async () => {
    vi.mocked(runner.runMemberWorkflow).mockResolvedValue({
      run_id: 40,
      status: 'ok',
      output: 'feito',
      error: null,
      cost_usd: 0.02
    })
    const result = await tools(stepCaller).get('run_workflow')!(
      { workflow_id: 3, input: 'x' },
      extra
    )
    expect(runner.runMemberWorkflow).toHaveBeenCalledWith(
      stepCaller,
      3,
      'x',
      expect.objectContaining({ signal: extra.signal })
    )
    expect(body(result)).toMatchObject({ run_id: 40, output: 'feito' })
    expect(service.runWorkflow).not.toHaveBeenCalled()
  })

  it('com token do passo devolve a recusa e a sub-run que falhou como erro', async () => {
    vi.mocked(runner.runMemberWorkflow).mockRejectedValueOnce(new Error('fora da lista'))
    const refused = await tools(stepCaller).get('run_workflow')!({ workflow_id: 3 }, extra)
    expect(body(refused)).toMatchObject({ code: 'app_state', message: 'fora da lista' })

    vi.mocked(runner.runMemberWorkflow).mockResolvedValueOnce({
      run_id: 41,
      status: 'falhou',
      output: null,
      error: 'quebrou',
      cost_usd: 0
    })
    const failed = await tools(stepCaller).get('run_workflow')!({ workflow_id: 3 }, extra)
    expect(failed.isError).toBe(true)
    expect(body(failed)).toMatchObject({ run_id: 41, message: expect.stringContaining('quebrou') })
  })
})

describe('workflow_runs', () => {
  it('telemetry repassa execução, workflow, time e período, e o passo de workflow não lê', async () => {
    const report = { workflows: [{ workflow_id: 3, runs: 2 }], steps: [] }
    telemetryReport.mockReturnValue(report)
    const args = {
      action: 'telemetry',
      run_id: 12,
      workflow_id: 3,
      from: '2026-12-01',
      to: '2026-12-31'
    }
    expect(body(await tools().get('workflow_runs')!(args))).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      ...report
    })
    expect(telemetryReport).toHaveBeenCalledWith(
      {},
      { run_id: 12, workflow_id: 3, team_id: undefined, from: '2026-12-01', to: '2026-12-31' }
    )

    telemetryReport.mockClear()
    const step: McpCaller = {
      kind: 'step',
      runId: 1,
      stepId: 2,
      memberId: null,
      teamId: null,
      depth: 0
    }
    expect(body(await tools(step).get('workflow_runs')!(args)).code).toBe('forbidden')
    expect(telemetryReport).not.toHaveBeenCalled()
  })

  it('lista com limite padrão', async () => {
    vi.mocked(service.listRuns).mockReturnValue([])
    const result = await tools().get('workflow_runs')!({ action: 'list', status: ['ok'] })
    expect(service.listRuns).toHaveBeenCalledWith({ status: ['ok'], limit: 20 })
    expect(body(result)).toEqual({ runs: [], limit: 20, offset: 0 })
  })

  it('lê a árvore de passos com título do nó e cargo do membro', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(detail())
    const view = body(await tools().get('workflow_runs')!({ action: 'get', run_id: 1 }))
    expect(view).not.toHaveProperty('graph_snapshot')
    expect(view.route).toBe('/workflows/runs/1')
    const [root] = view.steps as Record<string, unknown>[]
    expect(root).toMatchObject({ node_title: 'Revisar', member_role: 'Revisor', output: 'saída' })
    expect((root.children as Record<string, unknown>[])[0]).toMatchObject({
      id: 11,
      node_type: 'delegacao'
    })
  })

  it('traz a telemetria do passo, ou null no passo que ainda não a gravou', async () => {
    const telemetry = {
      input_tokens: 6,
      output_tokens: 182,
      cache_read_tokens: 80978,
      cache_creation_tokens: 22211,
      num_turns: 3,
      tool_calls: { Bash: 2, Read: 1 },
      bash_seconds: 12.5,
      other_tool_seconds: 0.3,
      actual_model: 'claude-haiku-5-5'
    }
    vi.mocked(service.getRunDetail).mockReturnValue(
      detail({
        steps: [step(10, { ...telemetry, children: [step(11, { parent_step_id: 10 })] })]
      })
    )
    const view = body(await tools().get('workflow_runs')!({ action: 'get', run_id: 1 }))
    const [root] = view.steps as Record<string, unknown>[]
    expect(root.telemetry).toEqual(telemetry)
    expect((root.children as Record<string, unknown>[])[0].telemetry).toBeNull()
  })

  it('com times traz o tempo em segundos; a execução soma só os passos do grafo', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(detail())
    const parts = { model: 4000, tools: 1600, team: 9000, user: 0 }
    vi.mocked(service.getRunTimes).mockResolvedValue({
      10: {
        parts,
        bash: 1000,
        model: null,
        now: { kind: 'tools', tool: 'Bash', command: 'npm test', since: Date.now() - 5000 }
      }
    })
    const handler = tools().get('workflow_runs')!
    const view = body(await handler({ action: 'get', run_id: 1, times: true }))
    const seconds = { model: 4, tools: 2, team: 9, user: 0 }
    expect(view.time).toEqual(seconds)
    const [root] = view.steps as Record<string, unknown>[]
    expect(root.time).toEqual({
      ...seconds,
      now: { kind: 'tools', tool: 'Bash', command: 'npm test', seconds: 5 }
    })
    expect((root.children as Record<string, unknown>[])[0].time).toBeNull()

    expect(body(await handler({ action: 'get', run_id: 1 }))).not.toHaveProperty('time')
  })

  it('log devolve o fim em linhas inteiras e recusa passo sem id ou sem log', async () => {
    const handler = tools().get('workflow_runs')!
    const read = (args: Record<string, unknown>): Promise<CallToolResult> =>
      handler({ action: 'log', run_id: 1, ...args })
    expect(body(await read({})).code).toBe('validation')

    vi.mocked(service.readStepLog).mockResolvedValue(`${'a'.repeat(900)}\n${'b'.repeat(600)}\n`)
    expect(body(await read({ step_id: 10, max_chars: 1000 }))).toMatchObject({
      log: 'b'.repeat(600),
      truncated: true
    })
    expect(body(await read({ step_id: 10 })).truncated).toBe(false)

    vi.mocked(service.readStepLog).mockResolvedValue(null)
    expect(body(await read({ step_id: 10 })).code).toBe('not_found')
  })

  it('mostra o projeto da entrega que criou a execução', async () => {
    const handler = tools().get('workflow_runs')!
    vi.mocked(service.getRunDetail).mockReturnValue(detail())
    expect(body(await handler({ action: 'get', run_id: 1 })).delivery_project).toBeNull()

    vi.mocked(service.getRunDetail).mockReturnValue(
      detail({ delivery_project: { id: 7, name: 'Loja' } })
    )
    expect(body(await handler({ action: 'get', run_id: 1 })).delivery_project).toEqual({
      id: 7,
      name: 'Loja'
    })
  })

  it('exige run_id fora do list', async () => {
    const result = await tools().get('workflow_runs')!({ action: 'get' })
    expect(body(result).code).toBe('validation')
  })

  it('cancela e devolve o estado atual', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(detail({ status: 'cancelada' }))
    const result = await tools().get('workflow_runs')!({ action: 'cancel', run_id: 1 })
    expect(service.cancelWorkflowRun).toHaveBeenCalledWith(1)
    expect(body(result)).toEqual({ run_id: 1, status: 'cancelada', pause_reason: null })
  })

  it('liga e desliga o auto mode, com on obrigatório', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(
      detail({ status: 'aguardando', auto_mode: true })
    )
    const handler = tools().get('workflow_runs')!
    const result = await handler({ action: 'auto_mode', run_id: 1, on: true })
    expect(service.setRunAutoMode).toHaveBeenCalledWith(1, true)
    expect(body(result)).toEqual({ run_id: 1, auto_mode: true, status: 'aguardando' })
    expect(body(await handler({ action: 'auto_mode', run_id: 1 })).code).toBe('validation')
  })

  it('responde à pausa do laço', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(detail({ status: 'rodando' }))
    const handler = tools().get('workflow_runs')!
    await handler({ action: 'resume', run_id: 1, resume: 'continuar', loops: 2 })
    expect(service.resumeWorkflowRun).toHaveBeenLastCalledWith(1, { type: 'continuar', loops: 2 })
    await handler({ action: 'resume', run_id: 1, resume: 'sair' })
    expect(service.resumeWorkflowRun).toHaveBeenLastCalledWith(1, { type: 'sair' })
    const missing = await handler({ action: 'resume', run_id: 1 })
    expect(body(missing).code).toBe('validation')
  })

  it('continuar retoma o passo da execução que falhou; sair não', async () => {
    vi.mocked(service.getRunDetail).mockReturnValue(detail({ status: 'falhou' }))
    vi.mocked(service.resumeWorkflowRun).mockClear()
    const handler = tools().get('workflow_runs')!
    await handler({ action: 'resume', run_id: 1, resume: 'continuar' })
    expect(service.retryStoppedStep).toHaveBeenCalledExactlyOnceWith(1)
    expect(service.resumeWorkflowRun).not.toHaveBeenCalled()
    await handler({ action: 'resume', run_id: 1, resume: 'sair' })
    expect(service.retryStoppedStep).toHaveBeenCalledOnce()
    expect(service.resumeWorkflowRun).toHaveBeenCalledExactlyOnceWith(1, { type: 'sair' })
  })

  it('passo pode ler mas não cancelar', async () => {
    const caller: McpCaller = {
      kind: 'step',
      runId: 1,
      stepId: 2,
      memberId: null,
      teamId: null,
      depth: 0
    }
    vi.mocked(service.getRunDetail).mockReturnValue(detail())
    const handler = tools(caller).get('workflow_runs')!
    expect((await handler({ action: 'get', run_id: 1 })).isError).toBeUndefined()
    expect(body(await handler({ action: 'get', run_id: 9 })).code).toBe('forbidden')
    await handler({ action: 'list', workflow_id: 3 })
    expect(service.listRuns).toHaveBeenCalledWith(
      expect.objectContaining({ workflow_id: 3, ids: [1, 5] })
    )
    expect(body(await handler({ action: 'cancel', run_id: 1 })).code).toBe('app_state')
    expect(service.cancelWorkflowRun).not.toHaveBeenCalled()
    expect(body(await handler({ action: 'auto_mode', run_id: 1, on: true })).code).toBe('app_state')
    expect(service.setRunAutoMode).not.toHaveBeenCalled()
  })
})
