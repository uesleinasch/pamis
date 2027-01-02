import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PublishFeedInput, WorkflowRunStatus } from '@shared/types'
import {
  DELIVERY_STOPPED,
  PROJECT_DELETED,
  advanceDelivery,
  countDeliveries,
  deliveryContext,
  ensureProjectDeliverySchema,
  getDelivery,
  latestDelivery,
  listDeliveries,
  openDeliveryRefusal,
  pauseDelivery,
  previewDelivery,
  reopenAttempt,
  resumeDelivery,
  runsSettled,
  startDelivery,
  stopDelivery,
  stopProjectDeliveries,
  sweepDeliveries,
  type DeliveryEffects
} from './projectDeliveryEngine'
import {
  DELIVERY_OPEN,
  LIMIT_REACHED,
  MAX_DELIVERY_TASKS,
  NOTHING_TO_DELIVER,
  NOT_ACTIVE_PROJECT
} from './projectDeliveryRules'
import {
  NO_ENTRY_WORKFLOWS,
  assignTeam,
  followIntake,
  taskTeamState,
  teamQueue
} from './teamIntake'
import { createTeam, ensureTeamSchema, setEntryWorkflows } from './teamQueries'
import {
  createRun,
  createRunStep,
  createWorkflow,
  ensureWorkflowSchema,
  runAutoMode,
  runDeliveryProject,
  updateRun
} from './workflowQueries'
import type { SqliteLike } from './tagQueries'

/** Como o better-sqlite3: transação dentro de transação vira savepoint. */
function adapt(raw: DatabaseSync): SqliteLike {
  let depth = 0
  return {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      const name = `sp${depth}`
      raw.exec(depth === 0 ? 'BEGIN' : `SAVEPOINT ${name}`)
      depth++
      try {
        fn()
        depth--
        raw.exec(depth === 0 ? 'COMMIT' : `RELEASE ${name}`)
      } catch (error) {
        depth--
        raw.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${name}; RELEASE ${name}`)
        throw error
      }
    }
  }
}

let raw: DatabaseSync
let db: SqliteLike
let fx: DeliveryEffects & { notices: PublishFeedInput[]; history: [number, string][] }
let project: number
let clock = 0

const graph = { nodes: [], edges: [] }

function newTask(name: string, fields: Record<string, unknown> = {}): number {
  const row = { name, project_id: project, status: 'proximas', ...fields }
  const keys = Object.keys(row)
  const result = raw
    .prepare(
      `INSERT INTO tasks (${keys.join(', ')}, created_at)
       VALUES (${keys.map(() => '?').join(', ')}, ?)`
    )
    .run(...(Object.values(row) as never[]), `2026-01-01 00:00:${String(++clock).padStart(2, '0')}`)
  return Number(result.lastInsertRowid)
}

interface RunRow {
  id: number
  task_id: number | null
  status: WorkflowRunStatus
  delivery_id: number | null
  error: string | null
}
const runs = (where = '1 = 1'): RunRow[] =>
  raw
    .prepare(
      `SELECT id, task_id, status, delivery_id, error FROM workflow_runs WHERE ${where} ORDER BY id`
    )
    .all() as unknown as RunRow[]
const activeRuns = (): RunRow[] => runs("status IN ('fila', 'rodando', 'pausada', 'aguardando')")

/** O que o runner faz no fim de uma execução: fecha, segue o recebimento e chama o gancho. */
function finish(runId: number, status: 'ok' | 'falhou' | 'cancelada' = 'ok', costUsd = 0.5): void {
  updateRun(db, runId, { status: 'rodando' })
  updateRun(db, runId, { status, cost_usd: costUsd, error: status === 'falhou' ? 'quebrou' : null })
  followIntake(db, runId, {
    task: (id) =>
      raw.prepare('SELECT id, name, status, team_id FROM tasks WHERE id = ?').get(id) as never,
    setStatus: (taskId, to) =>
      raw.prepare('UPDATE tasks SET status = ? WHERE id = ?').run(to, taskId),
    addHistory: () => {}
  })
  runsSettled(db, fx, [runId])
}

function team(name: string, entries: ('cadeia' | 'isolado')[] = ['isolado'], fields = {}): number {
  const created = createTeam(db, { default_model: 'claude-haiku-5-5', name, ...fields })
  setEntryWorkflows(
    db,
    created.id,
    entries.map((mode, i) => ({
      workflow_id: createWorkflow(db, { name: `${name} entrada ${i + 1}`, graph }).id,
      mode,
      enabled: true
    }))
  )
  return created.id
}

const start = (
  target: { kind: 'team' | 'workflow'; id: number },
  extra: Partial<Parameters<typeof startDelivery>[2]> = {}
): ReturnType<typeof startDelivery> =>
  startDelivery(db, fx, {
    project_id: project,
    target,
    plan_first: false,
    budget_usd: null,
    confirmed_dirs: [],
    ...extra
  })

const results = (id: number): [number | null, string][] =>
  getDelivery(db, id).tasks.map((t) => [t.task_id, t.result])

beforeEach(() => {
  clock = 0
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', outcome TEXT, description TEXT, working_dir TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'inbox', project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      parent_task_id INTEGER, is_archived INTEGER DEFAULT 0, recurrence_rule TEXT, sequence INTEGER,
      working_dir TEXT, created_at DATETIME);
    CREATE TABLE task_dependencies (task_id INTEGER, depends_on_task_id INTEGER);
    INSERT INTO projects (name, outcome, description) VALUES ('Loja', 'Vender online', 'Site novo');
  `)
  db = adapt(raw)
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  ensureProjectDeliverySchema(db)
  project = 1
  const notices: PublishFeedInput[] = []
  const history: [number, string][] = []
  fx = {
    home: '/home/eu',
    resolveDir: (dir) => dir.replace(/\/+$/, ''),
    createPlanTask: (p) => newTask(`Planejar o projeto ${p.name}`, { status: 'inbox' }),
    addHistory: (taskId, summary) => history.push([taskId, summary]),
    notify: (input) => notices.push(input),
    runsChanged: vi.fn(),
    queueCancelled: vi.fn(),
    notices,
    history
  }
})

describe('schema', () => {
  it('é idempotente e só deixa uma entrega aberta por projeto', () => {
    ensureProjectDeliverySchema(db)
    ensureWorkflowSchema(db)
    const insert = (status: string): unknown =>
      raw
        .prepare(
          `INSERT INTO project_deliveries (project_id, target_kind, target_id, target_name, status)
           VALUES (1, 'team', 1, 'T', ?)`
        )
        .run(status)
    insert('concluida')
    insert('pausada')
    insert('encerrada')
    expect(() => insert('ativa')).toThrow(/UNIQUE/)
  })
})

describe('sequência com time (critérios 1 e 8)', () => {
  it('B só entra na fila quando o recebimento inteiro de A termina; depois C; nenhuma repete', () => {
    const t = team('Squad', ['isolado', 'isolado'])
    const c = newTask('C')
    const a = newTask('A', { sequence: 1 })
    const b = newTask('B', { sequence: 2 })

    const delivery = start({ kind: 'team', id: t })
    expect(delivery.status).toBe('ativa')
    expect(delivery.remaining).toBe(2)
    expect(activeRuns().map((r) => r.task_id)).toEqual([a, a])
    expect(runs().every((r) => r.delivery_id === delivery.id)).toBe(true)
    expect(fx.runsChanged).toHaveBeenCalledWith(runs().map((r) => r.id))

    const [a1, a2] = runs()
    finish(a1.id)
    expect(activeRuns().map((r) => r.task_id)).toEqual([a])
    expect(results(delivery.id)).toEqual([[a, 'andando']])

    finish(a2.id)
    expect(activeRuns().map((r) => r.task_id)).toEqual([b, b])
    for (const run of activeRuns()) finish(run.id)
    expect(activeRuns().map((r) => r.task_id)).toEqual([c, c])
    for (const run of activeRuns()) finish(run.id)

    const done = getDelivery(db, delivery.id)
    expect(done.status).toBe('concluida')
    expect(done.ended_at).not.toBeNull()
    expect(done.remaining).toBe(0)
    expect(results(delivery.id)).toEqual([
      [a, 'ok'],
      [b, 'ok'],
      [c, 'ok']
    ])
    expect(runs()).toHaveLength(6)
    expect(done.cost_usd).toBeCloseTo(3)
    expect(fx.notices.at(-1)).toMatchObject({
      origin: 'time',
      title: 'Entrega do projeto Loja concluída',
      route: '/project/1'
    })
    expect(sweepDeliveries(db, fx)).toBe(false)
    expect(runs()).toHaveLength(6)
  })

  it('em cadeia, a falha do primeiro workflow fecha a tentativa quando a cadeia inteira encerra', () => {
    const t = team('Cadeia', ['cadeia', 'cadeia'])
    const a = newTask('A')
    newTask('B')
    const delivery = start({ kind: 'team', id: t })

    finish(activeRuns()[0].id, 'falhou')

    expect(activeRuns()).toEqual([])
    expect(results(delivery.id)).toEqual([[a, 'falhou']])
    expect(getDelivery(db, delivery.id)).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
  })
})

describe('workflow avulso (critério 2)', () => {
  it('roda uma tarefa por vez com o workflow, sem time', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')

    const delivery = start({ kind: 'workflow', id: w })
    expect(activeRuns().map((r) => [r.task_id, r.delivery_id])).toEqual([[a, delivery.id]])
    expect(fx.history[0][1]).toContain('Workflow "Fazer" disparado pela entrega do projeto')
    finish(activeRuns()[0].id)
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
    finish(activeRuns()[0].id)

    expect(getDelivery(db, delivery.id)).toMatchObject({
      status: 'concluida',
      target: { kind: 'workflow', id: w, name: 'Fazer' }
    })
    expect(fx.notices.at(-1)?.origin).toBe('workflow')
  })
})

describe('tarefa criada no meio (critério 4)', () => {
  it('entra na mesma entrega', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const delivery = start({ kind: 'workflow', id: w })
    const nova = newTask('Criada pelo agente', { status: 'inbox' })

    expect(getDelivery(db, delivery.id).remaining).toBe(1)
    finish(activeRuns()[0].id)

    expect(activeRuns().map((r) => r.task_id)).toEqual([nova])
    finish(activeRuns()[0].id)
    expect(getDelivery(db, delivery.id).status).toBe('concluida')
  })
})

describe('planejar antes (critério 5)', () => {
  it('cria a tarefa de planejamento, roda primeiro e segue com as que ela criou', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    expect(() => start({ kind: 'workflow', id: w })).toThrow(NOTHING_TO_DELIVER)

    const delivery = start({ kind: 'workflow', id: w }, { plan_first: true })
    const [plan] = getDelivery(db, delivery.id).tasks
    expect(plan).toMatchObject({ task_name: 'Planejar o projeto Loja', result: 'andando' })
    const criada = newTask('Criada pelo planejamento')
    finish(activeRuns()[0].id)

    expect(activeRuns().map((r) => r.task_id)).toEqual([criada])
    finish(activeRuns()[0].id)
    expect(results(delivery.id)).toEqual([
      [plan.task_id, 'ok'],
      [criada, 'ok']
    ])
  })

  it('com tarefas no projeto, o planejamento ainda roda antes delas', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A', { sequence: 1 })
    start({ kind: 'workflow', id: w }, { plan_first: true })
    expect(activeRuns()[0].task_id).not.toBe(a)
  })
})

describe('bloqueadas (critério 6)', () => {
  it('não roda; só com bloqueadas fica aguardando e a varredura retoma depois do desbloqueio', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    raw
      .prepare('INSERT INTO task_dependencies VALUES (?, ?)')
      .run(b, newTask('Fora', { project_id: null }))

    const delivery = start({ kind: 'workflow', id: w })
    finish(activeRuns()[0].id)

    expect(activeRuns()).toEqual([])
    const waiting = getDelivery(db, delivery.id)
    expect(waiting).toMatchObject({ status: 'aguardando', pause_kind: null, remaining: 1 })
    expect(waiting.reason).toBe(`1 tarefa espera ser liberada: #${b} B (bloqueada).`)
    expect(sweepDeliveries(db, fx)).toBe(false)
    expect(activeRuns()).toEqual([])

    raw.exec('DELETE FROM task_dependencies')
    expect(sweepDeliveries(db, fx)).toBe(true)
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
    expect(getDelivery(db, delivery.id)).toMatchObject({ status: 'ativa', reason: null })
    expect(results(delivery.id)[0]).toEqual([a, 'ok'])
  })
})

describe('falha (critério 7)', () => {
  let w = 0
  let a = 0
  let b = 0
  let id = 0

  beforeEach(() => {
    w = createWorkflow(db, { name: 'Fazer', graph }).id
    a = newTask('A')
    b = newTask('B')
    id = start({ kind: 'workflow', id: w }).id
    finish(activeRuns()[0].id, 'falhou')
  })

  it('pausa com o motivo e avisa no Feed, sem iniciar a próxima', () => {
    const paused = getDelivery(db, id)
    expect(paused).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
    expect(paused.reason).toBe(`A execução #${runs()[0].id} falhou: quebrou`)
    expect(activeRuns()).toEqual([])
    expect(fx.notices).toEqual([
      expect.objectContaining({
        origin: 'workflow',
        tone: 'erro',
        title: 'Entrega do projeto Loja pausada',
        task_id: a,
        route: '/project/1'
      })
    ])
    expect(() => resumeDelivery(db, fx, id, 'continuar')).toThrow(/tentar de novo ou pular/)
  })

  /** O que retryStoppedStep faz no banco antes de relançar. */
  const retry = (run: number): void => {
    reopenAttempt(db, run)
    raw.prepare("UPDATE workflow_runs SET status = 'rodando' WHERE id = ?").run(run)
  }

  it('retomar a execução reabre a mesma tentativa, e a entrega segue quando ela termina', () => {
    const [first] = runs()
    retry(first.id)
    expect(getDelivery(db, id)).toMatchObject({ status: 'ativa', pause_kind: null, reason: null })
    expect(results(id)).toEqual([[a, 'andando']])
    expect(sweepDeliveries(db, fx)).toBe(false)
    expect(activeRuns().map((r) => r.id)).toEqual([first.id])

    finish(first.id)
    expect(results(id)).toEqual([
      [a, 'ok'],
      [b, 'andando']
    ])
  })

  it('retomada que falha de novo pausa outra vez, sem tentativa nova', () => {
    const [first] = runs()
    retry(first.id)
    finish(first.id, 'falhou')
    expect(results(id)).toEqual([[a, 'falhou']])
    expect(getDelivery(db, id)).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
  })

  it('não retoma a execução que a entrega já deixou para trás', () => {
    const [first] = runs()
    resumeDelivery(db, fx, id, 'repetir')
    expect(() => reopenAttempt(db, first.id)).toThrow(/já seguiu sem esta execução/)
    finish(activeRuns()[0].id, 'falhou')
    resumeDelivery(db, fx, id, 'pular')
    expect(() => reopenAttempt(db, first.id)).toThrow(/já seguiu sem esta execução/)
    stopDelivery(db, fx, id)
    expect(() => reopenAttempt(db, first.id)).not.toThrow()
  })

  it('Tentar de novo repete a tarefa na mesma linha e o gasto soma as duas execuções', () => {
    const again = resumeDelivery(db, fx, id, 'repetir')
    expect(again).toMatchObject({ status: 'ativa', pause_kind: null, reason: null })
    expect(again.tasks).toHaveLength(1)
    const [retry] = activeRuns()
    expect(retry.task_id).toBe(a)
    expect(again.tasks[0]).toMatchObject({ task_id: a, result: 'andando', run_id: retry.id })

    finish(retry.id)
    expect(results(id)).toEqual([
      [a, 'ok'],
      [b, 'andando']
    ])
    expect(getDelivery(db, id).cost_usd).toBeCloseTo(1)
  })

  it('Pular marca a tarefa e segue para a próxima', () => {
    resumeDelivery(db, fx, id, 'pular')
    expect(results(id)).toEqual([
      [a, 'pulada'],
      [b, 'andando']
    ])
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  it('Encerrar termina a entrega', () => {
    const stopped = stopDelivery(db, fx, id)
    expect(stopped).toMatchObject({ status: 'encerrada', pause_kind: null })
    expect(stopped.ended_at).not.toBeNull()
    expect(() => stopDelivery(db, fx, id)).toThrow('A entrega já terminou.')
    expect(() => resumeDelivery(db, fx, id, 'pular')).toThrow('A entrega não está pausada.')
  })

  it('repetir e pular não valem fora de uma falha', () => {
    resumeDelivery(db, fx, id, 'pular')
    pauseDelivery(db, fx, id)
    expect(() => resumeDelivery(db, fx, id, 'repetir')).toThrow(/depois de uma falha/)
    expect(() => resumeDelivery(db, fx, id, 'pular')).toThrow(/depois de uma falha/)
  })
})

describe('cancelamento da execução', () => {
  it('pausa a entrega com a tentativa cancelada', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const { id } = start({ kind: 'workflow', id: w })
    const [run] = activeRuns()
    updateRun(db, run.id, { status: 'cancelada' })
    runsSettled(db, fx, [run.id])

    expect(results(id)).toEqual([[a, 'cancelada']])
    expect(getDelivery(db, id)).toMatchObject({
      status: 'pausada',
      pause_kind: 'falha',
      reason: `A execução #${run.id} foi cancelada.`
    })
  })
})

describe('pausar e continuar', () => {
  it('a tarefa em curso termina e a próxima só começa depois de continuar', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w })

    expect(pauseDelivery(db, fx, id)).toMatchObject({ status: 'pausada', pause_kind: 'usuario' })
    expect(() => pauseDelivery(db, fx, id)).toThrow('A entrega já está pausada.')
    expect(fx.notices).toEqual([])
    finish(activeRuns()[0].id)
    expect(results(id)).toEqual([[a, 'ok']])
    expect(activeRuns()).toEqual([])

    expect(resumeDelivery(db, fx, id, 'continuar').status).toBe('ativa')
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  it('falha durante a pausa do usuário vira pausa por falha', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const { id } = start({ kind: 'workflow', id: w })
    pauseDelivery(db, fx, id)
    finish(activeRuns()[0].id, 'falhou')
    expect(getDelivery(db, id).pause_kind).toBe('falha')
  })
})

describe('projeto que deixa de ser ativo', () => {
  const setStatus = (id: number, status: string): void => {
    db.prepare(
      'UPDATE projects SET status = ? WHERE id = (SELECT project_id FROM project_deliveries WHERE id = ?)'
    ).run(status, id)
  }

  it('a tarefa em curso termina, a próxima não começa e continuar exige o projeto ativo', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w })
    setStatus(id, 'on_hold')
    finish(activeRuns()[0].id)

    expect(results(id)).toEqual([[a, 'ok']])
    expect(getDelivery(db, id)).toMatchObject({ status: 'pausada', pause_kind: 'projeto' })
    expect(activeRuns()).toEqual([])
    expect(fx.notices).toHaveLength(1)
    expect(sweepDeliveries(db, fx)).toBe(false)
    expect(fx.notices).toHaveLength(1)

    expect(() => resumeDelivery(db, fx, id, 'continuar')).toThrow(/para Ativo/)
    setStatus(id, 'active')
    expect(resumeDelivery(db, fx, id, 'continuar').status).toBe('ativa')
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  it('depois de falha, tentar de novo não roda nada com o projeto parado', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const { id } = start({ kind: 'workflow', id: w })
    finish(activeRuns()[0].id, 'falhou')
    setStatus(id, 'completed')
    expect(() => resumeDelivery(db, fx, id, 'repetir')).toThrow(/para Ativo/)
    expect(activeRuns()).toEqual([])
  })
})

describe('travas (critério 9)', () => {
  it('no teto de gasto pausa antes da tarefa seguinte; continuar exige teto maior ou nenhum', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w }, { budget_usd: 1 })
    finish(activeRuns()[0].id, 'ok', 1.25)

    const paused = getDelivery(db, id)
    expect(paused).toMatchObject({ status: 'pausada', pause_kind: 'teto', cost_usd: 1.25 })
    expect(paused.reason).toBe('O gasto chegou a US$ 1.25, no teto de US$ 1.00.')
    expect(activeRuns()).toEqual([])
    expect(fx.notices.at(-1)).toMatchObject({ tone: 'aviso' })

    expect(() => resumeDelivery(db, fx, id, 'continuar')).toThrow(/maior que US\$ 1\.25/)
    expect(() => resumeDelivery(db, fx, id, 'continuar', { budget_usd: 1.25 })).toThrow(/maior/)
    const resumed = resumeDelivery(db, fx, id, 'continuar', { budget_usd: 3 })
    expect(resumed).toMatchObject({ status: 'ativa', budget_usd: 3 })
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  it('continuar sem teto também segue', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    newTask('B')
    const { id } = start({ kind: 'workflow', id: w }, { budget_usd: 1 })
    finish(activeRuns()[0].id, 'ok', 2)
    expect(resumeDelivery(db, fx, id, 'continuar', { budget_usd: null })).toMatchObject({
      status: 'ativa',
      budget_usd: null
    })
  })

  it(`depois de ${MAX_DELIVERY_TASKS} tarefas pausa com o motivo e continuar é recusado`, () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    for (let i = 0; i <= MAX_DELIVERY_TASKS; i++) newTask(`T${i}`)
    const { id } = start({ kind: 'workflow', id: w })
    for (let i = 0; i < MAX_DELIVERY_TASKS; i++) finish(activeRuns()[0].id, 'ok', 0)

    const paused = getDelivery(db, id)
    expect(paused).toMatchObject({ status: 'pausada', pause_kind: 'limite', remaining: 1 })
    expect(paused.tasks).toHaveLength(MAX_DELIVERY_TASKS)
    expect(activeRuns()).toEqual([])
    expect(() => resumeDelivery(db, fx, id, 'continuar')).toThrow(LIMIT_REACHED)
  })
})

describe('reabertura do app (critério 10)', () => {
  it('a execução interrompida deixa a entrega pausada; a que estava na fila segue', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w })
    const [queued] = activeRuns()

    expect(sweepDeliveries(db, { ...fx, quiet: true })).toBe(false)
    expect(getDelivery(db, id).status).toBe('ativa')
    finish(queued.id)
    const [running] = activeRuns()
    updateRun(db, running.id, { status: 'rodando' })
    updateRun(db, running.id, { status: 'cancelada', error: 'O app fechou.' })
    runsSettled(db, { ...fx, quiet: true }, [running.id])

    expect(results(id)).toEqual([
      [a, 'ok'],
      [b, 'cancelada']
    ])
    expect(getDelivery(db, id)).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
    expect(fx.notices).toEqual([])
  })

  it('fechando o app, o gancho não inicia a tarefa seguinte', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    newTask('B')
    const { id } = start({ kind: 'workflow', id: w })
    const [run] = activeRuns()
    updateRun(db, run.id, { status: 'rodando' })
    updateRun(db, run.id, { status: 'ok' })
    runsSettled(db, { ...fx, quiet: true }, [run.id])

    expect(activeRuns()).toEqual([])
    expect(getDelivery(db, id).status).toBe('ativa')
    expect(sweepDeliveries(db, fx)).toBe(true)
    expect(activeRuns()).toHaveLength(1)
  })
})

describe('acesso total (critério 11)', () => {
  const full = { permission_mode: 'total' as const }

  it('o preview lista as pastas das tarefas e a de uma tarefa nova do projeto', () => {
    raw.exec("UPDATE projects SET working_dir = '/repo/loja'")
    const w = createWorkflow(db, { name: 'Total', graph, ...full }).id
    newTask('A', { working_dir: '/repo/outra' })
    newTask('B')

    expect(previewDelivery(db, fx, project, { kind: 'workflow', id: w }).full_access_dirs).toEqual([
      '/repo/outra',
      '/repo/loja'
    ])
    const restrito = createWorkflow(db, { name: 'Restrito', graph }).id
    expect(
      previewDelivery(db, fx, project, { kind: 'workflow', id: restrito }).full_access_dirs
    ).toEqual([])
  })

  it('o start recusa pasta não confirmada e aceita a mesma pasta escrita de outro jeito', () => {
    raw.exec("UPDATE projects SET working_dir = '/repo/loja'")
    const w = createWorkflow(db, { name: 'Total', graph, ...full }).id
    newTask('A')
    const target = { kind: 'workflow' as const, id: w }

    expect(() => start(target)).toThrow('Confirme o acesso total antes de entregar: /repo/loja.')
    expect(listDeliveries(db)).toEqual([])
    expect(start(target, { confirmed_dirs: ['/repo/loja/'] }).status).toBe('ativa')
  })

  it('pasta nova no meio pausa antes da tarefa e continuar exige confirmar', () => {
    raw.exec("UPDATE projects SET working_dir = '/repo/loja'")
    const w = createWorkflow(db, { name: 'Total', graph, ...full }).id
    newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w }, { confirmed_dirs: ['/repo/loja'] })
    raw.prepare("UPDATE tasks SET working_dir = '/repo/segredo' WHERE id = ?").run(b)
    finish(activeRuns()[0].id)

    const paused = getDelivery(db, id)
    expect(paused).toMatchObject({
      status: 'pausada',
      pause_kind: 'pasta',
      pending_dirs: ['/repo/segredo']
    })
    expect(activeRuns()).toEqual([])
    expect(results(id)).toHaveLength(1)
    expect(() => resumeDelivery(db, fx, id, 'continuar')).toThrow(
      /confirme o acesso total em: \/repo\/segredo/
    )

    const resumed = resumeDelivery(db, fx, id, 'continuar', { confirmed_dirs: ['/repo/segredo'] })
    expect(resumed).toMatchObject({ status: 'ativa', pending_dirs: [] })
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  describe('tentar de novo com pasta que falta confirmar', () => {
    let id: number
    let a: number
    let reason: string | null

    beforeEach(() => {
      raw.exec("UPDATE projects SET working_dir = '/repo/loja'")
      const w = createWorkflow(db, { name: 'Total', graph, ...full }).id
      a = newTask('A')
      newTask('B')
      id = start({ kind: 'workflow', id: w }, { confirmed_dirs: ['/repo/loja'] }).id
      finish(activeRuns()[0].id, 'falhou')
      reason = getDelivery(db, id).reason
      raw.prepare("UPDATE tasks SET working_dir = '/repo/segredo' WHERE id = ?").run(a)
    })

    it('não lança, não roda e devolve a entrega ainda pausada por falha com as pastas', () => {
      const notices = fx.notices.length

      const asked = resumeDelivery(db, fx, id, 'repetir')

      expect(asked).toMatchObject({
        status: 'pausada',
        pause_kind: 'falha',
        reason,
        pending_dirs: ['/repo/segredo']
      })
      expect(results(id)).toEqual([[a, 'falhou']])
      expect(activeRuns()).toEqual([])
      expect(fx.notices).toHaveLength(notices)
      expect(getDelivery(db, id).pending_dirs).toEqual(['/repo/segredo'])
    })

    it('repetir de novo com as pastas confirmadas roda a tarefa e limpa a lista', () => {
      resumeDelivery(db, fx, id, 'repetir')
      const half = resumeDelivery(db, fx, id, 'repetir', { confirmed_dirs: ['/repo/outra'] })
      expect(half).toMatchObject({ status: 'pausada', pending_dirs: ['/repo/segredo'] })
      expect(activeRuns()).toEqual([])

      const again = resumeDelivery(db, fx, id, 'repetir', { confirmed_dirs: ['/repo/segredo/'] })

      expect(again).toMatchObject({ status: 'ativa', pause_kind: null, pending_dirs: [] })
      expect(activeRuns().map((r) => r.task_id)).toEqual([a])
      expect(again.tasks).toHaveLength(1)
    })

    it('pular limpa a lista e segue; a nova falha não herda as pastas', () => {
      resumeDelivery(db, fx, id, 'repetir')

      const skipped = resumeDelivery(db, fx, id, 'pular')

      expect(skipped).toMatchObject({ status: 'ativa', pending_dirs: [] })
      finish(activeRuns()[0].id, 'falhou')
      expect(getDelivery(db, id)).toMatchObject({ pause_kind: 'falha', pending_dirs: [] })
    })

    it('encerrar limpa a lista', () => {
      resumeDelivery(db, fx, id, 'repetir')

      expect(stopDelivery(db, fx, id)).toMatchObject({ status: 'encerrada', pending_dirs: [] })
    })
  })

  it('execução de entrega com permissão efetiva total nasce com auto mode; restrita não', () => {
    const total = team('Total', ['isolado'], { ...full, working_dir: '/repo/time' })
    const restrito = createWorkflow(db, { name: 'Restrito', graph }).id
    newTask('A')
    start({ kind: 'team', id: total }, { confirmed_dirs: ['/repo/time'] })
    const [first] = activeRuns()
    expect(runAutoMode(db, first.id)).toBe(true)
    stopDelivery(db, fx, latestDelivery(db, project)!.id)

    newTask('B')
    start({ kind: 'workflow', id: restrito })
    expect(runAutoMode(db, activeRuns().at(-1)!.id)).toBe(false)
  })

  it('tarefa entregue ao time fora de uma entrega continua sem auto mode (critério 15)', () => {
    const total = team('Total', ['isolado'], full)
    const a = newTask('A')
    const [run] = assignTeam(db, a, null, total).runs
    expect(run.delivery_id).toBeNull()
    expect(runAutoMode(db, run.id)).toBe(false)
  })
})

describe('recusas e exclusões (critério 12)', () => {
  it('segunda entrega, projeto não ativo e time sem workflow de entrada', () => {
    const t = team('Squad')
    const vazio = createTeam(db, { default_model: 'claude-haiku-5-5', name: 'Vazio' }).id
    newTask('A')
    const target = { kind: 'team' as const, id: t }

    expect(previewDelivery(db, fx, project, { kind: 'team', id: vazio }).refusal).toBe(
      NO_ENTRY_WORKFLOWS
    )
    expect(() => start({ kind: 'team', id: vazio })).toThrow(NO_ENTRY_WORKFLOWS)
    expect(() => start({ kind: 'team', id: 999 })).toThrow('Time não encontrado.')
    expect(() => start({ kind: 'workflow', id: 999 })).toThrow('Workflow não encontrado.')

    start(target)
    expect(previewDelivery(db, fx, project, target)).toMatchObject({
      refusal: DELIVERY_OPEN,
      tasks: []
    })
    expect(() => start(target)).toThrow(DELIVERY_OPEN)

    raw.exec("INSERT INTO projects (name, status) VALUES ('Parado', 'someday')")
    expect(previewDelivery(db, fx, 2, target).refusal).toBe(NOT_ACTIVE_PROJECT)
    expect(() =>
      startDelivery(db, fx, {
        project_id: 2,
        target,
        plan_first: true,
        budget_usd: null,
        confirmed_dirs: []
      })
    ).toThrow(NOT_ACTIVE_PROJECT)
  })

  it('time ou workflow com entrega aberta é recusado na exclusão; encerrada libera', () => {
    const t = team('Squad')
    newTask('A')
    const { id } = start({ kind: 'team', id: t })
    expect(openDeliveryRefusal(db, { kind: 'team', id: t })).toBe(
      'Não dá para excluir: 1 entrega de projeto está aberta (encerre no projeto).'
    )
    expect(openDeliveryRefusal(db, { kind: 'workflow', id: t })).toBeNull()
    stopDelivery(db, fx, id)
    expect(openDeliveryRefusal(db, { kind: 'team', id: t })).toBeNull()
  })

  it('encerrar cancela a fila e a execução em curso termina e fecha a tentativa', () => {
    const t = team('Squad', ['isolado', 'isolado'])
    const a = newTask('A')
    const { id } = start({ kind: 'team', id: t })
    const [running, queued] = activeRuns()
    updateRun(db, running.id, { status: 'rodando' })

    const stopped = stopDelivery(db, fx, id)
    expect(stopped.status).toBe('encerrada')
    expect(runs(`id = ${queued.id}`)[0]).toMatchObject({
      status: 'cancelada',
      error: DELIVERY_STOPPED
    })
    expect(fx.queueCancelled).toHaveBeenCalledWith([queued.id])
    expect(stopped.tasks).toEqual([
      expect.objectContaining({ task_id: a, result: 'andando', run_id: running.id })
    ])

    updateRun(db, running.id, { status: 'ok' })
    runsSettled(db, fx, [running.id])
    expect(results(id)).toEqual([[a, 'cancelada']])
    expect(getDelivery(db, id).status).toBe('encerrada')
    expect(activeRuns()).toEqual([])
  })

  it('apagar o projeto encerra a entrega e cancela a fila dela', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    start({ kind: 'workflow', id: w })
    const [queued] = activeRuns()

    stopProjectDeliveries(db, fx, project)
    expect(runs()[0]).toMatchObject({ status: 'cancelada', error: PROJECT_DELETED })
    raw.exec('DELETE FROM projects WHERE id = 1')

    expect(listDeliveries(db)).toEqual([])
    expect(runsSettled(db, fx, [queued.id])).toBe(false)
    expect(sweepDeliveries(db, fx)).toBe(false)
  })
})

describe('projeto da entrega na execução e na fila', () => {
  it('a fila do time e o recebimento da tarefa trazem o projeto; execução sem entrega traz null', () => {
    const t = team('Squad')
    const a = newTask('A')
    const solta = newTask('Solta', { project_id: null })
    start({ kind: 'team', id: t })
    raw.prepare('UPDATE tasks SET team_id = ? WHERE id = ?').run(t, solta)
    assignTeam(db, solta, null, t)
    const name = (
      raw.prepare('SELECT name FROM projects WHERE id = ?').get(project) as never as {
        name: string
      }
    ).name

    const queue = teamQueue(db, t)
    expect(queue.map((r) => [r.task_id, r.delivery_project])).toEqual([
      [a, { id: project, name }],
      [solta, null]
    ])
    expect(queue[0]).not.toHaveProperty('delivery_project_id')
    expect(taskTeamState(db, a)?.intake.map((r) => r.delivery_project)).toEqual([
      { id: project, name }
    ])
    expect(taskTeamState(db, solta)?.intake.map((r) => r.delivery_project)).toEqual([null])
  })

  it('o detalhe da execução acha o projeto pela entrega', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    start({ kind: 'workflow', id: w })
    const [inDelivery] = activeRuns()
    const alone = createRun(db, { workflow_id: w, origin: 'manual' })

    expect(runDeliveryProject(db, inDelivery.id)).toMatchObject({ id: project })
    expect(runDeliveryProject(db, alone.id)).toBeNull()
    expect(runDeliveryProject(db, 9999)).toBeNull()
  })
})

describe('lista de entregas', () => {
  it('pagina no banco, da mais nova para a mais antiga, e conta com os mesmos filtros', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const target = { kind: 'workflow' as const, id: w }
    newTask('A')
    const ids = [1, 2, 3].map((n) => {
      const delivery = start(target)
      if (n < 3) stopDelivery(db, fx, delivery.id)
      return delivery.id
    })

    expect(listDeliveries(db, { limit: 2 }).map((d) => d.id)).toEqual([ids[2], ids[1]])
    expect(listDeliveries(db, { limit: 2, offset: 2 }).map((d) => d.id)).toEqual([ids[0]])
    expect(listDeliveries(db, { workflow_id: w, open: false, limit: 1 }).map((d) => d.id)).toEqual([
      ids[1]
    ])
    expect(countDeliveries(db)).toBe(3)
    expect(countDeliveries(db, { workflow_id: w, open: true })).toBe(1)
    expect(countDeliveries(db, { team_id: 99 })).toBe(0)
  })
})

describe('já entregue (ajuste 4)', () => {
  it('entrega nova não repete a que terminou ok numa anterior e o preview diz o motivo', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const first = start({ kind: 'workflow', id: w })
    finish(activeRuns()[0].id)
    expect(getDelivery(db, first.id).status).toBe('concluida')
    const b = newTask('B')

    const preview = previewDelivery(db, fx, project, { kind: 'workflow', id: w })
    expect(preview.tasks).toEqual([{ id: b, name: 'B' }])
    expect(preview.skipped).toEqual([{ id: a, name: 'A', reason: 'ja_entregue' }])
    expect(preview.workflows).toEqual([{ id: w, name: 'Fazer' }])

    const second = start({ kind: 'workflow', id: w })
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
    expect(latestDelivery(db, project)?.id).toBe(second.id)
    expect(listDeliveries(db, { workflow_id: w }).map((d) => d.id)).toEqual([second.id, first.id])
    expect(listDeliveries(db, { workflow_id: w, open: true }).map((d) => d.id)).toEqual([second.id])
    expect(listDeliveries(db, { team_id: w })).toEqual([])
  })
})

describe('ganchos', () => {
  it('tarefa apagada no meio pausa a entrega e só dá para pular', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w })
    const [run] = activeRuns()
    updateRun(db, run.id, { status: 'cancelada', error: 'A tarefa foi apagada.' })
    raw.prepare('DELETE FROM tasks WHERE id = ?').run(a)
    runsSettled(db, fx, [run.id])

    const paused = getDelivery(db, id)
    expect(paused).toMatchObject({
      status: 'pausada',
      pause_kind: 'falha',
      reason: 'A tarefa foi apagada.'
    })
    expect(paused.tasks).toEqual([
      { task_id: null, task_name: 'A', result: 'cancelada', run_id: run.id }
    ])
    expect(() => resumeDelivery(db, fx, id, 'repetir')).toThrow(/pule para seguir/)
    resumeDelivery(db, fx, id, 'pular')
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
  })

  it('tarefa tirada do time no meio é pulada e a entrega segue', () => {
    const t = team('Squad', ['isolado', 'isolado'])
    const a = newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'team', id: t })
    const [running] = activeRuns()
    updateRun(db, running.id, { status: 'rodando' })

    const { cancelled } = assignTeam(db, a, t, null)
    runsSettled(db, fx, cancelled)
    expect(results(id)).toEqual([[a, 'andando']])

    updateRun(db, running.id, { status: 'ok' })
    runsSettled(db, fx, [running.id])
    expect(results(id)).toEqual([
      [a, 'pulada'],
      [b, 'andando']
    ])
    expect(getDelivery(db, id).status).toBe('ativa')
  })

  it('fila do time cancelada pausa a entrega', () => {
    const t = team('Squad')
    const a = newTask('A')
    const { id } = start({ kind: 'team', id: t })
    const [queued] = activeRuns()
    updateRun(db, queued.id, { status: 'cancelada', error: 'Fila cancelada.' })
    runsSettled(db, fx, [queued.id])

    expect(results(id)).toEqual([[a, 'cancelada']])
    expect(getDelivery(db, id)).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
  })

  it('erro no gancho não sobe: é registrado no Feed e a varredura recupera', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const b = newTask('B')
    const { id } = start({ kind: 'workflow', id: w })
    const [run] = activeRuns()
    updateRun(db, run.id, { status: 'rodando' })
    updateRun(db, run.id, { status: 'ok' })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = {
      ...fx,
      runsChanged: () => {
        throw new Error('janela fechada')
      }
    }

    expect(() => runsSettled(db, broken, [run.id])).not.toThrow()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
    expect(fx.notices.at(-1)).toMatchObject({
      origin: 'sistema',
      tone: 'erro',
      dedupe_key: `entrega:${id}:erro`
    })

    expect(() => sweepDeliveries(db, fx)).not.toThrow()
    expect(activeRuns().map((r) => r.task_id)).toEqual([b])
    expect(getDelivery(db, id).status).toBe('ativa')
  })

  it('histórico que não grava não impede a fila de andar', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    newTask('A')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    fx.addHistory = () => {
      throw new Error('disco cheio')
    }

    const delivery = start({ kind: 'workflow', id: w })
    warn.mockRestore()
    expect(delivery.status).toBe('ativa')
    expect(fx.runsChanged).toHaveBeenCalledWith(activeRuns().map((r) => r.id))
  })

  it('entrega que não consegue começar não fica aberta', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    fx.createPlanTask = () => {
      throw new Error('sem espaço')
    }
    expect(() => start({ kind: 'workflow', id: w }, { plan_first: true })).toThrow('sem espaço')
    expect(listDeliveries(db)).toEqual([])
  })

  it('tarefa finalizada pelo usuário depois da falha não roda de novo', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const { id } = start({ kind: 'workflow', id: w })
    finish(activeRuns()[0].id, 'falhou')
    raw.prepare("UPDATE tasks SET status = 'finalizada' WHERE id = ?").run(a)
    expect(() => resumeDelivery(db, fx, id, 'repetir')).toThrow(/já foi finalizada/)
    expect(resumeDelivery(db, fx, id, 'pular').status).toBe('concluida')
  })

  it('tarefa que não dá para iniciar vira tentativa com falha e pausa', () => {
    const t = team('Squad')
    const a = newTask('A')
    const { id } = start({ kind: 'team', id: t })
    finish(activeRuns()[0].id, 'falhou')
    raw
      .prepare('INSERT INTO task_dependencies VALUES (?, ?)')
      .run(a, newTask('Fora', { project_id: null }))

    const again = resumeDelivery(db, fx, id, 'repetir')
    expect(again).toMatchObject({ status: 'pausada', pause_kind: 'falha' })
    expect(again.reason).toContain(`Não deu para iniciar a tarefa #${a}`)
    expect(again.tasks).toEqual([expect.objectContaining({ task_id: a, result: 'falhou' })])
    expect(activeRuns()).toEqual([])
  })
})

describe('contexto do projeto (critério 3)', () => {
  it('a execução de uma entrega recebe o projeto, as tarefas e a tarefa da vez', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const a = newTask('A')
    const b = newTask('B')
    start({ kind: 'workflow', id: w })
    const [run] = activeRuns()

    const text = deliveryContext(db, run.id)
    expect(text).toContain('Projeto: Loja (#1)')
    expect(text).toContain('Resultado desejado: Vender online')
    expect(text).toContain(`Tarefa da vez: #${a} A`)
    expect(text).toContain(`- #${b} [proximas] B`)
  })

  it('a sub-execução herda o contexto da execução raiz', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const sub = createWorkflow(db, { name: 'Sub', graph }).id
    const a = newTask('A')
    start({ kind: 'workflow', id: w })
    const [run] = activeRuns()
    const step = createRunStep(db, { run_id: run.id, node_id: 'a', node_type: 'instrucao' })
    const child = createRun(db, { workflow_id: sub, origin: 'membro', parent_step_id: step.id })

    expect(deliveryContext(db, child.id)).toContain(`Tarefa da vez: #${a} A`)
  })

  it('execução fora de entrega fica sem contexto', () => {
    const w = createWorkflow(db, { name: 'Fazer', graph }).id
    const run = createRun(db, { workflow_id: w, origin: 'task', task_id: newTask('A') })
    expect(deliveryContext(db, run.id)).toBeNull()
  })
})

describe('advanceDelivery', () => {
  it('não faz nada com entrega que não existe', () => {
    expect(advanceDelivery(db, fx, 999)).toBe(false)
  })
})
