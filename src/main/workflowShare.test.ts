import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Workflow, WorkflowGraph } from '@shared/types'
import { ensureFeedSchema } from './feedQueries'
import { ensureProjectDeliverySchema } from './projectDeliveryEngine'
import type { SqliteLike } from './tagQueries'
import {
  createMember,
  createTeam,
  ensureTeamSchema,
  listEntryWorkflows,
  listMembers,
  setEntryWorkflows,
  updateMember,
  updateTeam
} from './teamQueries'
import {
  createAgent,
  createRun,
  createSkill,
  createWorkflow,
  deleteWorkflow,
  ensureWorkflowSchema,
  getRun,
  getWorkflow,
  linkedTeam,
  updateRun,
  updateWorkflow
} from './workflowQueries'
import {
  assertTeamWorkflows,
  linkWorkflowTeam,
  mergeWorkflowInto,
  planShare,
  previewMerge,
  teamWorkflowProblems,
  unlinkWorkflowTeam
} from './workflowShare'

const HOME = '/home/eu'
const position = { x: 0, y: 0 }

/** Transação aninhada vira savepoint, como no better-sqlite3. */
function adapt(raw: DatabaseSync): SqliteLike {
  let depth = 0
  return {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      const point = `p${depth++}`
      raw.exec(`SAVEPOINT ${point}`)
      try {
        fn()
        raw.exec(`RELEASE ${point}`)
      } catch (error) {
        raw.exec(`ROLLBACK TO ${point}; RELEASE ${point}`)
        throw error
      } finally {
        depth--
      }
    }
  }
}

let raw: DatabaseSync
let db: SqliteLike
let a: number
let b: number
let dev: number
let qa: number
let engineer: number
let tester: number
let workflow: Workflow

const team = (name: string, extra = {}): number =>
  createTeam(db, { name, default_model: 'claude-haiku-5-5', ...extra }).id
const member = (team_id: number, role: string, agent_id?: number): number =>
  createMember(db, { team_id, role, agent_id }).id
const graphOf = (...members: number[]): WorkflowGraph => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position },
    ...members.map((member_id, i) => ({
      id: `m${i}`,
      type: 'membro' as const,
      position,
      member_id,
      prompt: 'Faça'
    }))
  ],
  edges: members.map((_, i) => ({
    id: `e${i}`,
    source: i === 0 ? 'inicio' : `m${i - 1}`,
    target: `m${i}`
  }))
})
const rows = (sql: string): unknown[] => raw.prepare(sql).all()
const link = (id = workflow.id, map = { [dev]: engineer, [qa]: tester }, ok = false): void =>
  linkWorkflowTeam(db, HOME, id, b, map, ok)
const run = (workflow_id: number, team_id?: number): number =>
  createRun(db, { workflow_id, team_id, origin: 'mcp' }).id

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      status TEXT DEFAULT 'active', working_dir TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, working_dir TEXT,
      project_id INTEGER);
  `)
  db = adapt(raw)
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  ensureProjectDeliverySchema(db)
  ensureFeedSchema(db)
  a = team('Connect')
  b = team('Mobile')
  dev = member(a, 'Dev')
  qa = member(a, 'QA')
  engineer = member(b, 'Engenheiro')
  tester = member(b, 'Testador')
  workflow = createWorkflow(db, { name: 'Demanda', team_id: a, graph: graphOf(dev, qa) })
})

describe('createRun com o time de outro', () => {
  it('grava o grafo com os membros do time ligado e não muda o do workflow', () => {
    link()
    const shared = getRun(db, run(workflow.id, b))!
    expect(shared.team_id).toBe(b)
    expect(shared.graph_snapshot).toEqual(graphOf(engineer, tester))
    expect(shared.team_snapshot!.members.map((m) => m.role)).toEqual(['Engenheiro', 'Testador'])
    expect(getWorkflow(db, workflow.id)!.graph).toEqual(graphOf(dev, qa))

    const own = getRun(db, run(workflow.id))!
    expect([own.team_id, own.graph_snapshot]).toEqual([a, graphOf(dev, qa)])
  })

  it('sem vínculo recusa com o nome do time e do workflow, e não cria a execução', () => {
    expect(() => run(workflow.id, b)).toThrow(
      'O time Mobile não roda o workflow "Demanda": o time não está ligado a ele.'
    )
    expect(rows('SELECT * FROM workflow_runs')).toEqual([])
  })

  it('membro novo no grafo deixa o vínculo incompleto e o time parado até completar', () => {
    link()
    const lead = member(a, 'Líder')
    updateWorkflow(db, workflow.id, { graph: graphOf(dev, qa, lead) })
    expect(getWorkflow(db, workflow.id)!.shared_with[0].problem).toBe('falta ligar «Líder»')
    expect(() => run(workflow.id, b)).toThrow('falta ligar «Líder»')
    expect(getRun(db, run(workflow.id))!.team_id).toBe(a)
    link(workflow.id, { [dev]: engineer, [qa]: tester, [lead]: engineer })
    expect(getRun(db, run(workflow.id, b))!.graph_snapshot).toEqual(
      graphOf(engineer, tester, engineer)
    )
  })

  it('workflow sem nó Membro roda com qualquer time, sem vínculo', () => {
    const free = createWorkflow(db, { name: 'Livre', team_id: a })
    expect(getRun(db, run(free.id, b))!.team_id).toBe(b)
  })

  it('o disparo do membro usa o próprio time só quando ele está ligado', () => {
    expect(linkedTeam(db, workflow.id, b)).toBeNull()
    link()
    expect(linkedTeam(db, workflow.id, b)).toBe(b)
    expect(linkedTeam(db, workflow.id, null)).toBeNull()
  })
})

describe('vínculo', () => {
  it('recusa mapa incompleto, membro de outro time, o próprio dono e agente só do dono', () => {
    expect(() => link(workflow.id, { [dev]: engineer } as never)).toThrow('falta ligar «QA»')
    expect(() => link(workflow.id, { [dev]: engineer, [qa]: dev })).toThrow(
      '«QA» está ligado a quem não é membro do time'
    )
    expect(() => linkWorkflowTeam(db, HOME, workflow.id, a, {})).toThrow('já é o dono')
    const own = createAgent(db, { name: 'Só do Connect', team_id: a })
    const graph = graphOf(dev, qa)
    graph.nodes.push({ id: 'ag', type: 'agente', position, agent_id: own.id, prompt: 'x' })
    updateWorkflow(db, workflow.id, { graph })
    expect(() => link()).toThrow('o time não enxerga «Só do Connect»')
    expect(rows('SELECT * FROM workflow_team_links')).toEqual([])
  })

  it('some com o workflow e quando o time ligado vira o dono', () => {
    link()
    updateWorkflow(db, workflow.id, { team_id: b })
    expect(getWorkflow(db, workflow.id)!.shared_with).toEqual([])
    updateWorkflow(db, workflow.id, { team_id: a })
    link()
    deleteWorkflow(db, workflow.id)
    expect(rows('SELECT * FROM workflow_team_links')).toEqual([])
  })

  it('some quando o workflow passa a Global', () => {
    link()
    updateWorkflow(db, workflow.id, { team_id: null })
    expect(rows('SELECT * FROM workflow_team_links')).toEqual([])
  })

  it('pasta e skill do dono viram aviso, sem impedir', () => {
    const skill = createSkill(db, { name: 'da-casa', team_id: a })
    const graph = graphOf(dev, qa)
    graph.nodes[1].skill_ids = [skill.id]
    updateWorkflow(db, workflow.id, { graph, working_dir: '/connect' })
    link()
    const [share] = getWorkflow(db, workflow.id)!.shared_with
    expect(share.problem).toBeNull()
    expect(share.notice).toContain('/connect')
    expect(share.notice).toContain('«da-casa»')
  })

  it('acesso total do workflow num time restrito só com confirmação', () => {
    updateWorkflow(db, workflow.id, { permission_mode: 'total' })
    expect(() => link()).toThrow('permissão total para o time Mobile, que é restrito')
    expect(getWorkflow(db, workflow.id)!.shared_with).toEqual([])
    link(undefined, undefined, true)
    expect(getWorkflow(db, workflow.id)!.shared_with).toHaveLength(1)
  })

  it('time com acesso total na pasta do workflow também pede confirmação; na própria, não', () => {
    updateTeam(db, b, { permission_mode: 'total', working_dir: '/mobile' })
    expect(planShare(db, HOME, workflow, b).risks).toEqual([])
    const fixed = { ...workflow, working_dir: '/connect' }
    expect(planShare(db, HOME, fixed, b).risks).toEqual([
      'permissão total do time Mobile na pasta /connect'
    ])
  })

  it('sem mapa, sugere pelo agente e diz quem ficou sem par', () => {
    const agent = createAgent(db, { name: 'Geral' }).id
    updateMember(db, dev, { agent_id: agent })
    updateMember(db, engineer, { agent_id: agent })
    expect(planShare(db, HOME, workflow, b)).toMatchObject({
      member_map: { [dev]: engineer },
      problem: 'falta ligar «QA»'
    })
  })

  it('não desfaz com execução do time, nem enquanto membro ou entrada usa', () => {
    link()
    const active = run(workflow.id, b)
    const undo = (): void => unlinkWorkflowTeam(db, workflow.id, b)
    expect(undo).toThrow('tem execução deste workflow')
    updateRun(db, active, { status: 'cancelada' })
    updateMember(db, engineer, { workflow_ids: [workflow.id] })
    expect(undo).toThrow('usa este workflow nos membros: Engenheiro')
    updateMember(db, engineer, { workflow_ids: [] })
    setEntryWorkflows(db, b, [{ workflow_id: workflow.id }])
    expect(undo).toThrow('usa este workflow na entrada')
    setEntryWorkflows(db, b, [])
    undo()
    expect(getWorkflow(db, workflow.id)!.shared_with).toEqual([])
  })

  it('membro e entrada só recebem workflow que o time roda; o já gravado fica e vira problema', () => {
    const use = (stored: number[] = []): void => assertTeamWorkflows(db, b, [workflow.id], stored)
    expect(() => use()).toThrow(
      'O time Mobile não pode usar o workflow "Demanda": o time não está ligado a ele.'
    )
    expect(() => use([workflow.id])).not.toThrow()
    updateMember(db, engineer, { workflow_ids: [workflow.id] })
    expect(teamWorkflowProblems(db, b)).toEqual([
      {
        workflow_id: workflow.id,
        workflow_name: 'Demanda',
        problem: 'o time não está ligado a ele'
      }
    ])
    link()
    expect(() => use()).not.toThrow()
    expect(teamWorkflowProblems(db, b)).toEqual([])
    expect(() => assertTeamWorkflows(db, a, [workflow.id], [])).not.toThrow()
  })
})

describe('mergeWorkflowInto', () => {
  const origin = { run_id: 1, feed_item_id: 1, at: '2027-01-01' }
  let copy: Workflow
  const map = (): Record<number, number> => ({ [dev]: engineer, [qa]: tester })
  const merge = (confirmed = false): void =>
    mergeWorkflowInto(db, HOME, copy.id, workflow.id, map(), confirmed)
  const dump = (): unknown =>
    (rows("SELECT name FROM sqlite_master WHERE type = 'table'") as { name: string }[]).map((t) => [
      t.name,
      rows(`SELECT * FROM ${t.name}`)
    ])
  const pointers = (): string[] =>
    (
      rows(
        `SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c
         WHERE m.type = 'table' AND c.name = 'workflow_id' ORDER BY m.name`
      ) as { name: string }[]
    ).map((t) => t.name)
  const countIn = (table: string, id: number): number =>
    (rows(`SELECT COUNT(*) AS n FROM ${table} WHERE workflow_id = ${id}`)[0] as { n: number }).n

  beforeEach(() => {
    updateWorkflow(db, workflow.id, { allowed_tools: [{ rule: 'Read' }, { rule: 'Edit' }] })
    copy = createWorkflow(db, {
      name: 'Demanda Mobile',
      team_id: b,
      graph: graphOf(engineer, tester),
      allowed_tools: [{ rule: 'Edit' }, { rule: 'Bash(npm test)', origin }]
    })
    updateRun(db, run(workflow.id), { status: 'cancelada' })
    for (const status of ['ok', 'falhou'] as const) {
      const id = run(copy.id)
      updateRun(db, id, { status: 'rodando' })
      updateRun(db, id, { status })
      raw.exec(`
        INSERT INTO workflow_run_steps (run_id, node_type) VALUES (${id}, 'membro');
        INSERT INTO workflow_step_telemetry (step_id, run_id, workflow_id, node_type)
          VALUES (last_insert_rowid(), ${id}, ${copy.id}, 'membro');`)
    }
    raw.exec(`
      INSERT INTO tasks (name, workflow_id) VALUES ('T', ${copy.id});
      INSERT INTO projects (name) VALUES ('Loja');
      INSERT INTO project_deliveries (project_id, target_kind, target_id, target_name, status)
        VALUES (1, 'workflow', ${copy.id}, 'Demanda Mobile', 'concluida'),
               (1, 'team', ${copy.id}, 'Time de mesmo id', 'concluida');
      INSERT INTO feed_items (kind, origin, title, workflow_id)
        VALUES ('informativo', 'workflow', 'Vez pulada', ${copy.id});`)
    updateMember(db, engineer, { workflow_ids: [copy.id] })
    updateMember(db, tester, { workflow_ids: [copy.id, workflow.id] })
    setEntryWorkflows(db, b, [{ workflow_id: copy.id, mode: 'isolado' }])
    setEntryWorkflows(db, a, [
      { workflow_id: workflow.id, enabled: false },
      { workflow_id: copy.id }
    ])
  })

  it('repontoa tudo, não perde execução e as antigas seguem legíveis', () => {
    const runs = rows('SELECT id, graph_snapshot, team_snapshot, team_id FROM workflow_runs')
    const steps = rows('SELECT * FROM workflow_run_steps')
    // Tabela nova com workflow_id cai aqui: entra na junção e ganha uma linha na preparação.
    for (const table of pointers()) {
      if (table !== 'workflow_team_links') expect([table, countIn(table, copy.id)]).not.toContain(0)
    }
    expect(previewMerge(db, HOME, copy.id, workflow.id, map())).toMatchObject({
      refusal: null,
      runs: 2,
      tasks: 1,
      members: 2,
      entries: 2,
      feed_items: 1,
      deliveries: 1,
      allowed_tools: ['Bash(npm test)'],
      notices: [expect.stringContaining('usam o dono do mantido (Connect)')]
    })

    merge()

    expect(getWorkflow(db, copy.id)).toBeUndefined()
    for (const table of pointers()) expect([table, countIn(table, copy.id)]).toEqual([table, 0])
    expect(rows('SELECT id, graph_snapshot, team_snapshot, team_id FROM workflow_runs')).toEqual(
      runs
    )
    expect(rows('SELECT * FROM workflow_run_steps')).toEqual(steps)
    expect(countIn('workflow_runs', workflow.id)).toBe(3)
    expect(countIn('workflow_step_telemetry', workflow.id)).toBe(2)
    expect(countIn('tasks', workflow.id)).toBe(1)
    expect(countIn('feed_items', workflow.id)).toBe(1)
    expect(rows('SELECT target_kind, target_id FROM project_deliveries ORDER BY id')).toEqual([
      { target_kind: 'workflow', target_id: workflow.id },
      { target_kind: 'team', target_id: copy.id }
    ])
    expect(listMembers(db, b).map((m) => m.workflow_ids)).toEqual([[workflow.id], [workflow.id]])
    expect(listEntryWorkflows(db, b)).toMatchObject([
      { workflow_id: workflow.id, mode: 'isolado', enabled: true }
    ])
    // O time com os dois na entrada tinha só a duplicata ligada.
    expect(listEntryWorkflows(db, a)).toMatchObject([{ workflow_id: workflow.id, enabled: true }])
    const kept = getWorkflow(db, workflow.id)!
    expect(kept.allowed_tools).toEqual([
      { rule: 'Read' },
      { rule: 'Edit' },
      { rule: 'Bash(npm test)', origin }
    ])
    expect(kept.shared_with).toMatchObject([{ team_id: b, member_map: map(), problem: null }])
    expect(getRun(db, run(workflow.id, b))!.graph_snapshot).toEqual(graphOf(engineer, tester))
  })

  it('mapa incompleto desfaz tudo', () => {
    const before = dump()
    expect(() => mergeWorkflowInto(db, HOME, copy.id, workflow.id, { [dev]: engineer })).toThrow(
      'falta ligar «QA»'
    )
    expect(dump()).toEqual(before)
  })

  it('erro no meio da junção desfaz o que já tinha mudado', () => {
    raw.exec(
      `CREATE TRIGGER trava BEFORE DELETE ON workflows BEGIN SELECT RAISE(ABORT, 'trava'); END`
    )
    const before = dump()
    expect(() => merge()).toThrow('trava')
    expect(dump()).toEqual(before)
  })

  it.each(['fila', 'aguardando'] as const)(
    'recusa com execução em %s em qualquer um dos dois',
    (status) => {
      for (const target of [copy, workflow]) {
        const id = run(target.id)
        if (status === 'aguardando') {
          updateRun(db, id, { status: 'rodando' })
          updateRun(db, id, { status })
        }
        expect(() => merge()).toThrow(`O workflow "${target.name}" tem execução`)
        updateRun(db, id, { status: 'cancelada' })
      }
      merge()
    }
  )

  it('recusa com entrega aberta, duplicata compartilhada, o mesmo workflow e acesso total sem confirmar', () => {
    raw.exec(`UPDATE project_deliveries SET status = 'pausada' WHERE id = 1`)
    expect(() => merge()).toThrow('tem entrega de projeto aberta')
    raw.exec(`UPDATE project_deliveries SET status = 'encerrada' WHERE id = 1`)
    linkWorkflowTeam(db, HOME, copy.id, a, { [engineer]: dev, [tester]: qa })
    expect(() => merge()).toThrow('A duplicata é usada por outros times (Connect)')
    raw.exec('DELETE FROM workflow_team_links')
    expect(() => mergeWorkflowInto(db, HOME, copy.id, copy.id)).toThrow('dois workflows diferentes')
    updateWorkflow(db, workflow.id, { permission_mode: 'total' })
    expect(() => merge()).toThrow('Confirme antes de ligar o time')
    expect(getWorkflow(db, copy.id)).toBeDefined()
    merge(true)
    expect(getWorkflow(db, copy.id)).toBeUndefined()
  })

  it('duplicata do mesmo time não cria vínculo', () => {
    const same = createWorkflow(db, { name: 'Cópia', team_id: a, graph: graphOf(dev) })
    updateRun(db, run(same.id), { status: 'cancelada' })
    mergeWorkflowInto(db, HOME, same.id, workflow.id)
    expect(getWorkflow(db, workflow.id)!.shared_with).toEqual([])
    expect(countIn('workflow_runs', workflow.id)).toBe(2)
  })
})
