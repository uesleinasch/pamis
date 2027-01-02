import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkflowGraph } from '@shared/types'
import {
  ACTIVE_RUN_STATUSES,
  activeTaskRuns,
  agentUsage,
  closeRuns,
  closeRunIds,
  closeWaitingSteps,
  countDelegations,
  runTreeIds,
  memberDeliveries,
  runAutoMode,
  setRunAutoMode,
  recordRefusedDelegation,
  createAgent,
  createRun,
  createRunStep,
  createSkill,
  createWorkflow,
  deleteAgent,
  deleteRuns,
  deleteSkill,
  deleteWorkflow,
  emptyWorkflowGraph,
  ensureWorkflowSchema,
  getAgent,
  getRun,
  getRunStep,
  getWorkflow,
  listAgentUsage,
  listAgents,
  listClaudeProjectDirs,
  listRuns,
  readEngineState,
  readRunSettings,
  saveRunSettings,
  reopenStoppedRun,
  saveEngineState,
  listRunSteps,
  liveStepProcesses,
  prunableRuns,
  orphanRunDirs,
  runStepTree,
  setStepPid,
  setStepSessionCost,
  setStepTelemetry,
  recordStepTelemetry,
  stepTelemetryReport,
  sessionCostUsd,
  updateAgent,
  updateRun,
  updateRunStep,
  undeliveredSubRuns,
  updateWorkflow
} from './workflowQueries'
import type { SqliteLike } from './tagQueries'
import { createMember, createTeam, ensureTeamSchema } from './teamQueries'
import { runsToStart } from './workflowRunPlan'
import { ensureFeedSchema } from './feedQueries'

function adapt(raw: DatabaseSync): SqliteLike {
  return {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      raw.exec('BEGIN')
      try {
        fn()
        raw.exec('COMMIT')
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    }
  }
}

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, status TEXT DEFAULT 'active', working_dir TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
  `)
  db = adapt(raw)
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
})

function graphWith(agentId: number, skillIds: number[] = []): WorkflowGraph {
  return {
    nodes: [
      { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } },
      { id: 'n1', type: 'agente', position: { x: 1, y: 0 }, agent_id: agentId, skill_ids: skillIds }
    ],
    edges: [{ id: 'e1', source: 'inicio', target: 'n1' }]
  }
}

function setEndedAt(runId: number, endedAt: string): void {
  raw.prepare('UPDATE workflow_runs SET ended_at = ? WHERE id = ?').run(endedAt, runId)
}

describe('ensureWorkflowSchema', () => {
  it('roda duas vezes sem erro e adiciona tasks.workflow_id uma vez', () => {
    ensureWorkflowSchema(db)
    const columns = raw.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
    expect(columns.filter((c) => c.name === 'workflow_id')).toHaveLength(1)
  })

  it('banco antigo ganha as colunas de telemetria do passo, vazias nos passos que já existiam', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const old = createRunStep(db, { run_id: run.id, node_id: 'n', node_type: 'agente' })
    for (const name of ['input_tokens', 'tool_calls', 'actual_model']) {
      raw.prepare(`ALTER TABLE workflow_run_steps DROP COLUMN ${name}`).run()
    }
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    const columns = raw.prepare("PRAGMA table_info('workflow_run_steps')").all() as {
      name: string
    }[]
    for (const name of ['input_tokens', 'tool_calls', 'actual_model']) {
      expect(columns.filter((c) => c.name === name)).toHaveLength(1)
    }
    expect(getRunStep(db, old.id)).toMatchObject({
      input_tokens: null,
      tool_calls: null,
      actual_model: null
    })
  })

  it('banco antigo ganha a tabela da telemetria durável, sem chave que a poda siga', () => {
    raw.prepare('DROP TABLE workflow_step_telemetry').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM workflow_step_telemetry').get()).toEqual({ n: 0 })
    expect(raw.prepare("PRAGMA foreign_key_list('workflow_step_telemetry')").all()).toEqual([])
  })

  it('banco antigo ganha as colunas novas da telemetria e guarda a linha que já tinha', () => {
    for (const column of [
      'seconds',
      'first_turn_tokens',
      'toolset_calls',
      'exit_code',
      'parent_step_id',
      'status'
    ]) {
      raw.prepare(`ALTER TABLE workflow_step_telemetry DROP COLUMN ${column}`).run()
    }
    for (const column of ['first_turn_tokens', 'toolset_calls']) {
      raw.prepare(`ALTER TABLE workflow_run_steps DROP COLUMN ${column}`).run()
    }
    raw
      .prepare(
        "INSERT INTO workflow_step_telemetry (step_id, run_id, workflow_id, node_type) VALUES (1, 2, 3, 'agente')"
      )
      .run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    expect(stepTelemetryReport(db, { run_id: 2 }).rows).toEqual([
      expect.objectContaining({
        step_id: 1,
        seconds: 0,
        first_turn_tokens: 0,
        toolset_calls: 0,
        exit_code: null,
        parent_step_id: null,
        status: null
      })
    ])
    const names = raw.prepare("PRAGMA table_info('workflow_run_steps')").all() as { name: string }[]
    expect(names.map((c) => c.name)).toEqual(
      expect.arrayContaining(['first_turn_tokens', 'toolset_calls'])
    )
  })

  it('acrescenta workflow_runs.working_dir num banco antigo', () => {
    raw.prepare('ALTER TABLE workflow_runs DROP COLUMN working_dir').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    const columns = raw.prepare("PRAGMA table_info('workflow_runs')").all() as { name: string }[]
    expect(columns.filter((c) => c.name === 'working_dir')).toHaveLength(1)
  })

  it('banco antigo ganha workflows.allowed_tools vazio', () => {
    const wf = createWorkflow(db, { name: 'Antigo' })
    raw.prepare('ALTER TABLE workflows DROP COLUMN allowed_tools').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    expect(getWorkflow(db, wf.id)?.allowed_tools).toEqual([])
  })

  it('banco antigo ganha workflows.lean_steps ligado em todo workflow', () => {
    const wf = createWorkflow(db, { name: 'Antigo', lean_steps: false })
    raw.prepare('ALTER TABLE workflows DROP COLUMN lean_steps').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    const columns = raw.prepare("PRAGMA table_info('workflows')").all() as { name: string }[]
    expect(columns.filter((c) => c.name === 'lean_steps')).toHaveLength(1)
    expect(getWorkflow(db, wf.id)?.lean_steps).toBe(true)
  })

  it.each(['helper_agents', 'step_toolset', 'short_output'] as const)(
    'banco antigo ganha workflows.%s ligado em todo workflow',
    (column) => {
      const wf = createWorkflow(db, { name: 'Antigo', [column]: false })
      expect(getWorkflow(db, wf.id)?.[column]).toBe(false)
      raw.prepare(`ALTER TABLE workflows DROP COLUMN ${column}`).run()
      ensureWorkflowSchema(db)
      ensureWorkflowSchema(db)
      expect(getWorkflow(db, wf.id)?.[column]).toBe(true)
    }
  )

  it('banco antigo ganha workflows.member_session_mode em nova', () => {
    const wf = createWorkflow(db, { name: 'Antigo', member_session_mode: 'continuar' })
    raw.prepare('ALTER TABLE workflows DROP COLUMN member_session_mode').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    const columns = raw.prepare("PRAGMA table_info('workflows')").all() as { name: string }[]
    expect(columns.filter((c) => c.name === 'member_session_mode')).toHaveLength(1)
    expect(getWorkflow(db, wf.id)?.member_session_mode).toBe('nova')
  })

  it('banco antigo ganha workflows.by_task ligado em quem usa {{task.*}}', () => {
    const plain = createWorkflow(db, { name: 'Sem task' })
    const graph = {
      nodes: [
        { id: 'a', type: 'agente' as const, position: { x: 0, y: 0 }, prompt: '{{ task.nome }}' }
      ],
      edges: []
    }
    const withTask = createWorkflow(db, { name: 'Com task', graph })
    raw.prepare('ALTER TABLE workflows DROP COLUMN by_task').run()
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    expect(getWorkflow(db, plain.id)?.by_task).toBe(false)
    expect(getWorkflow(db, withTask.id)?.by_task).toBe(true)
  })

  it('tools do MCP com o nome antigo viram pamis, uma vez só', () => {
    const old = createAgent(db, {
      name: 'Antigo',
      allowed_tools: ['mcp__crafytask', 'mcp__pamis', 'mcp__ticktask__get_task', 'Read']
    })
    const other = createAgent(db, { name: 'Novo', allowed_tools: ['Read'] })
    ensureWorkflowSchema(db)
    ensureWorkflowSchema(db)
    expect(getAgent(db, old.id)?.allowed_tools).toEqual([
      'mcp__pamis',
      'mcp__pamis__get_task',
      'Read'
    ])
    expect(getAgent(db, other.id)?.allowed_tools).toEqual(['Read'])
  })

  it('apagar o workflow limpa tasks.workflow_id', () => {
    const wf = createWorkflow(db, { name: 'W' })
    raw.prepare("INSERT INTO tasks (name, workflow_id) VALUES ('t', ?)").run(wf.id)
    deleteWorkflow(db, wf.id)
    expect(raw.prepare('SELECT workflow_id FROM tasks').get()).toEqual({ workflow_id: null })
  })
})

describe('agentes e skills', () => {
  it('cria com skills, lista e troca as skills', () => {
    const s1 = createSkill(db, { name: 'Revisar' })
    const s2 = createSkill(db, { name: 'Testar' })
    const agent = createAgent(db, {
      name: '  Dev  ',
      allowed_tools: ['Read'],
      skill_ids: [s2.id, s1.id]
    })
    expect(agent).toMatchObject({
      name: 'Dev',
      allowed_tools: ['Read'],
      skill_ids: [s1.id, s2.id],
      source: 'local',
      team_id: null
    })

    updateAgent(db, agent.id, { skill_ids: [s2.id], model: 'opus' })
    expect(getAgent(db, agent.id)).toMatchObject({ skill_ids: [s2.id], model: 'opus' })
    expect(listAgents(db).map((a) => a.name)).toEqual(['Dev'])
  })

  it('agente do Claude Code não se repete: o mesmo nome externo devolve o registro existente', () => {
    const first = createAgent(db, { name: 'revisor', source: 'claude', external_name: 'revisor' })
    const again = createAgent(db, { name: 'revisor', source: 'claude', external_name: ' revisor ' })
    expect(again.id).toBe(first.id)
    const local = createAgent(db, { name: 'revisor', external_name: 'revisor' })
    expect(local.id).not.toBe(first.id)
    expect(listAgents(db)).toHaveLength(2)
  })

  it('recusa nome vazio', () => {
    expect(() => createAgent(db, { name: '  ' })).toThrow(/vazio/)
  })

  it('recusa apagar agente usado em nó e apaga depois de sair do grafo', () => {
    const agent = createAgent(db, { name: 'Dev' })
    const wf = createWorkflow(db, { name: 'Deploy', graph: graphWith(agent.id) })
    expect(agentUsage(db, agent.id)).toEqual([
      { workflow_id: wf.id, workflow_name: 'Deploy', node_id: 'n1' }
    ])
    expect(() => deleteAgent(db, agent.id)).toThrow(/Deploy/)

    updateWorkflow(db, wf.id, { graph: emptyWorkflowGraph() })
    deleteAgent(db, agent.id)
    expect(getAgent(db, agent.id)).toBeUndefined()
  })

  it('lista o uso de cada agente: workflows sem repetir e cargos dos times', () => {
    const dev = createAgent(db, { name: 'Dev' })
    const idle = createAgent(db, { name: 'Parado' })
    const twice: WorkflowGraph = {
      nodes: [
        ...graphWith(dev.id).nodes,
        { id: 'n2', type: 'agente', position: { x: 2, y: 0 }, agent_id: dev.id }
      ],
      edges: []
    }
    const wf = createWorkflow(db, { name: 'Deploy', graph: twice })
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Core' })
    const member = createMember(db, { team_id: team.id, role: 'Executor', agent_id: dev.id })

    const usage = listAgentUsage(db)
    expect(usage).toEqual([
      {
        agent_id: dev.id,
        workflows: [{ workflow_id: wf.id, workflow_name: 'Deploy' }],
        members: [
          {
            member_id: member.id,
            role: 'Executor',
            team_id: team.id,
            team_name: 'Core',
            support: false,
            when_to_use: ''
          }
        ]
      }
    ])
    expect(usage.some((u) => u.agent_id === idle.id)).toBe(false)
  })

  it('agente usado só como apoio aparece no uso e não pode ser apagado', () => {
    const rev = createAgent(db, { name: 'Revisor' })
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Core' })
    const member = createMember(db, {
      team_id: team.id,
      role: 'Dev',
      support_agents: [{ agent_id: rev.id, when_to_use: 'revisar' }]
    })
    expect(listAgentUsage(db)).toEqual([
      {
        agent_id: rev.id,
        workflows: [],
        members: [
          {
            member_id: member.id,
            role: 'Dev',
            team_id: team.id,
            team_name: 'Core',
            support: true,
            when_to_use: 'revisar'
          }
        ]
      }
    ])
    expect(() => deleteAgent(db, rev.id)).toThrow(
      'O agente está em uso pelos membros: apoio de Dev (Core).'
    )
  })

  it('workflow com nó Membro conta para o agente principal do membro', () => {
    const dev = createAgent(db, { name: 'Dev' })
    const rev = createAgent(db, { name: 'Revisor' })
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Core' })
    const member = createMember(db, {
      team_id: team.id,
      role: 'Executor',
      agent_id: dev.id,
      support_agents: [{ agent_id: rev.id, when_to_use: 'revisar' }]
    })
    const wf = createWorkflow(db, {
      name: 'Entrega',
      team_id: team.id,
      graph: {
        nodes: [
          { id: 'm1', type: 'membro', position: { x: 0, y: 0 }, member_id: member.id },
          { id: 'm2', type: 'membro', position: { x: 1, y: 0 }, member_id: member.id }
        ],
        edges: []
      }
    })

    const usage = listAgentUsage(db)
    expect(usage.find((u) => u.agent_id === dev.id)?.workflows).toEqual([
      { workflow_id: wf.id, workflow_name: 'Entrega' }
    ])
    expect(usage.find((u) => u.agent_id === rev.id)?.workflows).toEqual([])
  })

  it('recusa apagar skill usada em nó; vínculo com agente não impede', () => {
    const used = createSkill(db, { name: 'A' })
    const linked = createSkill(db, { name: 'B' })
    const agent = createAgent(db, { name: 'Dev', skill_ids: [linked.id] })
    createWorkflow(db, { name: 'W', graph: graphWith(agent.id, [used.id]) })

    expect(() => deleteSkill(db, used.id)).toThrow(/W/)
    deleteSkill(db, linked.id)
    expect(getAgent(db, agent.id)?.skill_ids).toEqual([])
  })
})

describe('workflows', () => {
  it('cria com o grafo inicial e converte JSON e booleano', () => {
    const wf = createWorkflow(db, {
      name: 'W',
      schedule: { type: 'diario', time: '06:00' },
      schedule_enabled: true
    })
    expect(wf).toMatchObject({
      graph: emptyWorkflowGraph(),
      session_mode: 'unica',
      step_timeout_seconds: 1800,
      schedule: { type: 'diario', time: '06:00' },
      schedule_enabled: true
    })
    expect(wf.step_budget_usd).toBeNull()
    expect(wf.by_task).toBe(false)
    expect(wf.lean_steps).toBe(true)
    expect(wf).toMatchObject({ helper_agents: true, step_toolset: true, short_output: true })
    expect(wf.member_session_mode).toBe('nova')
    expect(wf.allowed_tools).toEqual([])
    const origin = { run_id: 57, feed_item_id: 18, at: '2026-12-10 14:10:00' }
    updateWorkflow(db, wf.id, {
      schedule: null,
      schedule_enabled: false,
      step_budget_usd: 1.5,
      by_task: true,
      lean_steps: false,
      helper_agents: false,
      step_toolset: false,
      short_output: false,
      member_session_mode: 'continuar',
      allowed_tools: [{ rule: 'WebSearch', origin }]
    })
    expect(getWorkflow(db, wf.id)).toMatchObject({
      schedule: null,
      schedule_enabled: false,
      step_budget_usd: 1.5,
      by_task: true,
      lean_steps: false,
      helper_agents: false,
      step_toolset: false,
      short_output: false,
      member_session_mode: 'continuar',
      allowed_tools: [{ rule: 'WebSearch', origin }]
    })
  })

  it('update sem origem mantém a origem gravada da regra', () => {
    const origin = { run_id: 57, feed_item_id: 18, at: '2026-12-10 14:10:00' }
    const wf = createWorkflow(db, { name: 'W', allowed_tools: [{ rule: 'WebSearch', origin }] })
    updateWorkflow(db, wf.id, { allowed_tools: [{ rule: 'WebSearch' }, { rule: 'Read' }] })
    expect(getWorkflow(db, wf.id)?.allowed_tools).toEqual([
      { rule: 'WebSearch', origin },
      { rule: 'Read' }
    ])
  })

  it('lê allowed_tools gravado no formato antigo (string[])', () => {
    const wf = createWorkflow(db, { name: 'W' })
    db.prepare('UPDATE workflows SET allowed_tools = ? WHERE id = ?').run(
      JSON.stringify(['WebSearch', 'Bash(npm test:*)']),
      wf.id
    )
    expect(getWorkflow(db, wf.id)?.allowed_tools).toEqual([
      { rule: 'WebSearch' },
      { rule: 'Bash(npm test:*)' }
    ])
  })

  it('recusa apagar com run ativa e devolve as runs apagadas', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    expect(() => deleteWorkflow(db, wf.id)).toThrow(/fila/)
    updateRun(db, run.id, { status: 'cancelada' })
    expect(deleteWorkflow(db, wf.id)).toEqual([run.id])
    expect(getRun(db, run.id)).toBeUndefined()
  })
})

describe('runs', () => {
  it('time sem modelo padrão não cria execução; com modelo, cria', () => {
    const team = createTeam(db, { name: 'Sem modelo' })
    const wf = createWorkflow(db, { name: 'W', team_id: team.id })
    const start = (): unknown => createRun(db, { workflow_id: wf.id, origin: 'manual' })
    expect(start).toThrow(/Sem modelo está sem modelo/)
    db.prepare('UPDATE agent_teams SET default_model = ? WHERE id = ?').run(
      'claude-haiku-5-5',
      team.id
    )
    expect(start).not.toThrow()
  })

  it('copia o grafo e herda o time do workflow', () => {
    const agent = createAgent(db, { name: 'Dev' })
    const wf = createWorkflow(db, { name: 'W', team_id: 7, graph: graphWith(agent.id) })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual', input: 'oi' })
    updateWorkflow(db, wf.id, { graph: emptyWorkflowGraph() })

    expect(getRun(db, run.id)).toMatchObject({
      status: 'fila',
      team_id: 7,
      workflow_name: 'W',
      input: 'oi',
      graph_snapshot: graphWith(agent.id),
      started_at: null
    })
  })

  it('copia o organograma do time, com agente e instruções, e não acompanha mudanças', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const agent = createAgent(db, { name: 'Dev', instructions: 'Programe.' })
    const lead = createMember(db, { team_id: team.id, role: 'CEO', agent_id: agent.id })
    const wf = createWorkflow(db, { name: 'W', team_id: team.id })
    const global = createWorkflow(db, { name: 'G' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateAgent(db, agent.id, { instructions: 'Outra coisa.' })
    createMember(db, { team_id: team.id, role: 'Novo' })

    expect(getRun(db, run.id)?.team_snapshot).toEqual({
      members: [
        {
          ...lead,
          agent_name: 'Dev',
          agent_instructions: 'Programe.',
          support_agents: []
        }
      ]
    })
    expect(createRun(db, { workflow_id: global.id, origin: 'manual' }).team_snapshot).toBeNull()
  })

  it('a cópia do organograma leva os agentes de apoio com o nome da época', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const rev = createAgent(db, { name: 'Revisor' })
    createMember(db, {
      team_id: team.id,
      role: 'Dev',
      support_agents: [{ agent_id: rev.id, when_to_use: 'revisar' }]
    })
    const wf = createWorkflow(db, { name: 'W', team_id: team.id })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateAgent(db, rev.id, { name: 'Outro nome' })

    expect(getRun(db, run.id)?.team_snapshot?.members[0].support_agents).toEqual([
      { agent_id: rev.id, when_to_use: 'revisar', agent_name: 'Revisor' }
    ])
  })

  it('cópia antiga, sem agentes de apoio, sai com a lista vazia', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    createMember(db, { team_id: team.id, role: 'Dev' })
    const wf = createWorkflow(db, { name: 'W', team_id: team.id })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    raw
      .prepare(
        `UPDATE workflow_runs SET team_snapshot = json_remove(team_snapshot, '$.members[0].support_agents')`
      )
      .run()
    expect(getRun(db, run.id)?.team_snapshot?.members[0].support_agents).toEqual([])
  })

  it('recusa workflow inexistente', () => {
    expect(() => createRun(db, { workflow_id: 99, origin: 'manual' })).toThrow(/não encontrado/)
  })

  it('muda de estado com início, pausa e fim', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })

    expect(run.working_dir).toBeNull()
    updateRun(db, run.id, { status: 'rodando', working_dir: '/t' })
    const started = getRun(db, run.id)?.started_at
    expect(started).not.toBeNull()
    expect(getRun(db, run.id)?.working_dir).toBe('/t')

    updateRun(db, run.id, { status: 'pausada', pause_reason: 'e1' })
    expect(getRun(db, run.id)?.pause_reason).toBe('e1')

    updateRun(db, run.id, { status: 'rodando', cost_usd: 0.5 })
    updateRun(db, run.id, { status: 'ok', output: 'pronto' })
    expect(getRun(db, run.id)).toMatchObject({
      status: 'ok',
      pause_reason: null,
      cost_usd: 0.5,
      output: 'pronto',
      started_at: started
    })
    expect(getRun(db, run.id)?.ended_at).not.toBeNull()
    expect(() => updateRun(db, run.id, { status: 'rodando' })).toThrow(/ok para rodando/)
  })

  it('guarda o retrato de workflow, time e membros da execução', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    expect(readRunSettings(db, run.id)).toBeNull()
    saveRunSettings(db, run.id, { workflow: wf, team: null, members: [] })
    expect(readRunSettings(db, run.id)).toEqual({ workflow: wf, team: null, members: [] })
  })

  it('a run que falhou no limite de turnos reabre uma vez, com o estado e o passo de antes', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: run.id, node_type: 'agente', max_turns: 40 })
    updateRun(db, run.id, { status: 'rodando' })
    updateRunStep(db, step.id, { status: 'falhou', error: 'limite', stop_reason: 'turns' })
    updateRun(db, run.id, { status: 'falhou', error: 'limite' })
    saveEngineState(db, run.id, '{"x":1}')

    reopenStoppedRun(db, run.id, step.id)
    expect(getRun(db, run.id)).toMatchObject({ status: 'aguardando', error: null, ended_at: null })
    expect(getRunStep(db, step.id)).toMatchObject({
      status: 'aguardando',
      error: null,
      ended_at: null,
      stop_reason: null,
      max_turns: 40
    })
    expect(readEngineState(db, run.id)).toBe('{"x":1}')
  })

  it('aguardando guarda o estado do motor até sair dele; o passo volta a rodar', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: run.id, node_type: 'pergunta' })
    updateRun(db, run.id, { status: 'rodando' })
    saveEngineState(db, run.id, '{"x":1}')
    expect(readEngineState(db, run.id)).toBeNull()
    updateRun(db, run.id, { status: 'aguardando' })
    saveEngineState(db, run.id, '{"x":1}')
    updateRunStep(db, step.id, { status: 'aguardando' })
    expect(readEngineState(db, run.id)).toBe('{"x":1}')
    expect(listRuns(db, { status: ACTIVE_RUN_STATUSES }).map((r) => r.id)).toEqual([run.id])

    updateRunStep(db, step.id, { status: 'rodando' })
    updateRunStep(db, step.id, { status: 'aguardando' })
    updateRun(db, run.id, { status: 'rodando' })
    expect(readEngineState(db, run.id)).toBeNull()
    updateRun(db, run.id, { status: 'aguardando' })
    updateRun(db, run.id, { status: 'cancelada' })
    closeWaitingSteps(db, run.id, 'cancelada')
    expect(getRunStep(db, step.id)?.status).toBe('cancelada')
    expect(() => updateRunStep(db, step.id, { status: 'rodando' })).toThrow(
      /cancelada para rodando/
    )
  })

  it('lista com filtros por workflow, time, task e estado', () => {
    const a = createWorkflow(db, { name: 'A', team_id: 1 })
    const b = createWorkflow(db, { name: 'B' })
    raw.exec("INSERT INTO tasks (name) VALUES ('t')")
    const r1 = createRun(db, { workflow_id: a.id, origin: 'time', task_id: 1 })
    const r2 = createRun(db, { workflow_id: b.id, origin: 'manual' })
    const r3 = createRun(db, { workflow_id: b.id, origin: 'agenda' })
    updateRun(db, r3.id, { status: 'cancelada' })

    const ids = (filters: Parameters<typeof listRuns>[1]): number[] =>
      listRuns(db, filters).map((r) => r.id)
    expect(ids({})).toEqual([r3.id, r2.id, r1.id])
    expect(ids({ workflow_id: b.id })).toEqual([r3.id, r2.id])
    expect(ids({ team_id: 1 })).toEqual([r1.id])
    expect(ids({ task_id: 1 })).toEqual([r1.id])
    expect(ids({ status: ['fila'] })).toEqual([r2.id, r1.id])
    expect(ids({ limit: 1, offset: 1 })).toEqual([r2.id])
    expect(listRuns(db)[0]).not.toHaveProperty('graph_snapshot')
  })

  it('conta as delegações da run em todos os níveis', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const other = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const top = createRunStep(db, { run_id: run.id, node_id: 'n1', node_type: 'membro' })
    const child = createRunStep(db, {
      run_id: run.id,
      node_id: 'n1',
      node_type: 'delegacao',
      parent_step_id: top.id,
      depth: 1
    })
    createRunStep(db, {
      run_id: run.id,
      node_id: 'n1',
      node_type: 'delegacao',
      parent_step_id: child.id,
      depth: 2
    })
    createRunStep(db, { run_id: other.id, node_id: 'n1', node_type: 'delegacao' })
    expect(countDelegations(db, run.id)).toBe(2)
  })

  it('conta as delegações e as sub-runs da execução raiz, de qualquer nível', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const root = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: root.id, node_id: 'n1', node_type: 'membro' })
    createRunStep(db, { run_id: root.id, node_id: 'n1', node_type: 'delegacao', depth: 1 })
    const sub = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: step.id })
    const subStep = createRunStep(db, { run_id: sub.id, node_id: 'n1', node_type: 'membro' })
    createRunStep(db, { run_id: sub.id, node_id: 'n1', node_type: 'delegacao', depth: 1 })
    const deep = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: subStep.id })
    createRunStep(db, { run_id: deep.id, node_id: 'n1', node_type: 'delegacao', depth: 1 })
    const unrelated = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    createRunStep(db, { run_id: unrelated.id, node_id: 'n1', node_type: 'delegacao' })

    expect(countDelegations(db, root.id)).toBe(5)
    expect(countDelegations(db, sub.id)).toBe(5)
    expect(countDelegations(db, deep.id)).toBe(5)
    expect(countDelegations(db, 9999)).toBe(0)

    const tree = [root.id, sub.id, deep.id].sort((a, b) => a - b)
    expect(runTreeIds(db, deep.id)).toEqual(tree)
    expect(runTreeIds(db, unrelated.id)).toEqual([unrelated.id])
    expect(
      listRuns(db, { ids: tree })
        .map((r) => r.id)
        .sort((a, b) => a - b)
    ).toEqual(tree)
    expect(listRuns(db, { ids: [] })).toEqual([])
  })

  it('lista os últimos passos ok do membro na árvore inteira da execução raiz', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const root = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = (runId: number, member: number, status: string, output: string | null): number => {
      const s = createRunStep(db, {
        run_id: runId,
        node_id: 'n1',
        node_type: 'membro',
        member_id: member
      })
      updateRunStep(db, s.id, { status: status as 'ok', output })
      return s.id
    }
    const first = step(root.id, 7, 'ok', 'primeira')
    step(root.id, 7, 'falhou', 'quebrou')
    step(root.id, 7, 'ok', '   ')
    step(root.id, 8, 'ok', 'de outro membro')
    const sub = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: first })
    const inSub = step(sub.id, 7, 'ok', 'na sub-run')
    const last = step(root.id, 7, 'ok', 'última')
    const other = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    step(other.id, 7, 'ok', 'outra execução')

    expect(memberDeliveries(db, sub.id, 7, 5)).toEqual([
      { id: first, output: 'primeira' },
      { id: inSub, output: 'na sub-run' },
      { id: last, output: 'última' }
    ])
    expect(memberDeliveries(db, root.id, 7, 2).map((s) => s.id)).toEqual([inSub, last])
    expect(memberDeliveries(db, root.id, 99, 5)).toEqual([])
  })

  it('guarda o auto mode na execução raiz e vale para toda a árvore', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const root = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: root.id, node_id: 'n1', node_type: 'membro' })
    const sub = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: step.id })
    const other = createRun(db, { workflow_id: wf.id, origin: 'manual' })

    expect(runAutoMode(db, sub.id)).toBe(false)
    setRunAutoMode(db, sub.id, true)
    expect(runAutoMode(db, root.id)).toBe(true)
    expect(runAutoMode(db, sub.id)).toBe(true)
    expect(runAutoMode(db, other.id)).toBe(false)
    setRunAutoMode(db, root.id, false)
    expect(runAutoMode(db, sub.id)).toBe(false)
  })

  it('poda só runs encerradas há mais de 7 dias, com os logs dos passos', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const old = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const s1 = createRunStep(db, { run_id: old.id, node_id: 'n1', node_type: 'agente' })
    const s2 = createRunStep(db, { run_id: old.id, node_id: 'n2', node_type: 'agente' })
    updateRun(db, old.id, { status: 'falhou' })
    setEndedAt(old.id, '2026-11-26 09:59:59')

    const recent = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, recent.id, { status: 'rodando' })
    updateRun(db, recent.id, { status: 'ok' })
    setEndedAt(recent.id, '2026-11-27 10:00:01')

    const empty = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, empty.id, { status: 'cancelada' })
    setEndedAt(empty.id, '2026-10-01 00:00:00')

    const running = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, running.id, { status: 'rodando' })

    const result = prunableRuns(db, '/runs', new Date('2026-12-04T10:00:00Z'))
    expect(result).toEqual({
      run_ids: [old.id, empty.id],
      log_paths: [
        join('/runs', String(old.id), `${s1.id}.jsonl`),
        join('/runs', String(old.id), `${s2.id}.jsonl`)
      ]
    })

    deleteRuns(db, result.run_ids)
    expect(listRuns(db).map((r) => r.id)).toEqual([running.id, recent.id])
    expect(listRunSteps(db, old.id)).toEqual([])
  })

  it('[WF-08] pastas de log sem run no banco são órfãs (as de depois de um backup restaurado)', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const later = String(run.id + 1)
    expect(orphanRunDirs(db, [String(run.id), later, 'plugin', '.tmp'])).toEqual([later])
  })
  it('guarda o PID do passo e lista só os passos rodando que tinham processo', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, run.id, { status: 'rodando' })
    const live = createRunStep(db, { run_id: run.id, node_id: 'n1', node_type: 'agente' })
    const done = createRunStep(db, { run_id: run.id, node_id: 'n2', node_type: 'agente' })
    createRunStep(db, { run_id: run.id, node_id: 'n3', node_type: 'condicao' })
    setStepPid(db, live.id, 4242)
    setStepPid(db, done.id, 4343)
    updateRunStep(db, done.id, { status: 'ok' })

    expect(liveStepProcesses(db)).toEqual([{ id: live.id, run_id: run.id, pid: 4242 }])
  })

  it('telemetria do passo: regravada inteira e lida com as ferramentas como objeto', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: run.id, node_id: 'n', node_type: 'agente' })
    const telemetry = {
      input_tokens: 4,
      output_tokens: 147,
      cache_read_tokens: 46867,
      cache_creation_tokens: 8121,
      num_turns: 2,
      tool_calls: { Bash: 3, mcp__pamis__get_task: 1 },
      bash_seconds: 10,
      other_tool_seconds: 4.5,
      actual_model: 'claude-haiku-5-5',
      first_turn_tokens: 45000,
      toolset_calls: 2
    }
    setStepTelemetry(db, step.id, { ...telemetry, num_turns: 1, tool_calls: {} })
    setStepTelemetry(db, step.id, telemetry)

    expect(getRunStep(db, step.id)).toMatchObject(telemetry)
    expect(listRunSteps(db, run.id)[0]).toMatchObject(telemetry)
  })

  describe('telemetria durável', () => {
    const usage = {
      input_tokens: 10,
      output_tokens: 200,
      cache_read_tokens: 3000,
      cache_creation_tokens: 400,
      num_turns: 5,
      tool_calls: { Bash: 3, Agent: 2 },
      bash_seconds: 12,
      other_tool_seconds: 4.5,
      actual_model: 'claude-opus-5-6',
      first_turn_tokens: 45000,
      toolset_calls: 2
    }
    const sums = {
      input_tokens: 10,
      output_tokens: 200,
      cache_read_tokens: 3000,
      cache_creation_tokens: 400,
      num_turns: 5,
      bash_seconds: 12,
      other_tool_seconds: 4.5,
      agent_calls: 2,
      seconds: 90,
      toolset_calls: 2
    }
    const stored = (): unknown[] =>
      raw.prepare('SELECT * FROM workflow_step_telemetry ORDER BY step_id').all()
    const setRecordedAt = (stepId: number, at: string): void => {
      raw
        .prepare('UPDATE workflow_step_telemetry SET recorded_at = ? WHERE step_id = ?')
        .run(at, stepId)
    }
    const setTimes = (stepId: number, startedAt: string, endedAt: string | null): void => {
      raw
        .prepare('UPDATE workflow_run_steps SET started_at = ?, ended_at = ? WHERE id = ?')
        .run(startedAt, endedAt, stepId)
    }
    const finished = (
      runId: number,
      nodeId: string,
      costUsd: number,
      memberId?: number
    ): number => {
      const step = createRunStep(db, {
        run_id: runId,
        node_id: nodeId,
        node_type: 'agente',
        member_id: memberId,
        iteration: 1
      })
      updateRunStep(db, step.id, { status: 'ok' })
      setTimes(step.id, '2026-12-01 10:00:00', '2026-12-01 10:01:30')
      setStepTelemetry(db, step.id, usage)
      recordStepTelemetry(db, step.id, costUsd)
      return step.id
    }

    it('grava o passo com workflow, time, cargo e chamadas de Agent; o relançamento troca os tokens e soma o custo', () => {
      const dev = createAgent(db, { name: 'Dev' })
      const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Core' })
      const member = createMember(db, { team_id: team.id, role: 'Revisor', agent_id: dev.id })
      const wf = createWorkflow(db, { name: 'W' })
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual', team_id: team.id })
      const step = finished(run.id, 'rev', 1.5, member.id)

      expect(stored()).toEqual([
        {
          step_id: step,
          run_id: run.id,
          workflow_id: wf.id,
          team_id: team.id,
          node_id: 'rev',
          node_type: 'agente',
          member_role: 'Revisor',
          iteration: 1,
          recorded_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
          cost_usd: 1.5,
          ...sums,
          actual_model: 'claude-opus-5-6',
          first_turn_tokens: 45000,
          exit_code: null,
          parent_step_id: null,
          status: 'ok'
        }
      ])

      setStepTelemetry(db, step, { ...usage, num_turns: 9, tool_calls: { Agent: 3 } })
      recordStepTelemetry(db, step, 0.25)
      expect(stored()).toEqual([
        expect.objectContaining({ step_id: step, cost_usd: 1.75, num_turns: 9, agent_calls: 3 })
      ])
    })

    it('passo sem telemetria não é gravado', () => {
      const wf = createWorkflow(db, { name: 'W' })
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      const step = createRunStep(db, { run_id: run.id, node_id: 'n', node_type: 'agente' })
      recordStepTelemetry(db, step.id, 2)
      expect(stored()).toEqual([])
    })

    it('o status e a duração acompanham o passo até o fim, também quando a execução é fechada', () => {
      const wf = createWorkflow(db, { name: 'W' })
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      const launched = (): number => {
        const step = createRunStep(db, { run_id: run.id, node_id: 'n', node_type: 'agente' })
        setStepTelemetry(db, step.id, usage)
        recordStepTelemetry(db, step.id, 1)
        setTimes(step.id, '2026-12-01 10:00:00', null)
        return step.id
      }
      const [ended, waiting, closed] = [launched(), launched(), launched()]
      const row = (id: number): { status: string; seconds: number } =>
        raw
          .prepare('SELECT status, seconds FROM workflow_step_telemetry WHERE step_id = ?')
          .get(id) as { status: string; seconds: number }
      expect(row(ended)).toMatchObject({ status: 'rodando' })

      updateRunStep(db, ended, { status: 'ok' })
      updateRunStep(db, waiting, { status: 'aguardando' })
      expect(row(waiting).status).toBe('aguardando')
      closeWaitingSteps(db, run.id, 'cancelada')
      expect(row(closed).status).toBe('rodando')
      closeRunIds(db, [run.id], 'falhou', null)

      const final = [ended, waiting, closed].map(row)
      expect(final.map((r) => r.status)).toEqual(['ok', 'cancelada', 'falhou'])
      const wall = raw
        .prepare(
          `SELECT CAST(ROUND((julianday(ended_at) - julianday(started_at)) * 86400) AS INTEGER) AS s
           FROM workflow_run_steps ORDER BY id`
        )
        .all() as { s: number }[]
      expect(final.map((r) => r.seconds)).toEqual(wall.map((w) => w.s))
      expect(final[0].seconds).toBeGreaterThan(0)
    })

    it('run_id traz só a execução, um passo por linha, com o Comando e a delegação, e sobrevive à exclusão', () => {
      const wf = createWorkflow(db, { name: 'W' })
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      const other = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      const lead = finished(run.id, 'dev', 1)
      finished(other.id, 'dev', 7)
      const child = createRunStep(db, {
        run_id: run.id,
        node_id: 'dev',
        node_type: 'delegacao',
        parent_step_id: lead
      })
      setStepTelemetry(db, child.id, usage)
      recordStepTelemetry(db, child.id, 0.5)
      const command = createRunStep(db, { run_id: run.id, node_id: 'suite', node_type: 'comando' })
      updateRunStep(db, command.id, { status: 'ok', exit_code: 2 })
      setTimes(command.id, '2026-12-01 10:00:00', '2026-12-01 10:10:00')
      recordStepTelemetry(db, command.id, 0)
      deleteRuns(db, [run.id, other.id])

      const report = stepTelemetryReport(db, { run_id: run.id })
      expect(report.workflows).toEqual([
        expect.objectContaining({ workflow_id: wf.id, runs: 1, steps: 3, cost_usd: 1.5 })
      ])
      expect(report.rows).toEqual([
        expect.objectContaining({ step_id: lead, parent_step_id: null, first_turn_tokens: 45000 }),
        expect.objectContaining({ step_id: child.id, parent_step_id: lead, toolset_calls: 2 }),
        expect.objectContaining({
          step_id: command.id,
          node_type: 'comando',
          status: 'ok',
          exit_code: 2,
          seconds: 600,
          input_tokens: 0,
          num_turns: 0,
          first_turn_tokens: 0,
          actual_model: null
        })
      ])
      expect(stepTelemetryReport(db, { workflow_id: wf.id })).not.toHaveProperty('rows')
    })

    it('a poda apaga a execução e o passo, e a telemetria durável fica', () => {
      const wf = createWorkflow(db, { name: 'W' })
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      updateRun(db, run.id, { status: 'rodando' })
      finished(run.id, 'n', 3)
      updateRun(db, run.id, { status: 'ok' })
      setEndedAt(run.id, '2026-11-01 00:00:00')

      const { run_ids } = prunableRuns(db, '/runs', new Date('2026-12-04T10:00:00Z'))
      expect(run_ids).toEqual([run.id])
      deleteRuns(db, run_ids)

      expect(listRunSteps(db, run.id)).toEqual([])
      expect(stepTelemetryReport(db).workflows).toEqual([
        { workflow_id: wf.id, runs: 1, steps: 1, cost_usd: 3, ...sums }
      ])
    })

    it('soma por workflow e por nó, membro e modelo, filtrando por workflow e período', () => {
      const a = createWorkflow(db, { name: 'A' })
      const b = createWorkflow(db, { name: 'B' })
      const before = createRun(db, { workflow_id: a.id, origin: 'manual' })
      const after = createRun(db, { workflow_id: a.id, origin: 'manual' })
      const other = createRun(db, { workflow_id: b.id, origin: 'manual' })
      setRecordedAt(finished(before.id, 'dev', 4), '2026-12-10 23:59:59')
      setRecordedAt(finished(after.id, 'dev', 1), '2026-12-20 00:00:00')
      setRecordedAt(finished(after.id, 'dev', 1), '2026-12-20 12:00:00')
      setRecordedAt(finished(after.id, 'rev', 0.5), '2026-12-21 23:59:59')
      setRecordedAt(finished(other.id, 'dev', 7), '2026-12-20 12:00:00')

      const twice = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, v * 2]))
      const thrice = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, v * 3]))
      const node = { node_type: 'agente', member_role: null, actual_model: 'claude-opus-5-6' }
      expect(
        stepTelemetryReport(db, { workflow_id: a.id, from: '2026-12-20', to: '2026-12-21' })
      ).toEqual({
        workflows: [{ workflow_id: a.id, runs: 1, steps: 3, cost_usd: 2.5, ...thrice }],
        steps: [
          { workflow_id: a.id, node_id: 'dev', ...node, runs: 1, steps: 2, cost_usd: 2, ...twice },
          { workflow_id: a.id, node_id: 'rev', ...node, runs: 1, steps: 1, cost_usd: 0.5, ...sums }
        ]
      })
      expect(stepTelemetryReport(db, { workflow_id: a.id, to: '2026-12-10' }).workflows).toEqual([
        { workflow_id: a.id, runs: 1, steps: 1, cost_usd: 4, ...sums }
      ])
      expect(
        stepTelemetryReport(db).workflows.map((w) => [w.workflow_id, w.runs, w.cost_usd])
      ).toEqual([
        [a.id, 2, 6.5],
        [b.id, 1, 7]
      ])
    })
  })

  it('gasto da sessão: o maior acumulado gravado, ou o cost_usd dos passos de antes da coluna', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = (session: string): number =>
      createRunStep(db, {
        run_id: run.id,
        node_id: 'n',
        node_type: 'agente',
        claude_session_id: session
      }).id
    const first = step('s1')
    updateRunStep(db, first, { status: 'ok', cost_usd: 5 })
    setStepSessionCost(db, first, 5)
    const second = step('s1')
    updateRunStep(db, second, { status: 'ok', cost_usd: 1 })
    setStepSessionCost(db, second, 6)
    step('s1')
    updateRunStep(db, step('antiga'), { status: 'ok', cost_usd: 2.5 })

    expect(sessionCostUsd(db, 's1')).toBe(6)
    expect(sessionCostUsd(db, 'antiga')).toBe(2.5)
    expect(sessionCostUsd(db, 'nunca')).toBe(0)
  })

  it('encerra de uma vez as runs nos estados pedidos e os passos rodando delas', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const running = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, running.id, { status: 'rodando' })
    const done = createRunStep(db, { run_id: running.id, node_id: 'n1', node_type: 'agente' })
    updateRunStep(db, done.id, { status: 'ok' })
    const live = createRunStep(db, { run_id: running.id, node_id: 'n2', node_type: 'agente' })
    const paused = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, paused.id, { status: 'rodando' })
    updateRun(db, paused.id, { status: 'pausada', pause_reason: 'laço' })
    const queued = createRun(db, { workflow_id: wf.id, origin: 'manual' })

    expect(closeRuns(db, ['rodando', 'pausada'], 'falhou', 'O app fechou.')).toEqual([
      running.id,
      paused.id
    ])
    expect(getRun(db, running.id)).toMatchObject({ status: 'falhou', error: 'O app fechou.' })
    expect(getRun(db, paused.id)).toMatchObject({ status: 'falhou', pause_reason: null })
    expect(getRun(db, queued.id)?.status).toBe('fila')
    expect(getRunStep(db, done.id)?.status).toBe('ok')
    expect(getRunStep(db, live.id)).toMatchObject({ status: 'falhou' })
    expect(getRunStep(db, live.id)?.ended_at).not.toBeNull()
    expect(closeRuns(db, ['rodando'], 'cancelada', null)).toEqual([])
  })

  it('acha a sub-execução encerrada cuja run de topo ainda espera no passo que a rodou', () => {
    ensureFeedSchema(db)
    const wf = createWorkflow(db, { name: 'W' })
    const parent = (): { run: number; step: number } => {
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      updateRun(db, run.id, { status: 'rodando' })
      const step = createRunStep(db, { run_id: run.id, node_id: 'n1', node_type: 'membro' })
      updateRun(db, run.id, { status: 'aguardando' })
      saveEngineState(db, run.id, JSON.stringify({ waiting: { kind: 'passo', step_id: step.id } }))
      return { run: run.id, step: step.id }
    }
    const sub = (step: number, status: 'ok' | 'cancelada' | 'aguardando'): number => {
      const run = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: step })
      updateRun(db, run.id, { status: 'rodando' })
      updateRun(db, run.id, { status })
      return run.id
    }
    const closedByExit = parent()
    const delivered = sub(closedByExit.step, 'cancelada')
    const stillWaiting = parent()
    sub(stillWaiting.step, 'cancelada')
    sub(stillWaiting.step, 'aguardando')
    const asking = parent()
    sub(asking.step, 'ok')
    raw
      .prepare(
        "INSERT INTO feed_items (origin, kind, title, ask_state, step_id) VALUES ('time', 'texto', 'Nome?', 'aguardando', ?)"
      )
      .run(asking.step)
    const running = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    updateRun(db, running.id, { status: 'rodando' })

    expect(undeliveredSubRuns(db)).toEqual([delivered])
  })

  it('tarefas apagadas: cancela as runs ativas delas, nenhuma inicia e o histórico fica', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const other = createWorkflow(db, { name: 'Outro' })
    raw.exec("INSERT INTO tasks (name) VALUES ('pai'), ('sub'), ('fica')")
    const queued = createRun(db, { workflow_id: wf.id, origin: 'time', task_id: 1, team_id: 3 })
    const queuedSub = createRun(db, { workflow_id: other.id, origin: 'manual', task_id: 2 })
    const running = createRun(db, { workflow_id: wf.id, origin: 'manual', task_id: 2 })
    updateRun(db, running.id, { status: 'rodando' })
    const paused = createRun(db, { workflow_id: other.id, origin: 'manual', task_id: 1 })
    updateRun(db, paused.id, { status: 'rodando' })
    updateRun(db, paused.id, { status: 'pausada', pause_reason: 'laço' })
    const old = createRun(db, { workflow_id: wf.id, origin: 'manual', task_id: 1 })
    updateRun(db, old.id, { status: 'falhou' })
    const third = createWorkflow(db, { name: 'Terceiro' })
    const kept = createRun(db, { workflow_id: third.id, origin: 'manual', task_id: 3 })

    expect(activeTaskRuns(db, [1, 2]).map((r) => r.id)).toEqual([
      queued.id,
      queuedSub.id,
      running.id,
      paused.id
    ])
    for (const id of [queued.id, queuedSub.id, running.id, paused.id]) {
      updateRun(db, id, { status: 'cancelada', error: 'apagada' })
    }
    raw.exec('DELETE FROM tasks WHERE id IN (1, 2)')

    expect(getRun(db, queued.id)).toMatchObject({
      status: 'cancelada',
      error: 'apagada',
      task_id: null
    })
    expect(getRun(db, old.id)).toMatchObject({ status: 'falhou', task_id: null })
    const active = listRuns(db, { status: ACTIVE_RUN_STATUSES })
    expect(runsToStart(active)).toEqual([kept.id])
    expect(activeTaskRuns(db, [])).toEqual([])
  })
})

describe('passos', () => {
  it('registra a árvore de delegação e encerra uma vez', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const root = createRunStep(db, {
      run_id: run.id,
      node_id: 'm1',
      node_type: 'membro',
      member_id: 1,
      session_mode: 'nova'
    })
    const child = createRunStep(db, {
      run_id: run.id,
      node_type: 'delegacao',
      member_id: 2,
      parent_step_id: root.id,
      delegated_by_member_id: 1,
      depth: 1,
      instruction: 'faça X'
    })
    expect(child).toMatchObject({ status: 'rodando', node_id: null, depth: 1, iteration: 0 })

    updateRunStep(db, child.id, { claude_session_id: 'abc' })
    updateRunStep(db, child.id, { status: 'ok', output: 'feito', cost_usd: 0.2 })
    expect(getRunStep(db, child.id)).toMatchObject({
      status: 'ok',
      claude_session_id: 'abc',
      output: 'feito',
      cost_usd: 0.2
    })
    expect(getRunStep(db, child.id)?.ended_at).not.toBeNull()
    expect(() => updateRunStep(db, child.id, { status: 'falhou' })).toThrow(/ok para falhou/)
    expect(listRunSteps(db, run.id).map((s) => s.id)).toEqual([root.id, child.id])
  })

  it('monta a árvore com os filhos sob o pai', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const a = createRunStep(db, { run_id: run.id, node_id: 'a', node_type: 'membro' })
    const b = createRunStep(db, { run_id: run.id, node_id: 'b', node_type: 'agente' })
    const a1 = createRunStep(db, { run_id: run.id, node_type: 'delegacao', parent_step_id: a.id })
    const a1x = createRunStep(db, { run_id: run.id, node_type: 'delegacao', parent_step_id: a1.id })
    const tree = runStepTree(listRunSteps(db, run.id))
    expect(tree.map((n) => n.id)).toEqual([a.id, b.id])
    expect(tree[0].children.map((n) => n.id)).toEqual([a1.id])
    expect(tree[0].children[0].children.map((n) => n.id)).toEqual([a1x.id])
    expect(tree[1].children).toEqual([])
  })

  it('guarda a delegação recusada como passo encerrado, fora da contagem', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const root = createRunStep(db, { run_id: run.id, node_id: 'a', node_type: 'membro' })
    const refused = recordRefusedDelegation(
      db,
      { run_id: run.id, node_id: 'a', parent_step_id: root.id, depth: 1, instruction: 'faça X' },
      'Limite de delegações.'
    )
    expect(refused).toMatchObject({
      node_type: 'delegacao',
      status: 'recusada',
      error: 'Limite de delegações.',
      instruction: 'faça X'
    })
    expect(refused.ended_at).not.toBeNull()
    expect(countDelegations(db, run.id)).toBe(0)
  })

  it('filtra as sub-execuções pelos passos da execução pai', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const other = createRun(db, { workflow_id: wf.id, origin: 'manual' })
    const step = createRunStep(db, { run_id: run.id, node_id: 'a', node_type: 'membro' })
    const sub = createRun(db, { workflow_id: wf.id, origin: 'membro', parent_step_id: step.id })
    expect(listRuns(db, { parent_run_id: run.id }).map((r) => r.id)).toEqual([sub.id])
    expect(listRuns(db, { parent_run_id: other.id })).toEqual([])
  })
})

describe('listClaudeProjectDirs', () => {
  it('traz as pastas dos projetos ativos e em algum dia, por nome', () => {
    raw.exec(`
      INSERT INTO projects (name, status, working_dir) VALUES
        ('zeta', 'active', ' /z '),
        ('Alfa', 'someday', '/a'),
        ('sem pasta', 'active', '  '),
        ('nula', 'active', NULL),
        ('feito', 'done', '/f'),
        ('arquivado', 'archived', '/x')
    `)
    expect(listClaudeProjectDirs(db)).toEqual([
      { name: 'Alfa', dir: '/a' },
      { name: 'zeta', dir: '/z' }
    ])
  })
})
