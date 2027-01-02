import { describe, expect, it, vi } from 'vitest'
import type { ClaudeStatus, Workflow, WorkflowRunSummary } from '@shared/types'
import {
  activeRunCounts,
  claudeState,
  filterWorkflows,
  fetchWorkflowRuns,
  formatUsd,
  leanItems,
  runBlockedReason,
  runModalSettings,
  runOriginText,
  runStatsByWorkflow,
  runFolderText,
  runTimeLabel,
  scheduleLabel,
  startTrigger,
  stepLimitsText,
  taskWorkflows,
  teamFilterFromParam,
  teamFilterQuery,
  toggleScheduleDay,
  triggerSummary,
  withScheduleKind,
  workflowTriggers
} from './workflowCentral'

const workflow = (over: Partial<Workflow> = {}): Workflow => ({
  id: 1,
  team_id: null,
  project_id: null,
  name: 'Revisar PR',
  description: 'Lê o diff',
  graph: { nodes: [], edges: [] },
  default_model: null,
  session_mode: 'unica',
  working_dir: null,
  permission_mode: null,
  step_timeout_seconds: 600,
  step_budget_usd: null,
  schedule: null,
  schedule_enabled: false,
  last_scheduled_at: null,
  by_task: false,
  allowed_tools: [],
  shared_with: [],
  created_at: '2026-12-01 10:00:00',
  updated_at: '2026-12-01 10:00:00',
  ...over
})

const run = (over: Partial<WorkflowRunSummary>): WorkflowRunSummary => ({
  id: 1,
  workflow_id: 1,
  workflow_name: 'Revisar PR',
  origin: 'manual',
  task_id: null,
  team_id: null,
  intake_id: null,
  intake_position: null,
  intake_mode: null,
  parent_step_id: null,
  input: null,
  output: null,
  status: 'ok',
  pause_reason: null,
  created_at: '2026-12-04 10:00:00',
  started_at: null,
  ended_at: null,
  error: null,
  cost_usd: 0,
  ...over
})

const status = (over: Partial<ClaudeStatus> = {}): ClaudeStatus => ({
  binary: '/home/u/.local/bin/claude',
  version: '2.1.0',
  logged_in: true,
  login_expires_at: null,
  mcp_running: true,
  error: null,
  ...over
})

const now = new Date('2026-12-05T12:00:00Z')

describe('estatísticas das execuções por workflow', () => {
  it('pega a última, a ativa mais recente e soma só os últimos 7 dias', () => {
    const stats = runStatsByWorkflow(
      [
        run({ id: 4, status: 'ok', cost_usd: 0.5 }),
        run({ id: 3, status: 'pausada', cost_usd: 0.25 }),
        run({ id: 2, status: 'rodando', created_at: '2026-11-20 10:00:00', cost_usd: 9 }),
        run({ id: 9, workflow_id: 2, status: 'falhou' })
      ],
      now
    )
    expect(stats.get(1)).toMatchObject({ runs7: 2, cost7: 0.75 })
    expect(stats.get(1)?.last?.id).toBe(4)
    expect(stats.get(1)?.active?.id).toBe(3)
    expect(stats.get(2)?.active).toBeNull()
    expect(stats.has(3)).toBe(false)
  })
})

describe('gatilho', () => {
  it('descreve a agenda', () => {
    expect(scheduleLabel({ type: 'diario', time: '09:00' })).toBe('Diário 09:00')
    expect(scheduleLabel({ type: 'semanal', days: [5, 1, 2, 3, 4], time: '08:30' })).toBe(
      'Seg a sex 08:30'
    )
    expect(scheduleLabel({ type: 'semanal', days: [0, 3], time: '18:00' })).toBe('Dom, Qua 18:00')
    expect(scheduleLabel({ type: 'intervalo', minutes: 120 })).toBe('A cada 2 h')
    expect(scheduleLabel({ type: 'intervalo', minutes: 45 })).toBe('A cada 45 min')
  })

  it('oferece à tarefa os workflows com Pela task, mais o já escolhido nela', () => {
    const list = [workflow({ id: 1, by_task: true }), workflow({ id: 2 })]
    expect(taskWorkflows(list).map((w) => w.id)).toEqual([1])
    expect(taskWorkflows(list, 2).map((w) => w.id)).toEqual([1, 2])
    expect(taskWorkflows(null)).toEqual([])
  })

  it('Início mostra o gatilho que vale e o resumo junta todos', () => {
    const daily = { schedule: { type: 'diario' as const, time: '06:00' } }
    expect(startTrigger(workflow(), null).text).toBe('Manual')
    expect(startTrigger(workflow({ by_task: true }), null).text).toBe('Manual ou pela task')
    expect(startTrigger(workflow({ ...daily, by_task: true }), null).text).toBe(
      'Manual ou pela task'
    )
    expect(startTrigger(workflow({ ...daily, schedule_enabled: true }), null).text).toBe(
      'Diário 06:00'
    )
    expect(startTrigger(workflow({ ...daily, schedule_enabled: true }), 'Dev').text).toBe(
      'Tarefa recebida · Dev'
    )
    expect(triggerSummary(workflow({ ...daily, by_task: true }))).toBe('Pela task · Manual')
    expect(triggerSummary(workflow({ ...daily, schedule_enabled: true, by_task: true }))).toBe(
      'Diário 06:00 · Pela task · Manual'
    )
  })

  it('troca o tipo da agenda guardando a hora e os dias que dá', () => {
    expect(withScheduleKind(null, 'diario')).toEqual({ type: 'diario', time: '09:00' })
    expect(withScheduleKind({ type: 'diario', time: '06:00' }, 'semanal')).toEqual({
      type: 'semanal',
      time: '06:00',
      days: [1, 2, 3, 4, 5]
    })
    expect(withScheduleKind({ type: 'semanal', time: '06:00', days: [0] }, 'intervalo')).toEqual({
      type: 'intervalo',
      minutes: 120
    })
    expect(withScheduleKind({ type: 'intervalo', minutes: 60 }, 'diario')).toEqual({
      type: 'diario',
      time: '09:00'
    })
  })

  it('marca e desmarca dias sem deixar a semana vazia', () => {
    expect(toggleScheduleDay([1, 3], 0, true)).toEqual([0, 1, 3])
    expect(toggleScheduleDay([1, 3], 3, false)).toEqual([1])
    expect(toggleScheduleDay([1], 1, false)).toEqual([1])
  })

  it('lista agenda pausada e cai em Manual sem nada', () => {
    expect(workflowTriggers(workflow())).toEqual([{ kind: 'manual', text: 'Manual', off: true }])
    expect(workflowTriggers(workflow(), true)).toEqual([
      { kind: 'entrada', text: 'Tarefa recebida', off: false }
    ])
    expect(workflowTriggers(workflow({ schedule: { type: 'diario', time: '07:00' } }))[0]).toEqual({
      kind: 'agenda',
      text: 'Diário 07:00 · pausada',
      off: true
    })
  })
})

describe('filtro da lista', () => {
  const list = [
    workflow({ id: 1, name: 'Global' }),
    workflow({ id: 2, name: 'Do time', team_id: 7, project_id: 3 }),
    workflow({ id: 3, name: 'Outro time', team_id: 8, description: 'deploy' })
  ]
  const ids = (f: Parameters<typeof filterWorkflows>[1]): number[] =>
    filterWorkflows(list, f).map((w) => w.id)

  it('filtra por time, projeto e busca', () => {
    expect(ids({ team: 'all', projectId: null, search: '' })).toEqual([1, 2, 3])
    expect(ids({ team: 'global', projectId: null, search: '' })).toEqual([1])
    expect(ids({ team: 7, projectId: null, search: '' })).toEqual([1, 2])
    expect(ids({ team: 'all', projectId: 3, search: '' })).toEqual([2])
    expect(ids({ team: 'all', projectId: null, search: ' DEPLOY ' })).toEqual([3])
  })

  it('o compartilhado aparece no filtro dos dois times', () => {
    const share = { team_id: 9, team_name: 'B', member_map: {}, problem: null, notice: null }
    const shared = [workflow({ id: 4, team_id: 7, shared_with: [share] })]
    const of = (team: number): number =>
      filterWorkflows(shared, { team, projectId: null, search: '' }).length
    expect([of(7), of(9), of(8)]).toEqual([1, 1, 0])
  })

  it('leva o time pela URL e volta', () => {
    expect(teamFilterFromParam(null)).toBe('all')
    expect(teamFilterFromParam('global')).toBe('global')
    expect(teamFilterFromParam('7')).toBe(7)
    expect(teamFilterFromParam('0')).toBe('all')
    expect(teamFilterFromParam('1.5')).toBe('all')
    expect(teamFilterFromParam('x')).toBe('all')
    expect(teamFilterQuery('all')).toBe('')
    expect(teamFilterQuery('global')).toBe('?team=global')
    expect(teamFilterQuery(7)).toBe('?team=7')
  })
})

describe('estado do Claude Code', () => {
  it('classifica do mais grave ao pronto', () => {
    expect(claudeState(status({ binary: null }), now)).toBe('missing')
    expect(claudeState(status({ logged_in: false }), now)).toBe('logged-out')
    expect(claudeState(status({ login_expires_at: '2026-12-07T12:00:00Z' }), now)).toBe('expiring')
    expect(claudeState(status({ login_expires_at: '2027-01-07T12:00:00Z' }), now)).toBe('ok')
    expect(claudeState(status({ mcp_running: false }), now)).toBe('mcp-off')
    expect(claudeState(status({ login_expires_at: 'lixo' }), now)).toBe('ok')
  })

  it('só bloqueia rodar sem binário ou sem login', () => {
    expect(runBlockedReason('missing')).toMatch(/não encontrado/)
    expect(runBlockedReason('logged-out')).toMatch(/sem login/)
    expect(runBlockedReason('expiring')).toBeNull()
    expect(runBlockedReason(null)).toBeNull()
  })
})

it('mostra só a hora da execução de hoje e a data nas outras', () => {
  const local = new Date(2026, 11, 5, 15, 0)
  const sql = (d: Date): string => d.toISOString().slice(0, 19).replace('T', ' ')
  expect(runTimeLabel(run({ created_at: sql(new Date(2026, 11, 5, 9, 7)) }), local)).toBe('09:07')
  expect(
    runTimeLabel(
      run({
        created_at: sql(new Date(2026, 11, 1, 8, 0)),
        started_at: sql(new Date(2026, 11, 2, 8, 30))
      }),
      local
    )
  ).toBe('02/12 08:30')
})

it('formata dólar com vírgula', () => {
  expect(formatUsd(1.5)).toBe('US$ 1,50')
})

it('mostra o teto por passo só quando definido', () => {
  expect(stepLimitsText(workflow())).toBe('10 min por passo')
  expect(stepLimitsText(workflow({ step_budget_usd: 1 }))).toBe('US$ 1,00 e 10 min por passo')
  expect(stepLimitsText(workflow({ step_budget_usd: 1 }), ' · ')).toBe(
    'US$ 1,00 · 10 min por passo'
  )
})

it('mostra a pasta da run na ordem task, workflow, projeto, time', () => {
  expect(runFolderText(workflow({ working_dir: '/w' }), '/t')).toBe('/t · da task')
  expect(runFolderText(workflow({ working_dir: '/w', project_id: 2 }), null)).toBe('/w')
  expect(runFolderText(workflow({ project_id: 2 }), null)).toBe('a do projeto')
  expect(runFolderText(workflow({ team_id: 3 }), null)).toBe('a do time')
  expect(runFolderText(workflow(), null)).toBe('~ · padrão')
  const dirs = { project: '/p', team: '/t' }
  expect(runFolderText(workflow({ project_id: 2, team_id: 3 }), null, dirs)).toBe('/p · do projeto')
  expect(runFolderText(workflow({ team_id: 3 }), null, { ...dirs, project: null })).toBe(
    '/t · do time'
  )
  expect(runFolderText(workflow(), null, { project: null, team: null })).toBe('~ · padrão')
})

describe('execuções ativas e origem', () => {
  it('conta rodando, pausada e na fila e ignora as encerradas', () => {
    const runs = (['rodando', 'rodando', 'pausada', 'fila', 'ok', 'falhou'] as const).map(
      (status, i) => run({ id: i + 1, status })
    )
    expect(activeRunCounts(runs)).toEqual({ rodando: 2, pausada: 1, aguardando: 0, fila: 1 })
  })

  it('descreve a origem com o time e a task quando houver', () => {
    expect(runOriginText(run({ origin: 'manual' }), null)).toBe('Manual')
    expect(runOriginText(run({ origin: 'mcp', task_id: 7 }), null)).toBe('MCP · #7')
    expect(runOriginText(run({ origin: 'task', task_id: 7 }), null)).toBe('Task #7')
    expect(runOriginText(run({ origin: 'time', task_id: 7 }), 'Jacto')).toBe('Jacto · #7')
    expect(runOriginText(run({ origin: 'time' }), null)).toBe('Time')
    expect(
      runOriginText(
        run({ origin: 'time', task_id: 7, intake_id: 3, intake_position: 2 }),
        'Jacto',
        3
      )
    ).toBe('Jacto · #7 2/3')
  })
})

describe('fetchWorkflowRuns', () => {
  it('sem filtro não consulta e devolve lista vazia', async () => {
    const list = vi.fn()
    await expect(fetchWorkflowRuns(null, list)).resolves.toEqual([])
    expect(list).not.toHaveBeenCalled()
  })

  it('com filtro consulta com ele', async () => {
    const list = vi.fn().mockResolvedValue([])
    await fetchWorkflowRuns({ workflow_id: 3, limit: 1 }, list)
    expect(list).toHaveBeenCalledWith({ workflow_id: 3, limit: 1 })
  })
})

describe('runModalSettings', () => {
  const team = { default_model: 'opus', permission_mode: 'total' }

  it('herda permissão e modelo do time quando o workflow não define', () => {
    expect(runModalSettings(workflow({ team_id: 3 }), team)).toEqual({
      model: 'opus',
      fullAccess: true,
      ready: true
    })
  })

  it('não libera rodar enquanto o time do workflow não carregou', () => {
    expect(runModalSettings(workflow({ team_id: 3 }), undefined).ready).toBe(false)
    expect(runModalSettings(workflow(), undefined).ready).toBe(true)
  })
})

describe('leanItems', () => {
  const pos = { x: 0, y: 0 }
  it('lista o MCP, os agentes dos nós e dos membros e as skills deles, sem repetir', () => {
    const graph = {
      nodes: [
        { id: 'i', type: 'inicio' as const, position: pos },
        { id: 'a', type: 'agente' as const, position: pos, agent_id: 1, skill_ids: [12] },
        { id: 'm', type: 'membro' as const, position: pos, member_id: 7 },
        { id: 'm2', type: 'membro' as const, position: pos, member_id: 8 },
        { id: 'x', type: 'instrucao' as const, position: pos, skill_ids: [11] }
      ],
      edges: []
    }
    const members = [
      { id: 7, agent_id: 2 },
      { id: 8, agent_id: 1 }
    ]
    const agents = [
      { id: 1, name: 'Executor', skill_ids: [11] },
      { id: 2, name: 'Revisor', skill_ids: [] },
      { id: 3, name: 'Fora', skill_ids: [13] }
    ]
    const skills = [
      { id: 11, name: 'testes' },
      { id: 12, name: 'git' },
      { id: 13, name: 'docs' }
    ]
    expect(leanItems(graph, members, agents, skills).map((i) => i.key)).toEqual([
      'mcp',
      'a1',
      'a2',
      's11',
      's12'
    ])
  })

  it('grafo sem passo de trabalho fica só com o MCP', () => {
    expect(leanItems({ nodes: [], edges: [] }, [], [], [])).toEqual([
      { key: 'mcp', kind: 'mcp', name: 'MCP da Pamis' }
    ])
  })
})
