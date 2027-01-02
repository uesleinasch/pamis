import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Agent, TeamMember, Workflow, WorkflowGraph, WorkflowSharePlan } from '@shared/types'
import type { McpCaller } from '../auth'
import { createConfirmStore } from '../confirmGuard'
import type { ToolContext } from '../toolContext'
import * as service from '../../workflowService'
import { emptyWorkflowGraph } from '../../workflowQueries'
import { registerWorkflowCatalogTools } from './workflowCatalog'

vi.mock('../../database', () => ({ workflowDb: () => ({}) }))
vi.mock('../../teamQueries', () => ({ listMembers: () => [] }))
vi.mock('../../workflowService', () => ({
  discoverClaudeItems: vi.fn(),
  listAgents: vi.fn(),
  listSkills: vi.fn(),
  listTeams: vi.fn(),
  listMembers: vi.fn(),
  listEntryWorkflows: vi.fn(),
  listWorkflows: vi.fn(),
  listAgentUsage: vi.fn(),
  getWorkflow: vi.fn(),
  getTeam: vi.fn(),
  getAgent: vi.fn(),
  getSkill: vi.fn(),
  getMember: vi.fn(),
  createWorkflow: vi.fn(),
  updateWorkflow: vi.fn(),
  workflowRunDir: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  deleteAgent: vi.fn(),
  createSkill: vi.fn(),
  createTeam: vi.fn(),
  updateTeam: vi.fn(),
  deleteTeam: vi.fn(),
  createMember: vi.fn(),
  updateMember: vi.fn(),
  makeTeamLeader: vi.fn(),
  memberUsage: vi.fn(),
  setEntryWorkflows: vi.fn(),
  teamWorkflowProblems: vi.fn(),
  planShare: vi.fn(),
  saveSharedWorkflow: vi.fn(),
  previewWorkflowMerge: vi.fn(),
  mergeWorkflow: vi.fn()
}))

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function tools(caller: McpCaller = { kind: 'user' }): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  const ctx = { caller, confirmStore: createConfirmStore(), bulkThreshold: 5 } as ToolContext
  registerWorkflowCatalogTools(server, ctx)
  return registered
}

function body(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const agent = (id: number, extra: Partial<Agent> = {}): Agent => ({
  id,
  team_id: null,
  name: `Agente ${id}`,
  description: '',
  instructions: 'texto longo',
  model: null,
  allowed_tools: [],
  source: 'local',
  external_name: null,
  skill_ids: [],
  created_at: '',
  updated_at: '',
  ...extra
})

const member = (id: number, reportsTo: number | null): TeamMember => ({
  id,
  team_id: 2,
  role: `Cargo ${id}`,
  responsibility: '',
  agent_id: 1,
  reports_to_member_id: reportsTo,
  can_delegate: true,
  iterative: false,
  pos_x: 0,
  pos_y: 0,
  workflow_ids: [],
  support_agents: [],
  created_at: '',
  updated_at: ''
})

const graph = (memberId: number): WorkflowGraph => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } },
    { id: 'm', type: 'membro', position: { x: 280, y: 0 }, member_id: memberId, prompt: 'faça' },
    { id: 'fim', type: 'fim', position: { x: 560, y: 0 } }
  ],
  edges: [
    { id: 'e1', source: 'inicio', target: 'm' },
    { id: 'e2', source: 'm', target: 'fim' }
  ]
})

const workflow = (extra: Partial<Workflow> = {}): Workflow => ({
  id: 3,
  team_id: 2,
  project_id: null,
  name: 'Entrega',
  description: '',
  graph: graph(5),
  default_model: null,
  session_mode: 'nova',
  working_dir: null,
  permission_mode: null,
  step_timeout_seconds: 900,
  step_budget_usd: null,
  schedule: null,
  schedule_enabled: false,
  last_scheduled_at: null,
  by_task: false,
  lean_steps: true,
  helper_agents: true,
  step_toolset: true,
  short_output: true,
  member_session_mode: 'nova',
  allowed_tools: [],
  shared_with: [],
  created_at: '',
  updated_at: '',
  ...extra
})

const claudeItem = {
  name: 'revisor',
  description: 'Revisa código',
  model: null,
  source: 'usuario' as const,
  plugin: null,
  project: null,
  path: '/home/u/.claude/agents/revisor.md'
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(service.discoverClaudeItems).mockReturnValue({ agents: [claudeItem], skills: [] })
  vi.mocked(service.listAgents).mockReturnValue([agent(1)])
  vi.mocked(service.listMembers).mockReturnValue([member(5, null), member(6, 5)])
  vi.mocked(service.getTeam).mockImplementation(
    (id) => ({ id, name: 'Dev' }) as ReturnType<typeof service.getTeam>
  )
  vi.mocked(service.workflowRunDir).mockImplementation(
    (w) =>
      w.working_dir ??
      (w.project_id != null ? `/projeto${w.project_id}` : null) ??
      (w.team_id != null ? `/time${w.team_id}` : '/home')
  )
})

describe('registro', () => {
  it('passo de workflow só lê: sem as tools de escrita', () => {
    const step = tools({ kind: 'step', runId: 1, stepId: 2, memberId: 3, teamId: 4, depth: 0 })
    expect([...step.keys()]).toEqual(['list_workflows', 'workflow_guide'])
    expect([...tools().keys()]).toEqual([
      'list_workflows',
      'workflow_guide',
      'manage_agents',
      'manage_teams',
      'write_workflow'
    ])
  })
})

describe('list_workflows', () => {
  it('traz times com líder, agentes sem o texto, erros do grafo e o Claude Code', async () => {
    vi.mocked(service.listTeams).mockReturnValue([
      { id: 2, name: 'Dev' } as ReturnType<typeof service.listTeams>[number]
    ])
    vi.mocked(service.listSkills).mockReturnValue([])
    vi.mocked(service.listWorkflows).mockReturnValue([workflow({ graph: graph(99) })])
    vi.mocked(service.listAgents).mockReturnValue([
      agent(1),
      agent(4, { source: 'claude', external_name: 'revisor' })
    ])

    const data = body(await tools().get('list_workflows')!({}))
    const [team] = data.teams as { members: { id: number; is_leader: boolean }[] }[]
    expect(team.members.map((m) => [m.id, m.is_leader])).toEqual([
      [5, true],
      [6, false]
    ])
    expect((data.agents as Agent[])[0].instructions).toBeUndefined()
    const [wf] = data.workflows as { errors: string[]; graph: { nodes: unknown[] } }[]
    expect(wf.graph.nodes).toHaveLength(3)
    expect(wf.errors).toEqual(['Membro: escolha um membro deste time.'])
    expect(data.claude_code).toMatchObject({ agents: [{ name: 'revisor', agent_id: 4 }] })
  })
})

describe('write_workflow', () => {
  it('recusa grafo com erro sem gravar', async () => {
    const result = await tools().get('write_workflow')!({ name: 'Global', graph: graph(5) })
    expect(result.isError).toBe(true)
    expect(body(result).code).toBe('validation')
    expect(body(result).message).toContain('nó Membro só existe em workflow de time')
    expect(service.createWorkflow).not.toHaveBeenCalled()
  })

  it('cria com o grafo válido e devolve os avisos', async () => {
    vi.mocked(service.createWorkflow).mockReturnValue(workflow())
    const input = { name: 'Entrega', team_id: 2, graph: graph(5), schedule_enabled: false }
    const data = body(await tools().get('write_workflow')!(input))
    expect(service.createWorkflow).toHaveBeenCalledWith(input)
    expect(data.workflow).toMatchObject({ id: 3, route: '/workflows/3', errors: [] })
    expect(data.warnings).toEqual([])
  })

  it('na alteração, valida o grafo atual contra o time novo', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(workflow())
    const result = await tools().get('write_workflow')!({ workflow_id: 3, team_id: null })
    expect(result.isError).toBe(true)
    expect(service.updateWorkflow).not.toHaveBeenCalled()
  })

  describe('shared_with', () => {
    const plan = (extra: Partial<WorkflowSharePlan> = {}): WorkflowSharePlan => ({
      team_id: 7,
      team_name: 'Mobile',
      member_map: { 5: 9 },
      problem: null,
      notice: null,
      risks: [],
      ...extra
    })
    const write = (args: Record<string, unknown>): Promise<CallToolResult> =>
      tools().get('write_workflow')!({ workflow_id: 3, ...args })

    beforeEach(() => {
      vi.mocked(service.getWorkflow).mockReturnValue(workflow())
      vi.mocked(service.listTeams).mockReturnValue([
        { id: 7, name: 'Mobile' } as ReturnType<typeof service.listTeams>[number]
      ])
    })

    it('grava o mapa que a sugestão devolveu, com o time pelo nome', async () => {
      vi.mocked(service.planShare).mockReturnValue(plan())
      vi.mocked(service.saveSharedWorkflow).mockReturnValue(workflow({ shared_with: [plan()] }))
      const data = body(await write({ shared_with: [{ team: 'Mobile' }] }))
      expect(service.saveSharedWorkflow).toHaveBeenCalledWith(3, {}, [
        { team_id: 7, member_map: { 5: 9 } }
      ])
      expect(data.workflow).toMatchObject({ shared_with: [{ team_id: 7, member_map: { 5: 9 } }] })
    })

    it('par faltando recusa, não grava e devolve o que foi sugerido', async () => {
      vi.mocked(service.planShare).mockReturnValue(
        plan({ member_map: {}, problem: 'falta ligar «Dev»' })
      )
      const data = body(await write({ shared_with: [{ team: 7 }] }))
      expect(data).toMatchObject({
        code: 'validation',
        shared_with: [{ team_id: 7, member_map: {}, problem: 'falta ligar «Dev»' }]
      })
      expect(data.message).toContain('falta ligar «Dev»')
      expect(service.saveSharedWorkflow).not.toHaveBeenCalled()
    })

    it('permissão nova para o time ligado pede confirmação, mesmo sem mandar shared_with', async () => {
      const risk = 'permissão total para o time Mobile, que é restrito'
      vi.mocked(service.getWorkflow).mockReturnValue(workflow({ shared_with: [plan()] }))
      vi.mocked(service.getTeam).mockImplementation(
        (id) =>
          ({ id, name: 'Dev', permission_mode: 'total' }) as ReturnType<typeof service.getTeam>
      )
      vi.mocked(service.planShare).mockImplementation((draft) =>
        plan({ risks: draft.permission_mode === 'total' ? [risk] : [] })
      )
      expect(body(await write({ permission_mode: 'total' }))).toMatchObject({
        code: 'needs_confirmation',
        preview: { changes: [risk] }
      })
      expect(service.updateWorkflow).not.toHaveBeenCalled()
    })
  })

  describe('merge_from', () => {
    const preview = {
      duplicate: { id: 11, name: 'Cópia' },
      kept: { id: 3, name: 'Entrega' },
      share: null,
      refusal: null,
      runs: 4,
      tasks: 2,
      members: 1,
      entries: 1,
      feed_items: 0,
      deliveries: 0,
      allowed_tools: [],
      notices: []
    }

    it('sempre pede confirmação com as contagens e só junta com o token do mesmo par', async () => {
      vi.mocked(service.previewWorkflowMerge).mockReturnValue(preview)
      vi.mocked(service.mergeWorkflow).mockReturnValue(workflow())
      const write = tools().get('write_workflow')!
      const first = body(await write({ workflow_id: 3, merge_from: 11 }))
      expect(first).toMatchObject({ code: 'needs_confirmation', preview: { runs: 4, tasks: 2 } })
      expect(service.mergeWorkflow).not.toHaveBeenCalled()
      const token = first.confirm_token
      expect(body(await write({ workflow_id: 3, merge_from: 12, confirm_token: token })).code).toBe(
        'invalid_token'
      )
      const again = body(await write({ workflow_id: 3, merge_from: 11 })).confirm_token
      await write({ workflow_id: 3, merge_from: 11, confirm_token: again })
      expect(service.mergeWorkflow).toHaveBeenCalledWith({
        duplicate_id: 11,
        kept_id: 3,
        member_map: undefined,
        confirmed: true
      })
    })

    it('recusa junto de outro campo e quando a junção não pode ser feita', async () => {
      const write = tools().get('write_workflow')!
      const mixed = await write({ workflow_id: 3, merge_from: 11, name: 'Outro' })
      expect(body(mixed).code).toBe('validation')
      vi.mocked(service.previewWorkflowMerge).mockReturnValue({ ...preview, refusal: 'Não dá.' })
      expect(body(await write({ workflow_id: 3, merge_from: 11 }))).toMatchObject({
        code: 'app_state',
        message: 'Não dá.'
      })
    })
  })

  it('muda só a agenda de um workflow válido', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(workflow())
    vi.mocked(service.updateWorkflow).mockReturnValue(workflow())
    const schedule = { type: 'diario', time: '08:00' }
    await tools().get('write_workflow')!({ workflow_id: 3, schedule, schedule_enabled: true })
    expect(service.updateWorkflow).toHaveBeenCalledWith(3, { schedule, schedule_enabled: true })
  })

  it('permissão total pede confirmação antes de gravar', async () => {
    vi.mocked(service.createWorkflow).mockReturnValue(workflow())
    const write = tools().get('write_workflow')!
    const input = { name: 'Livre', permission_mode: 'total' as const, working_dir: '/srv/app' }
    const first = await write(input)
    expect(body(first).code).toBe('needs_confirmation')
    expect(service.createWorkflow).not.toHaveBeenCalled()
    const token = body(first).confirm_token
    expect(
      body(await write({ ...input, working_dir: '/srv/outra', confirm_token: token })).code
    ).toBe('invalid_token')
    const again = body(await write(input)).confirm_token
    expect((await write({ ...input, confirm_token: again })).isError).toBeUndefined()
    expect(service.createWorkflow).toHaveBeenCalledWith(input)
  })

  it('recusa pasta protegida antes de pedir confirmação', async () => {
    const write = tools().get('write_workflow')!
    const first = body(
      await write({ name: 'Livre', permission_mode: 'total', working_dir: '/etc' })
    )
    expect(first.code).toBe('validation')
    expect(first.message).toMatch(/Pasta protegida/)
    expect(service.createWorkflow).not.toHaveBeenCalled()
  })

  it('mudar a pasta ou herdar a permissão total do time pede confirmação', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(
      workflow({ team_id: null, graph: emptyWorkflowGraph() })
    )
    vi.mocked(service.getTeam).mockImplementation(
      (id) => ({ id, name: 'Dev', permission_mode: 'total' }) as ReturnType<typeof service.getTeam>
    )
    const write = tools().get('write_workflow')!
    expect(body(await write({ workflow_id: 3, working_dir: '/tmp' })).code).toBe(
      'needs_confirmation'
    )
    expect(body(await write({ workflow_id: 3, team_id: 2 })).code).toBe('needs_confirmation')
    expect(service.updateWorkflow).not.toHaveBeenCalled()
  })

  it('trocar projeto ou time de um workflow total muda a pasta efetiva e pede confirmação', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(
      workflow({ permission_mode: 'total', graph: emptyWorkflowGraph() })
    )
    vi.mocked(service.updateWorkflow).mockReturnValue(workflow())
    const write = tools().get('write_workflow')!
    const byProject = body(await write({ workflow_id: 3, project_id: 7 }))
    expect(byProject).toMatchObject({
      code: 'needs_confirmation',
      preview: { changes: ['pasta efetiva: /projeto7'] }
    })
    expect(body(await write({ workflow_id: 3, team_id: 4 })).preview).toEqual({
      changes: ['pasta efetiva: /time4']
    })
    expect(service.updateWorkflow).not.toHaveBeenCalled()
    await write({ workflow_id: 3, project_id: 7, confirm_token: byProject.confirm_token })
    expect(service.updateWorkflow).toHaveBeenCalledWith(3, { project_id: 7 })
  })

  it('trocar o projeto de um workflow sem permissão total não pede confirmação', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(workflow({ graph: emptyWorkflowGraph() }))
    vi.mocked(service.updateWorkflow).mockReturnValue(workflow())
    const result = await tools().get('write_workflow')!({ workflow_id: 3, project_id: 7 })
    expect(result.isError).toBeUndefined()
  })

  it('mantém sem confirmação o que já era total e a mesma pasta', async () => {
    vi.mocked(service.getWorkflow).mockReturnValue(
      workflow({ permission_mode: 'total', working_dir: '/w' })
    )
    vi.mocked(service.updateWorkflow).mockReturnValue(workflow())
    const result = await tools().get('write_workflow')!({
      workflow_id: 3,
      permission_mode: 'total',
      working_dir: '/w'
    })
    expect(result.isError).toBeUndefined()
    expect(service.updateWorkflow).toHaveBeenCalled()
  })
})

describe('manage_agents', () => {
  it('referencia agente do Claude Code pelo nome', async () => {
    vi.mocked(service.createAgent).mockReturnValue(agent(4))
    await tools().get('manage_agents')!({
      kind: 'agent',
      action: 'create',
      claude_name: 'revisor'
    })
    expect(service.createAgent).toHaveBeenCalledWith({
      name: 'revisor',
      description: 'Revisa código',
      source: 'claude',
      external_name: 'revisor'
    })
  })

  it('recusa nome que o Claude Code não tem', async () => {
    const result = await tools().get('manage_agents')!({
      kind: 'agent',
      action: 'create',
      claude_name: 'sumiu'
    })
    expect(body(result).code).toBe('not_found')
    expect(service.createAgent).not.toHaveBeenCalled()
  })

  it('agente do Claude Code é só leitura', async () => {
    vi.mocked(service.getAgent).mockReturnValue(
      agent(4, { source: 'claude', external_name: 'revisor' })
    )
    const result = await tools().get('manage_agents')!({
      kind: 'agent',
      action: 'update',
      id: 4,
      fields: { instructions: 'x' }
    })
    expect(body(result).code).toBe('app_state')
    expect(service.updateAgent).not.toHaveBeenCalled()
  })

  it('apagar pede confirmação e depois apaga', async () => {
    vi.mocked(service.getAgent).mockReturnValue(agent(1))
    vi.mocked(service.listAgentUsage).mockReturnValue([])
    const manage = tools().get('manage_agents')!
    const first = await manage({ kind: 'agent', action: 'delete', id: 1 })
    expect(body(first).code).toBe('needs_confirmation')
    expect(service.deleteAgent).not.toHaveBeenCalled()
    const confirm_token = body(first).confirm_token
    await manage({ kind: 'agent', action: 'delete', id: 1, confirm_token })
    expect(service.deleteAgent).toHaveBeenCalledWith(1)
  })
})

describe('manage_teams', () => {
  it('time com permissão total ou pasta nova pede confirmação', async () => {
    const manage = tools().get('manage_teams')!
    const create = {
      entity: 'team',
      action: 'create',
      fields: { name: 'X', permission_mode: 'total' }
    }
    expect(body(await manage(create)).code).toBe('needs_confirmation')
    expect(service.createTeam).not.toHaveBeenCalled()
    const update = { entity: 'team', action: 'update', id: 2, fields: { working_dir: '/srv/app' } }
    const first = body(await manage(update))
    expect(first.code).toBe('needs_confirmation')
    expect(service.updateTeam).not.toHaveBeenCalled()
    await manage({ ...update, confirm_token: first.confirm_token })
    expect(service.updateTeam).toHaveBeenCalledWith(2, { working_dir: '/srv/app' })
  })

  it('recusa pasta protegida no time', async () => {
    const manage = tools().get('manage_teams')!
    for (const action of ['create', 'update']) {
      const result = body(
        await manage({ entity: 'team', action, id: 2, fields: { name: 'X', working_dir: '/' } })
      )
      expect(result.code).toBe('validation')
      expect(result.message).toMatch(/Pasta protegida/)
    }
    expect(service.createTeam).not.toHaveBeenCalled()
    expect(service.updateTeam).not.toHaveBeenCalled()
  })

  it('cria membro com agente do Claude Code', async () => {
    vi.mocked(service.createAgent).mockReturnValue(agent(4))
    vi.mocked(service.createMember).mockReturnValue(member(7, 5))
    const data = body(
      await tools().get('manage_teams')!({
        entity: 'member',
        action: 'create',
        team_id: 2,
        claude_agent: 'revisor',
        fields: { role: 'Revisor' }
      })
    )
    expect(service.createMember).toHaveBeenCalledWith({ role: 'Revisor', agent_id: 4, team_id: 2 })
    expect(data.member).toMatchObject({ id: 7, is_leader: false })
  })

  it('cria membro com agentes de apoio por id, pelo nome do catálogo e do Claude Code', async () => {
    const catalog = [agent(1), agent(2), agent(3)]
    vi.mocked(service.listAgents).mockImplementation(() => [...catalog])
    vi.mocked(service.getAgent).mockImplementation((id) => agent(id as number))
    vi.mocked(service.createAgent).mockImplementation(() => {
      catalog.push(agent(4, { source: 'claude', external_name: 'revisor' }))
      return catalog[3]
    })
    vi.mocked(service.createMember).mockReturnValue(member(7, 5))
    await tools().get('manage_teams')!({
      entity: 'member',
      action: 'create',
      team_id: 2,
      fields: { role: 'Dev', agent_id: 1 },
      support_agents: [
        { agent: 2, when_to_use: 'Para testes' },
        { agent: 'Agente 3' },
        { agent: 'revisor', when_to_use: 'Para revisar' }
      ]
    })
    expect(service.createAgent).toHaveBeenCalledWith({
      name: 'revisor',
      description: 'Revisa código',
      source: 'claude',
      external_name: 'revisor'
    })
    expect(service.createMember).toHaveBeenCalledWith({
      role: 'Dev',
      agent_id: 1,
      team_id: 2,
      support_agents: [
        { agent_id: 2, when_to_use: 'Para testes' },
        { agent_id: 3, when_to_use: '' },
        { agent_id: 4, when_to_use: 'Para revisar' }
      ]
    })
  })

  it('atualizar troca a lista de apoio; lista vazia limpa', async () => {
    vi.mocked(service.listAgents).mockReturnValue([agent(1), agent(2)])
    vi.mocked(service.getAgent).mockImplementation((id) => agent(id as number))
    vi.mocked(service.getMember).mockReturnValue(member(5, null))
    vi.mocked(service.updateMember).mockReturnValue(member(5, null))
    const manage = tools().get('manage_teams')!
    await manage({ entity: 'member', action: 'update', id: 5, support_agents: [{ agent: 2 }] })
    expect(service.updateMember).toHaveBeenLastCalledWith(5, {
      support_agents: [{ agent_id: 2, when_to_use: '' }]
    })
    await manage({ entity: 'member', action: 'update', id: 5, support_agents: [] })
    expect(service.updateMember).toHaveBeenLastCalledWith(5, { support_agents: [] })
  })

  it('lista de apoio inválida falha sem gravar', async () => {
    vi.mocked(service.listAgents).mockReturnValue([agent(1), agent(2), agent(3, { team_id: 9 })])
    vi.mocked(service.getAgent).mockImplementation((id) => agent(id as number))
    vi.mocked(service.getMember).mockReturnValue(member(5, null))
    const manage = tools().get('manage_teams')!
    const update = { entity: 'member', action: 'update', id: 5 }
    for (const support_agents of [[{ agent: 1 }], [{ agent: 2 }, { agent: 2 }], [{ agent: 3 }]]) {
      expect(body(await manage({ ...update, support_agents })).code).toBe('validation')
    }
    expect(body(await manage({ ...update, support_agents: [{ agent: 'sumiu' }] })).code).toBe(
      'not_found'
    )
    expect(service.updateMember).not.toHaveBeenCalled()
  })

  it('o membro devolvido traz os agentes de apoio', async () => {
    vi.mocked(service.listAgents).mockReturnValue([agent(1), agent(2)])
    vi.mocked(service.makeTeamLeader).mockReturnValue({
      ...member(6, null),
      support_agents: [{ agent_id: 2, when_to_use: 'Para testes' }]
    })
    const data = body(
      await tools().get('manage_teams')!({ entity: 'member', action: 'make_leader', id: 6 })
    )
    expect(data.member).toMatchObject({
      support_agents: [
        { agent_id: 2, name: 'Agente 2', source: 'local', when_to_use: 'Para testes' }
      ]
    })
  })

  it('recusa ação que a entidade não tem', async () => {
    const result = await tools().get('manage_teams')!({ entity: 'entry', action: 'delete' })
    expect(body(result).code).toBe('validation')
  })

  it('apagar time pede confirmação', async () => {
    const manage = tools().get('manage_teams')!
    const first = await manage({ entity: 'team', action: 'delete', id: 2 })
    expect(body(first)).toMatchObject({ code: 'needs_confirmation', preview: { members: 2 } })
    await manage({
      entity: 'team',
      action: 'delete',
      id: 2,
      confirm_token: body(first).confirm_token
    })
    expect(service.deleteTeam).toHaveBeenCalledWith(2)
  })

  it('troca a lista de entrada do time', async () => {
    vi.mocked(service.setEntryWorkflows).mockReturnValue([])
    const entries = [{ workflow_id: 3, mode: 'isolado' }]
    await tools().get('manage_teams')!({ entity: 'entry', action: 'set', team_id: 2, entries })
    expect(service.setEntryWorkflows).toHaveBeenCalledWith(2, entries)
  })
})
