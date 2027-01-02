import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TeamOrgMemberInput, WorkflowGraph } from '@shared/types'
import {
  TEAM_DEFAULT_LIMITS,
  createMember,
  createTeam,
  deleteMember,
  deleteTeam,
  ensureTeamSchema,
  getMember,
  getTeam,
  listTeamSummaries,
  listEntryWorkflows,
  listMembers,
  listTeams,
  memberUsage,
  saveOrg,
  setEntryWorkflows,
  setTeamLeader,
  updateMember,
  updateTeam
} from './teamQueries'
import {
  agentMembers,
  createAgent,
  createRun,
  createRunStep,
  createSkill,
  createWorkflow,
  deleteAgent,
  deleteWorkflow,
  ensureWorkflowSchema,
  getAgent,
  getRun,
  getRunStep,
  getSkill,
  writeTeamLink,
  updateRun
} from './workflowQueries'
import type { SqliteLike } from './tagQueries'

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
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
  `)
  db = adapt(raw)
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
})

function memberGraph(memberId: number): WorkflowGraph {
  return {
    nodes: [
      { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } },
      { id: 'm1', type: 'membro', position: { x: 1, y: 0 }, member_id: memberId }
    ],
    edges: [{ id: 'e1', source: 'inicio', target: 'm1' }]
  }
}

function orgOfTeam(teamId: number): Record<string, number | null> {
  return Object.fromEntries(listMembers(db, teamId).map((m) => [m.role, m.reports_to_member_id]))
}

describe('ensureTeamSchema', () => {
  it('roda duas vezes sem erro e adiciona tasks.team_id uma vez', () => {
    ensureTeamSchema(db)
    const columns = raw.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
    expect(columns.filter((c) => c.name === 'team_id')).toHaveLength(1)
  })

  it('tira a coluna allowed_tools de banco antigo', () => {
    raw.exec(`ALTER TABLE agent_teams ADD COLUMN allowed_tools TEXT NOT NULL DEFAULT '[]'`)
    createTeam(db, { name: 'Antigo' })
    ensureTeamSchema(db)
    const columns = raw.prepare("PRAGMA table_info('agent_teams')").all() as { name: string }[]
    expect(columns.map((c) => c.name)).not.toContain('allowed_tools')
    expect(listTeams(db)[0]).not.toHaveProperty('allowed_tools')
  })
})

describe('times', () => {
  it('nasce com os limites de fábrica e aceita editar', () => {
    const team = createTeam(db, { name: ' Produto ' })
    expect(team).toMatchObject({ name: 'Produto', ...TEAM_DEFAULT_LIMITS })
    expect(TEAM_DEFAULT_LIMITS).toEqual({
      max_delegation_depth: 3,
      max_delegations_per_run: 10,
      run_budget_usd: 5,
      max_step_turns: null
    })
    updateTeam(db, team.id, { run_budget_usd: 2.5 })
    expect(getTeam(db, team.id)).toMatchObject({ run_budget_usd: 2.5 })
    updateTeam(db, team.id, { max_step_turns: 60 })
    updateTeam(db, team.id, { color: '#ff0000' })
    expect(getTeam(db, team.id)).toMatchObject({ max_step_turns: 60 })
    updateTeam(db, team.id, { max_step_turns: null })
    expect(getTeam(db, team.id)).toMatchObject({ max_step_turns: null })
  })

  it('recusa nome vazio e limites inválidos', () => {
    expect(() => createTeam(db, { name: ' ' })).toThrow(/vazio/)
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    expect(() => updateTeam(db, team.id, { max_delegation_depth: 0 })).toThrow(/profundidade/)
    expect(() => updateTeam(db, team.id, { max_delegations_per_run: 1.5 })).toThrow(/delegações/)
    expect(() => updateTeam(db, team.id, { run_budget_usd: -1 })).toThrow(/teto/)
    expect(() => updateTeam(db, team.id, { max_step_turns: 0 })).toThrow(/turnos/)
    updateTeam(db, team.id, { run_budget_usd: 0 })
    expect(getTeam(db, team.id)).toMatchObject({ run_budget_usd: 0 })
  })

  it('recusa apagar time com tarefa atrelada', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    raw.prepare("INSERT INTO tasks (name, team_id) VALUES ('t', ?)").run(team.id)
    expect(() => deleteTeam(db, team.id)).toThrow(/1 tarefa/)
  })

  it('recusa apagar time com workflow do time ou com nó de membro dele', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const wf = createWorkflow(db, { name: 'Do time', team_id: team.id })
    expect(() => deleteTeam(db, team.id)).toThrow(/Do time/)
    deleteWorkflow(db, wf.id)

    const member = createMember(db, { team_id: team.id, role: 'CEO' })
    createWorkflow(db, { name: 'Global', graph: memberGraph(member.id) })
    expect(() => deleteTeam(db, team.id)).toThrow(/Global/)
  })

  it('recusa apagar time com execução ativa', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const wf = createWorkflow(db, { name: 'Global' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'time', team_id: team.id })
    updateRun(db, run.id, { status: 'rodando' })
    expect(() => deleteTeam(db, team.id)).toThrow(/execução/)
    updateRun(db, run.id, { status: 'ok' })
    deleteTeam(db, team.id)
    expect(getTeam(db, team.id)).toBeUndefined()
  })

  it('apagar o time apaga membros e solta agentes, skills e runs; a run guarda o organograma', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const agent = createAgent(db, { name: 'Dev', team_id: team.id })
    const skill = createSkill(db, { name: 'Revisar', team_id: team.id })
    const member = createMember(db, { team_id: team.id, role: 'CEO', agent_id: agent.id })
    const wf = createWorkflow(db, { name: 'Global' })
    const run = createRun(db, { workflow_id: wf.id, origin: 'time', team_id: team.id })
    const step = createRunStep(db, { run_id: run.id, node_type: 'delegacao', member_id: member.id })
    updateRun(db, run.id, { status: 'cancelada' })

    deleteTeam(db, team.id)
    expect(listMembers(db, team.id)).toEqual([])
    expect(getAgent(db, agent.id)?.team_id).toBeNull()
    expect(getSkill(db, skill.id)?.team_id).toBeNull()
    expect(raw.prepare('SELECT team_id FROM workflow_runs').get()).toEqual({ team_id: null })
    expect(getRunStep(db, step.id)?.member_id).toBe(member.id)
    expect(getRun(db, run.id)?.team_snapshot?.members).toMatchObject([
      { id: member.id, role: 'CEO', agent_name: 'Dev' }
    ])
  })
})

describe('membros', () => {
  it('o primeiro vira líder e os próximos respondem a ele', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO', workflow_ids: [] })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    expect(ceo.reports_to_member_id).toBeNull()
    expect(dev).toMatchObject({ reports_to_member_id: ceo.id, can_delegate: true })
  })

  it('o modo iterativo nasce desligado e é gravado por create, update e saveOrg', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    expect(ceo.iterative).toBe(false)
    expect(createMember(db, { team_id: team.id, role: 'Dev', iterative: true }).iterative).toBe(
      true
    )
    updateMember(db, ceo.id, { iterative: true })
    expect(getMember(db, ceo.id)?.iterative).toBe(true)
    saveOrg(
      db,
      team.id,
      listMembers(db, team.id).map((m) => ({ ...m, iterative: false }))
    )
    expect(listMembers(db, team.id).map((m) => m.iterative)).toEqual([false, false])
  })

  it('desligar do chefe deixa o membro líder do próprio ramo, com os subordinados', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const arq = createMember(db, { team_id: team.id, role: 'Arquiteto' })
    createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: arq.id })
    updateMember(db, arq.id, { reports_to_member_id: null })
    createMember(db, { team_id: team.id, role: 'QA', reports_to_member_id: null })
    expect(orgOfTeam(team.id)).toEqual({ CEO: null, Arquiteto: null, Dev: arq.id, QA: null })
    expect(createMember(db, { team_id: team.id, role: 'Novo' }).reports_to_member_id).toBe(ceo.id)
  })

  it('recusa ciclo e chefe de outro time', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const other = createTeam(db, { name: 'Outro' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    const boss = createMember(db, { team_id: other.id, role: 'Chefe' })
    expect(() => updateMember(db, ceo.id, { reports_to_member_id: dev.id })).toThrow(/ciclo/)
    expect(() =>
      createMember(db, { team_id: team.id, role: 'X', reports_to_member_id: boss.id })
    ).toThrow(/mesmo time/)
    expect(() => createMember(db, { team_id: team.id, role: ' ' })).toThrow(/cargo/)
  })

  it('guarda os workflows que o membro pode disparar', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const w1 = createWorkflow(db, { name: 'A' })
    const w2 = createWorkflow(db, { name: 'B' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO', workflow_ids: [w2.id, w1.id] })
    expect(ceo.workflow_ids).toEqual([w1.id, w2.id])
    updateMember(db, ceo.id, { workflow_ids: [w2.id], can_delegate: false })
    expect(getMember(db, ceo.id)).toMatchObject({ workflow_ids: [w2.id], can_delegate: false })
    deleteWorkflow(db, w2.id)
    expect(getMember(db, ceo.id)?.workflow_ids).toEqual([])
  })

  it('guarda os agentes de apoio na ordem e só troca a lista quando ela vem', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const [dev, rev, qa] = ['Dev', 'Revisor', 'QA'].map((name) => createAgent(db, { name }))
    const member = createMember(db, {
      team_id: team.id,
      role: 'Dev',
      agent_id: dev.id,
      support_agents: [
        { agent_id: qa.id, when_to_use: '  testes  ' },
        { agent_id: rev.id, when_to_use: 'revisar' }
      ]
    })
    expect(member.support_agents).toEqual([
      { agent_id: qa.id, when_to_use: 'testes' },
      { agent_id: rev.id, when_to_use: 'revisar' }
    ])
    updateMember(db, member.id, { role: 'Dev sênior' })
    expect(getMember(db, member.id)?.support_agents).toHaveLength(2)
    updateMember(db, member.id, { support_agents: [] })
    expect(getMember(db, member.id)?.support_agents).toEqual([])
  })

  it('recusa apoio repetido, o principal como apoio e trocar o principal por um apoio', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const [dev, rev] = ['Dev', 'Revisor'].map((name) => createAgent(db, { name }))
    const support = (id: number): { agent_id: number; when_to_use: string } => ({
      agent_id: id,
      when_to_use: ''
    })
    expect(() =>
      createMember(db, {
        team_id: team.id,
        role: 'Dev',
        support_agents: [support(rev.id), support(rev.id)]
      })
    ).toThrow('O agente já está na lista de apoio.')
    expect(() =>
      createMember(db, {
        team_id: team.id,
        role: 'Dev',
        agent_id: dev.id,
        support_agents: [support(dev.id)]
      })
    ).toThrow('O agente principal não entra como apoio.')
    const member = createMember(db, {
      team_id: team.id,
      role: 'Dev',
      agent_id: dev.id,
      support_agents: [support(rev.id)]
    })
    expect(() => updateMember(db, member.id, { agent_id: rev.id })).toThrow(
      'O agente principal não entra como apoio.'
    )
    expect(listMembers(db, team.id)).toHaveLength(1)
  })

  it('recusa apoio de agente de outro time', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const other = createTeam(db, { name: 'Outro' })
    const alheio = createAgent(db, { name: 'Alheio', team_id: other.id })
    expect(() =>
      createMember(db, {
        team_id: team.id,
        role: 'Dev',
        support_agents: [{ agent_id: alheio.id, when_to_use: '' }]
      })
    ).toThrow('Agente de outro time não pode ser apoio.')
  })

  it('apagar o membro apaga os agentes de apoio dele', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const rev = createAgent(db, { name: 'Revisor' })
    createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, {
      team_id: team.id,
      role: 'Dev',
      support_agents: [{ agent_id: rev.id, when_to_use: '' }]
    })
    deleteMember(db, dev.id)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM team_member_agents').get()).toEqual({ n: 0 })
    deleteAgent(db, rev.id)
  })

  it('promove outro membro a líder', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    setTeamLeader(db, dev.id)
    expect(orgOfTeam(team.id)).toEqual({ CEO: dev.id, Dev: null })
  })

  it('com dois líderes, Tornar líder junta os dois ramos sob o escolhido', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    createMember(db, { team_id: team.id, role: 'CEO' })
    const arq = createMember(db, {
      team_id: team.id,
      role: 'Arquiteto',
      reports_to_member_id: null
    })
    const dev = createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: arq.id })
    setTeamLeader(db, dev.id)
    expect(orgOfTeam(team.id)).toEqual({ CEO: dev.id, Arquiteto: dev.id, Dev: null })
  })

  it('apagar membro passa os subordinados ao chefe dele', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const arq = createMember(db, { team_id: team.id, role: 'Arquiteto' })
    createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: arq.id })
    deleteMember(db, arq.id)
    expect(orgOfTeam(team.id)).toEqual({ CEO: null, Dev: ceo.id })
  })

  it('recusa apagar líder com subordinados e membro usado em nó', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    expect(() => deleteMember(db, ceo.id)).toThrow(/líder/)

    createWorkflow(db, { name: 'Entrega', team_id: team.id, graph: memberGraph(dev.id) })
    expect(memberUsage(db, dev.id)).toEqual([
      expect.objectContaining({ workflow_name: 'Entrega', node_id: 'm1' })
    ])
    expect(() => deleteMember(db, dev.id)).toThrow(/Entrega/)
  })

  it('membro e time no vínculo de um workflow não podem ser apagados', () => {
    const [a, b] = ['A', 'B'].map((name) => createTeam(db, { name }).id)
    const owner = createMember(db, { team_id: a, role: 'Dev' }).id
    const other = createMember(db, { team_id: b, role: 'Engenheiro' }).id
    const free = createMember(db, { team_id: b, role: 'Livre' }).id
    const wf = createWorkflow(db, { name: 'Demanda', team_id: a, graph: memberGraph(owner) })
    writeTeamLink(db, wf.id, b, { [owner]: other, 999: free })

    expect(memberUsage(db, other)).toEqual([
      { workflow_id: wf.id, workflow_name: 'Demanda', node_id: 'm1' }
    ])
    setTeamLeader(db, free)
    expect(() => deleteMember(db, other)).toThrow('O membro está em uso nos workflows: Demanda.')
    const keep = listMembers(db, b).filter((m) => m.id !== other)
    expect(() => saveOrg(db, b, keep)).toThrow('Engenheiro está em uso nos workflows: Demanda.')
    expect(() => deleteTeam(db, b)).toThrow('O time é usado pelos workflows: Demanda.')
    expect(listMembers(db, b)).toHaveLength(2)
  })

  it('recusa tirar membro do time com execução ativa, sozinho ou pelo organograma', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: ceo.id })
    const run = createRun(db, {
      workflow_id: createWorkflow(db, { name: 'W' }).id,
      origin: 'time',
      team_id: team.id
    })
    updateRun(db, run.id, { status: 'rodando' })
    updateRun(db, run.id, { status: 'aguardando' })

    expect(() => deleteMember(db, dev.id)).toThrow(/Dev não sai do time .* execução/)
    const onlyCeo: TeamOrgMemberInput = {
      id: ceo.id,
      role: 'CEO',
      responsibility: '',
      agent_id: null,
      reports_to_member_id: null,
      can_delegate: false,
      iterative: false,
      pos_x: 0,
      pos_y: 0,
      workflow_ids: [],
      support_agents: []
    }
    expect(() => saveOrg(db, team.id, [onlyCeo])).toThrow(/Dev não sai/)

    updateRun(db, run.id, { status: 'cancelada' })
    deleteMember(db, dev.id)
    expect(listMembers(db, team.id).map((m) => m.role)).toEqual(['CEO'])
  })

  it('o agente usado por membro não pode ser apagado', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Produto' })
    const agent = createAgent(db, { name: 'Dev' })
    const member = createMember(db, { team_id: team.id, role: 'CEO', agent_id: agent.id })
    expect(agentMembers(db, agent.id)).toEqual([
      {
        member_id: member.id,
        role: 'CEO',
        team_id: team.id,
        team_name: 'Produto',
        support: false,
        when_to_use: ''
      }
    ])
    expect(() => deleteAgent(db, agent.id)).toThrow(/CEO \(Produto\)/)
    deleteMember(db, member.id)
    deleteAgent(db, agent.id)
    expect(getAgent(db, agent.id)).toBeUndefined()
  })
})

describe('organograma inteiro', () => {
  const draft = (
    id: number,
    role: string,
    boss: number | null,
    extra: Partial<TeamOrgMemberInput> = {}
  ): TeamOrgMemberInput => ({
    id,
    role,
    responsibility: '',
    agent_id: null,
    reports_to_member_id: boss,
    can_delegate: false,
    iterative: false,
    pos_x: 0,
    pos_y: 0,
    workflow_ids: [],
    support_agents: [],
    ...extra
  })

  it('cria, troca o líder, apaga e devolve os ids novos', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    const wf = createWorkflow(db, { name: 'A' })

    const saved = saveOrg(db, team.id, [
      draft(dev.id, 'Dev', null, { pos_x: 32 }),
      draft(ceo.id, 'CEO', dev.id),
      draft(-1, ' QA ', -2, { workflow_ids: [wf.id] }),
      draft(-2, 'Arquiteto', dev.id, { can_delegate: true })
    ])
    const ids = new Map(saved)
    expect(orgOfTeam(team.id)).toEqual({
      CEO: dev.id,
      Dev: null,
      QA: ids.get(-2),
      Arquiteto: dev.id
    })
    expect(getMember(db, ids.get(-1) as number)).toMatchObject({ workflow_ids: [wf.id] })
    expect(getMember(db, dev.id)).toMatchObject({ pos_x: 32 })

    saveOrg(db, team.id, [draft(dev.id, 'Dev', null)])
    expect(orgOfTeam(team.id)).toEqual({ Dev: null })
  })

  it('devolve com o mesmo id o membro apagado que voltou', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    saveOrg(db, team.id, [draft(ceo.id, 'CEO', null)])
    expect(
      saveOrg(db, team.id, [draft(ceo.id, 'CEO', null), draft(dev.id, 'Dev', ceo.id)])
    ).toEqual([])
    expect(getMember(db, dev.id)?.role).toBe('Dev')
  })

  it('grava membro desligado: dois sem chefe, cada um líder do seu ramo', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const arq = createMember(db, { team_id: team.id, role: 'Arquiteto' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: arq.id })
    saveOrg(db, team.id, [
      draft(ceo.id, 'CEO', null),
      draft(arq.id, 'Arquiteto', null),
      draft(dev.id, 'Dev', arq.id)
    ])
    expect(orgOfTeam(team.id)).toEqual({ CEO: null, Arquiteto: null, Dev: arq.id })
  })

  it('grava e mantém os agentes de apoio de cada membro', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const [dev, rev] = ['Dev', 'Revisor'].map((name) => createAgent(db, { name }))
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const support = [{ agent_id: rev.id, when_to_use: 'revisar' }]
    const saved = new Map(
      saveOrg(db, team.id, [
        draft(ceo.id, 'CEO', null, { support_agents: support }),
        draft(-1, 'Dev', ceo.id, { agent_id: dev.id, support_agents: support })
      ])
    )
    expect(getMember(db, ceo.id)?.support_agents).toEqual(support)
    const member = getMember(db, saved.get(-1) as number) as TeamOrgMemberInput
    expect(member.support_agents).toEqual(support)
    saveOrg(db, team.id, [draft(ceo.id, 'CEO', null, { support_agents: support }), member])
    expect(getMember(db, member.id)?.support_agents).toEqual(support)
    expect(() =>
      saveOrg(db, team.id, [
        draft(ceo.id, 'CEO', null),
        { ...member, support_agents: [{ agent_id: dev.id, when_to_use: '' }] }
      ])
    ).toThrow('Dev: O agente principal não entra como apoio.')
    expect(getMember(db, ceo.id)?.support_agents).toEqual(support)
  })

  it('recusa organograma inválido, cargo vazio e membro usado em nó sem gravar nada', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const ceo = createMember(db, { team_id: team.id, role: 'CEO' })
    const dev = createMember(db, { team_id: team.id, role: 'Dev' })
    expect(() =>
      saveOrg(db, team.id, [draft(ceo.id, 'CEO', dev.id), draft(dev.id, 'Dev', ceo.id)])
    ).toThrow(/líder/)
    expect(() =>
      saveOrg(db, team.id, [draft(ceo.id, 'CEO', null), draft(dev.id, ' ', ceo.id)])
    ).toThrow(/cargo/)
    createWorkflow(db, { name: 'Entrega', graph: memberGraph(dev.id) })
    expect(() => saveOrg(db, team.id, [draft(ceo.id, 'CEO', null)])).toThrow(/Entrega/)
    expect(orgOfTeam(team.id)).toEqual({ CEO: null, Dev: ceo.id })
  })
})

describe('workflows de entrada', () => {
  it('troca a lista mantendo a ordem e recusa workflow repetido', () => {
    const team = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'T' })
    const w1 = createWorkflow(db, { name: 'Triagem' })
    const w2 = createWorkflow(db, { name: 'Revisão' })
    setEntryWorkflows(db, team.id, [
      { workflow_id: w2.id, mode: 'isolado' },
      { workflow_id: w1.id, enabled: false }
    ])
    expect(listEntryWorkflows(db, team.id)).toMatchObject([
      { workflow_name: 'Revisão', position: 0, mode: 'isolado', enabled: true },
      { workflow_name: 'Triagem', position: 1, mode: 'cadeia', enabled: false }
    ])
    expect(() =>
      setEntryWorkflows(db, team.id, [{ workflow_id: w1.id }, { workflow_id: w1.id }])
    ).toThrow(/uma vez/)
    expect(listEntryWorkflows(db, team.id)).toHaveLength(2)
  })
})

describe('resumo dos times', () => {
  it('conta membros, tarefas, execuções e custo de 7 dias só das execuções de topo', () => {
    const team = createTeam(db, {
      default_model: 'claude-haiku-5-5',
      name: 'Produto',
      color: '#2A62D6'
    })
    const agent = createAgent(db, { name: 'Arquiteto' })
    const lead = createMember(db, { team_id: team.id, role: 'Tech Lead', agent_id: agent.id })
    createMember(db, { team_id: team.id, role: 'Dev', reports_to_member_id: lead.id })
    raw
      .prepare('INSERT INTO team_members (team_id, role) VALUES (?, ?), (?, ?)')
      .run(team.id, 'QA', team.id, 'Ops')
    raw.prepare("INSERT INTO tasks (name, team_id) VALUES ('t', ?)").run(team.id)
    const wf = createWorkflow(db, { name: 'Implementar' })
    setEntryWorkflows(db, team.id, [{ workflow_id: wf.id, mode: 'isolado' }])
    const run = createRun(db, { workflow_id: wf.id, origin: 'time', team_id: team.id, task_id: 1 })
    updateRun(db, run.id, { status: 'rodando', cost_usd: 1.5 })
    const paused = createRun(db, { workflow_id: wf.id, origin: 'time', team_id: team.id })
    updateRun(db, paused.id, { status: 'rodando' })
    updateRun(db, paused.id, { status: 'pausada', cost_usd: 0.5 })
    const old = createRun(db, { workflow_id: wf.id, origin: 'time', team_id: team.id })
    updateRun(db, old.id, { status: 'rodando' })
    updateRun(db, old.id, { status: 'ok', cost_usd: 9 })
    raw
      .prepare("UPDATE workflow_runs SET created_at = datetime('now', '-8 days') WHERE id = ?")
      .run(old.id)
    createTeam(db, { name: 'Vazio' })

    const [produto, vazio] = listTeamSummaries(db)
    expect(produto).toMatchObject({
      name: 'Produto',
      member_count: 4,
      leader_role: 'Tech Lead',
      leader_agent: 'Arquiteto',
      other_leaders: ['QA', 'Ops'],
      task_count: 1,
      running_runs: 1,
      paused_runs: 1,
      running_task_id: 1,
      cost_7d: 2,
      entry: [{ workflow_id: wf.id, workflow_name: 'Implementar', mode: 'isolado', enabled: true }]
    })
    expect(vazio).toMatchObject({
      member_count: 0,
      leader_role: null,
      other_leaders: [],
      task_count: 0,
      running_runs: 0,
      running_task_id: null,
      cost_7d: 0,
      entry: []
    })
  })
})
