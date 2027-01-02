import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { TaskStatus, WorkflowRunStatus, WorkflowRunSummary } from '@shared/types'
import {
  APP_CLOSED,
  BLOCKED_FOR_TEAM,
  CHAIN_BROKEN,
  LEFT_TEAM,
  PARENT_GONE,
  QUEUE_CANCELLED,
  assignTeam,
  cancelQueuedRuns,
  chainBroken,
  chainPrevious,
  closeInterruptedRuns,
  followIntake,
  followQueueCancel,
  intakeReaction,
  intakeTaskStatus,
  queuedRunIds,
  receivedSummary,
  resendIntake,
  restoreChain,
  INTAKE_IN_PROGRESS,
  runEndSummary,
  taskTeamBadges,
  taskTeamState,
  teamAssignmentRefusal,
  teamQueue,
  teamQueueCounts,
  type IntakeEffects
} from './teamIntake'
import { ensureProjectDeliverySchema } from './projectDeliveryEngine'
import { createMember, createTeam, ensureTeamSchema, setEntryWorkflows } from './teamQueries'
import {
  createRun,
  createRunStep,
  createWorkflow,
  ensureWorkflowSchema,
  getRun,
  saveEngineState,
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

let db: SqliteLike
let taskId: number

beforeEach(() => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    INSERT INTO tasks (name) VALUES ('Revisar contrato'), ('Outra');
  `)
  db = adapt(raw)
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  ensureProjectDeliverySchema(db)
  taskId = 1
})

function teamWith(
  name: string,
  entries: { name: string; mode?: 'cadeia' | 'isolado'; enabled?: boolean }[]
): number {
  const team = createTeam(db, { default_model: 'claude-haiku-5-5', name })
  setEntryWorkflows(
    db,
    team.id,
    entries.map((e) => ({
      workflow_id: createWorkflow(db, { name: e.name }).id,
      mode: e.mode,
      enabled: e.enabled
    }))
  )
  return team.id
}

const status = (id: number): WorkflowRunStatus | undefined => getRun(db, id)?.status

function run(
  id: number,
  position: number,
  mode: 'cadeia' | 'isolado',
  runStatus: WorkflowRunStatus,
  output: string | null = null
): WorkflowRunSummary {
  return {
    id,
    workflow_id: 1,
    workflow_name: `W${position}`,
    origin: 'time',
    task_id: 1,
    team_id: 7,
    intake_id: 1,
    intake_position: position,
    intake_mode: mode,
    parent_step_id: null,
    input: null,
    output,
    status: runStatus,
    pause_reason: null,
    created_at: '',
    started_at: null,
    ended_at: null,
    error: null,
    cost_usd: 0
  }
}

type FakeTask = { id: number; name: string; status: TaskStatus; team_id: number }
type Calls = { status: [number, TaskStatus][]; history: [number, string][]; notified: number }

function effects(tasks: FakeTask[], notify = true): { fx: IntakeEffects; calls: Calls } {
  const calls: Calls = { status: [], history: [], notified: 0 }
  const fx: IntakeEffects = {
    task: (id) => tasks.find((t) => t.id === id),
    setStatus: (id, next) => {
      calls.status.push([id, next])
      tasks.find((t) => t.id === id)!.status = next
    },
    addHistory: (id, summary) => calls.history.push([id, summary]),
    notify: notify ? () => calls.notified++ : undefined
  }
  return { fx, calls }
}

describe('assignTeam', () => {
  it('cria uma run por workflow de entrada ligado, na ordem, com o id da primeira como recebimento', () => {
    const team = teamWith('Jacto', [
      { name: 'Triagem' },
      { name: 'Desligado', enabled: false },
      { name: 'Revisão', mode: 'isolado' },
      { name: 'Entrega' }
    ])

    const { cancelled, runs } = assignTeam(db, taskId, null, team)

    expect(cancelled).toEqual([])
    expect(runs.map((r) => [r.workflow_name, r.intake_position, r.intake_mode])).toEqual([
      ['Triagem', 1, 'cadeia'],
      ['Revisão', 2, 'isolado'],
      ['Entrega', 3, 'cadeia']
    ])
    expect(new Set(runs.map((r) => r.intake_id))).toEqual(new Set([runs[0].id]))
    expect(
      runs.every((r) => r.origin === 'time' && r.team_id === team && r.status === 'fila')
    ).toBe(true)
    expect(taskTeamState(db, taskId)?.intake.map((r) => r.id)).toEqual(runs.map((r) => r.id))
  })

  it('time sem workflow de entrada só marca a task', () => {
    const team = teamWith('Vazio', [{ name: 'Desligado', enabled: false }])

    const { runs } = assignTeam(db, taskId, null, team)

    expect(runs).toEqual([])
    expect(taskTeamState(db, taskId)).toMatchObject({ team_id: team, intake: [] })
    expect(receivedSummary('Vazio', 0)).toContain('não tem workflow de entrada')
  })

  it('trocar de time cancela o pendente no antigo, deixa a run em curso e recebe no novo', () => {
    const old = teamWith('Antigo', [{ name: 'A1' }, { name: 'A2' }, { name: 'A3' }])
    const next = teamWith('Novo', [{ name: 'N1' }])
    const first = assignTeam(db, taskId, null, old).runs
    updateRun(db, first[0].id, { status: 'rodando' })
    const manual = createRun(db, { workflow_id: first[1].workflow_id, origin: 'task', task_id: 1 })

    const { cancelled, runs } = assignTeam(db, taskId, old, next)

    expect(cancelled).toEqual([first[1].id, first[2].id])
    expect(getRun(db, first[1].id)).toMatchObject({ status: 'cancelada', error: LEFT_TEAM })
    expect(status(first[0].id)).toBe('rodando')
    expect(status(manual.id)).toBe('fila')
    expect(runs.map((r) => [r.workflow_name, r.team_id])).toEqual([['N1', next]])
    expect(taskTeamState(db, taskId)?.team_name).toBe('Novo')
  })

  it('tirar o time cancela o pendente sem recebimento novo', () => {
    const team = teamWith('Jacto', [{ name: 'A1' }, { name: 'A2' }])
    const first = assignTeam(db, taskId, null, team).runs

    const { cancelled, runs } = assignTeam(db, taskId, team, null)

    expect(cancelled).toEqual(first.map((r) => r.id))
    expect(runs).toEqual([])
    expect(taskTeamState(db, taskId)).toBeNull()
  })
})

describe('retomada da execução que parou a cadeia', () => {
  it('devolve à fila só as que a cadeia cancelou, enquanto a task é do time', () => {
    const team = teamWith('Jacto', [{ name: 'A' }, { name: 'B', mode: 'isolado' }, { name: 'C' }])
    const [a, b, c] = assignTeam(db, taskId, null, team).runs.map((r) => r.id)
    updateRun(db, a, { status: 'rodando' })
    updateRun(db, a, { status: 'falhou', error: 'limite' })
    cancelQueuedRuns(db, [b], QUEUE_CANCELLED)
    cancelQueuedRuns(db, [c], CHAIN_BROKEN)

    db.prepare('UPDATE tasks SET team_id = NULL WHERE id = ?').run(taskId)
    expect(restoreChain(db, a)).toEqual([])
    db.prepare('UPDATE tasks SET team_id = ? WHERE id = ?').run(team, taskId)
    expect(restoreChain(db, a)).toEqual([c])
    expect(getRun(db, c)).toMatchObject({ status: 'fila', error: null, ended_at: null })
    expect(status(b)).toBe('cancelada')
  })
})

describe('recusa por bloqueio', () => {
  it('recusa entregar task bloqueada a um time, mas deixa tirar o time', () => {
    expect(teamAssignmentRefusal({ is_blocked: true }, 3)).toBe(BLOCKED_FOR_TEAM)
    expect(teamAssignmentRefusal({ is_blocked: true }, null)).toBeNull()
    expect(teamAssignmentRefusal({ is_blocked: false }, 3)).toBeNull()
  })
})

describe('cadeia', () => {
  it('passa a saída da run em cadeia anterior, pulando as isoladas', () => {
    const runs = [
      run(1, 1, 'cadeia', 'ok', 'resumo'),
      run(2, 2, 'isolado', 'ok', 'à parte'),
      run(3, 3, 'cadeia', 'fila')
    ]
    expect(chainPrevious(runs, runs[0])).toBeUndefined()
    expect(chainPrevious(runs, runs[1])).toBeUndefined()
    expect(chainPrevious(runs, runs[2])?.output).toBe('resumo')
  })

  it('cadeia que falha cancela o resto da cadeia; os isolados seguem', () => {
    const runs = [
      run(1, 1, 'cadeia', 'falhou'),
      run(2, 2, 'isolado', 'fila'),
      run(3, 3, 'cadeia', 'fila'),
      run(4, 4, 'cadeia', 'fila')
    ]
    expect(chainBroken(runs, runs[0])).toEqual([3, 4])
    expect(chainBroken(runs, { ...runs[0], status: 'cancelada' })).toEqual([3, 4])
    expect(chainBroken(runs, { ...runs[0], status: 'ok' })).toEqual([])
    expect(chainBroken(runs, { ...runs[1], status: 'falhou' })).toEqual([])

    const reaction = intakeReaction({ status: 'executando', team_id: 7 }, runs[0], runs)
    expect(reaction).toEqual({ cancel: [3, 4], status: null, finished: false })
  })

  it('cancela no banco com o motivo e só as que estão na fila', () => {
    const team = teamWith('Jacto', [{ name: 'A1' }, { name: 'A2' }])
    const runs = assignTeam(db, taskId, null, team).runs
    updateRun(db, runs[0].id, { status: 'rodando' })

    expect(queuedRunIds(db, { team_id: team })).toEqual([runs[1].id])
    cancelQueuedRuns(db, [runs[1].id], CHAIN_BROKEN)

    expect(getRun(db, runs[1].id)).toMatchObject({ status: 'cancelada', error: CHAIN_BROKEN })
  })
})

describe('status automático da task', () => {
  it('rodando = executando, pausada = aguardando, esperando a vez = sem mudança', () => {
    expect(intakeTaskStatus([run(1, 1, 'cadeia', 'ok'), run(2, 2, 'cadeia', 'rodando')])).toBe(
      'executando'
    )
    expect(intakeTaskStatus([run(1, 1, 'cadeia', 'pausada'), run(2, 2, 'cadeia', 'fila')])).toBe(
      'aguardando'
    )
    expect(intakeTaskStatus([run(1, 1, 'isolado', 'falhou'), run(2, 2, 'isolado', 'fila')])).toBe(
      null
    )
    expect(intakeTaskStatus([run(1, 1, 'cadeia', 'aguardando'), run(2, 2, 'cadeia', 'fila')])).toBe(
      'aguardando'
    )
    expect(intakeTaskStatus([])).toBeNull()
  })

  it('no fim: tudo certo = proximas; com erro = aguardando', () => {
    expect(intakeTaskStatus([run(1, 1, 'cadeia', 'ok'), run(2, 2, 'isolado', 'ok')])).toBe(
      'proximas'
    )
    expect(
      intakeTaskStatus([run(1, 1, 'cadeia', 'falhou'), run(2, 2, 'cadeia', 'cancelada')])
    ).toBe('aguardando')
  })

  it('avisa o fim uma vez e não mexe na task que mudou de time ou foi finalizada', () => {
    const runs = [run(1, 1, 'cadeia', 'ok'), run(2, 2, 'cadeia', 'ok')]
    expect(intakeReaction({ status: 'executando', team_id: 7 }, runs[1], runs)).toEqual({
      cancel: [],
      status: 'proximas',
      finished: true
    })
    expect(intakeReaction({ status: 'executando', team_id: 8 }, runs[1], runs)).toEqual({
      cancel: [],
      status: null,
      finished: false
    })
    expect(intakeReaction({ status: 'finalizada', team_id: 7 }, runs[1], runs).status).toBeNull()
    expect(intakeReaction({ status: 'proximas', team_id: 7 }, runs[1], runs).status).toBeNull()
  })
})

describe('saída e abertura do app', () => {
  it('sub-execução aguardando só sobrevive se a run pai espera no passo que a rodou', () => {
    const wf = createWorkflow(db, { name: 'W' })
    const top = (status: WorkflowRunStatus): { run: number; step: number } => {
      const run = createRun(db, { workflow_id: wf.id, origin: 'manual' })
      updateRun(db, run.id, { status: 'rodando' })
      const step = createRunStep(db, { run_id: run.id, node_id: 'n1', node_type: 'membro' })
      if (status !== 'rodando') updateRun(db, run.id, { status })
      return { run: run.id, step: step.id }
    }
    const waitingSub = (parentStep: number): number => {
      const sub = createRun(db, {
        workflow_id: wf.id,
        origin: 'membro',
        parent_step_id: parentStep
      })
      updateRun(db, sub.id, { status: 'rodando' })
      updateRun(db, sub.id, { status: 'aguardando' })
      return sub.id
    }
    const waitsOn = (run: number, step: number): void =>
      saveEngineState(db, run, JSON.stringify({ waiting: { kind: 'passo', step_id: step } }))

    const resumable = top('aguardando')
    waitsOn(resumable.run, resumable.step)
    const kept = waitingSub(resumable.step)
    const elsewhere = top('aguardando')
    waitsOn(elsewhere.run, elsewhere.step + 100)
    const wrongStep = waitingSub(elsewhere.step)
    const running = top('rodando')
    const gone = waitingSub(running.step)
    const { fx } = effects([], false)

    expect(closeInterruptedRuns(db, 'falhou', fx)).toEqual([running.run, wrongStep, gone])

    expect(status(kept)).toBe('aguardando')
    expect(status(resumable.run)).toBe('aguardando')
    expect(getRun(db, gone)).toMatchObject({ status: 'falhou', error: PARENT_GONE })
    expect(status(wrongStep)).toBe('falhou')
  })

  it('abertura: a run interrompida falha, a cadeia para e a tarefa vai para aguardando com histórico', () => {
    const team = teamWith('Dev', [
      { name: 'Spec', mode: 'cadeia' },
      { name: 'Build', mode: 'cadeia' }
    ])
    const runs = assignTeam(db, taskId, null, team).runs
    updateRun(db, runs[0].id, { status: 'rodando' })
    const { fx, calls } = effects([
      { id: taskId, name: 'Revisar contrato', status: 'executando', team_id: team }
    ])

    expect(closeInterruptedRuns(db, 'falhou', fx)).toEqual([runs[0].id])

    expect(getRun(db, runs[0].id)).toMatchObject({ status: 'falhou', error: APP_CLOSED })
    expect(getRun(db, runs[1].id)).toMatchObject({ status: 'cancelada', error: CHAIN_BROKEN })
    expect(calls.status).toEqual([[taskId, 'aguardando']])
    expect(calls.history).toHaveLength(1)
    expect(calls.history[0][1]).toMatch(/workflow "Spec" \(1\/2\): falhou — O app fechou/)
    expect(calls.history[0][1]).toContain('Cadeia interrompida: 1 execução cancelada.')
    expect(calls.notified).toBe(1)
  })

  it('saída: cancela a run em curso e a pausada, a fila sobrevive e ninguém é avisado', () => {
    const team = teamWith('Dev', [{ name: 'Spec' }])
    const other = teamWith('Ops', [{ name: 'Deploy' }])
    const [running] = assignTeam(db, 1, null, team).runs
    const [paused] = assignTeam(db, 2, null, other).runs
    db.prepare("INSERT INTO tasks (name) VALUES ('Terceira')").run()
    const [queued] = assignTeam(db, 3, null, team).runs
    updateRun(db, running.id, { status: 'rodando' })
    updateRun(db, paused.id, { status: 'rodando' })
    updateRun(db, paused.id, { status: 'pausada', pause_reason: 'laço' })
    const { fx, calls } = effects(
      [
        { id: 1, name: 'Revisar contrato', status: 'executando', team_id: team },
        { id: 2, name: 'Outra', status: 'aguardando', team_id: other },
        { id: 3, name: 'Terceira', status: 'inbox', team_id: team }
      ],
      false
    )

    expect(closeInterruptedRuns(db, 'cancelada', fx)).toEqual([running.id, paused.id])

    expect(status(queued.id)).toBe('fila')
    expect(getRun(db, running.id)).toMatchObject({ status: 'cancelada', error: APP_CLOSED })
    expect(calls.status).toEqual([
      [1, 'proximas'],
      [2, 'proximas']
    ])
    expect(calls.history.map(([id, text]) => [id, /: cancelada · /.test(text)])).toEqual([
      [1, true],
      [2, true]
    ])
    expect(calls.notified).toBe(0)
  })
})

describe('fila do time', () => {
  it('lista as runs ativas do time em ordem, com a task e o membro do passo mais fundo', () => {
    const team = teamWith('Jacto', [{ name: 'A1' }, { name: 'A2' }])
    const lead = createMember(db, { team_id: team, role: 'Líder' })
    const dev = createMember(db, { team_id: team, role: 'Dev' })
    const runs = assignTeam(db, taskId, null, team).runs
    updateRun(db, runs[0].id, { status: 'rodando' })
    createRunStep(db, { run_id: runs[0].id, node_type: 'membro', member_id: lead.id })
    createRunStep(db, {
      run_id: runs[0].id,
      node_type: 'delegacao',
      member_id: dev.id,
      delegated_by_member_id: lead.id,
      depth: 1
    })
    assignTeam(db, 2, null, team)

    const queue = teamQueue(db, team)

    expect(queue.map((r) => [r.task_name, r.status])).toEqual([
      ['Revisar contrato', 'rodando'],
      ['Revisar contrato', 'fila'],
      ['Outra', 'fila'],
      ['Outra', 'fila']
    ])
    expect(queue[0]).toMatchObject({
      current_member_id: dev.id,
      current_delegated_by_member_id: lead.id,
      current_depth: 1
    })
    expect(queue[1]).toMatchObject({ current_member_id: null, current_depth: null })
    expect(teamQueueCounts(db)).toEqual([
      { team_id: team, team_name: 'Jacto', working_tasks: 1, waiting_tasks: 1 }
    ])
  })

  it('enviar de novo cria outro recebimento, que passa a ser o da task', () => {
    const team = teamWith('Jacto', [{ name: 'A1' }])
    const first = assignTeam(db, taskId, null, team).runs
    updateRun(db, first[0].id, { status: 'rodando' })
    updateRun(db, first[0].id, { status: 'ok' })

    const again = resendIntake(db, taskId, team)

    expect(again[0].intake_id).not.toBe(first[0].intake_id)
    expect(taskTeamState(db, taskId)?.intake.map((r) => r.id)).toEqual([again[0].id])
  })

  it('enviar de novo com o recebimento na fila ou rodando é recusado', () => {
    const team = teamWith('Jacto', [{ name: 'A1' }])
    const first = assignTeam(db, taskId, null, team).runs
    expect(() => resendIntake(db, taskId, team)).toThrow(INTAKE_IN_PROGRESS)
    updateRun(db, first[0].id, { status: 'rodando' })
    expect(() => resendIntake(db, taskId, team)).toThrow(INTAKE_IN_PROGRESS)
    expect(taskTeamState(db, taskId)?.intake.map((r) => r.id)).toEqual([first[0].id])
    updateRun(db, first[0].id, { status: 'falhou' })
    expect(resendIntake(db, taskId, team)).toHaveLength(1)
  })

  it('cancelar a fila sem run em curso fecha o recebimento: tarefa em Próximas e aviso', () => {
    const team = teamWith('Jacto', [
      { name: 'A1', mode: 'isolado' },
      { name: 'A2', mode: 'isolado' },
      { name: 'A3', mode: 'isolado' }
    ])
    const runs = assignTeam(db, taskId, null, team).runs
    updateRun(db, runs[0].id, { status: 'rodando' })
    updateRun(db, runs[0].id, { status: 'ok' })
    const { fx, calls } = effects([
      { id: taskId, name: 'Revisar contrato', status: 'executando', team_id: team }
    ])
    followIntake(db, runs[0].id, fx)
    expect(calls.status).toEqual([])

    const ids = cancelQueuedRuns(
      db,
      queuedRunIds(db, { team_id: team, task_id: taskId }),
      QUEUE_CANCELLED
    )
    followQueueCancel(db, ids, fx)

    expect(ids).toEqual([runs[1].id, runs[2].id])
    expect(calls.status).toEqual([[taskId, 'proximas']])
    expect(calls.notified).toBe(1)
    expect(calls.history).toHaveLength(2)
  })

  it('cancelar a fila com dois recebimentos ativos na tarefa avisa uma vez', () => {
    const team = teamWith('Jacto', [
      { name: 'A1', mode: 'isolado' },
      { name: 'A2', mode: 'isolado' }
    ])
    const first = assignTeam(db, taskId, null, team).runs
    updateRun(db, first[0].id, { status: 'rodando' })
    updateRun(db, first[0].id, { status: 'ok' })
    const setStatus = db.prepare('UPDATE workflow_runs SET status = ? WHERE id = ?')
    setStatus.run('ok', first[1].id)
    resendIntake(db, taskId, team)
    setStatus.run('fila', first[1].id)
    const { fx, calls } = effects([
      { id: taskId, name: 'Revisar contrato', status: 'executando', team_id: team }
    ])

    const ids = cancelQueuedRuns(
      db,
      queuedRunIds(db, { team_id: team, task_id: taskId }),
      QUEUE_CANCELLED
    )
    followQueueCancel(db, ids, fx)

    expect(ids).toHaveLength(3)
    expect(calls.notified).toBe(1)
  })

  it('cancelar a fila com run em curso deixa a tarefa como está', () => {
    const team = teamWith('Jacto', [
      { name: 'A1', mode: 'isolado' },
      { name: 'A2', mode: 'isolado' }
    ])
    const runs = assignTeam(db, taskId, null, team).runs
    updateRun(db, runs[0].id, { status: 'rodando' })
    const { fx, calls } = effects([
      { id: taskId, name: 'Revisar contrato', status: 'executando', team_id: team }
    ])

    followQueueCancel(db, cancelQueuedRuns(db, [runs[1].id], QUEUE_CANCELLED), fx)

    expect(calls.status).toEqual([])
    expect(calls.notified).toBe(0)
  })
})

describe('textos do histórico', () => {
  it('fim da run com posição, custo, link e cadeia interrompida', () => {
    const text = runEndSummary(
      { ...run(9, 2, 'cadeia', 'falhou'), error: 'Sem saída', cost_usd: 0.125 },
      'Jacto',
      3,
      1
    )
    expect(text).toBe(
      'Time Jacto, workflow "W2" (2/3): falhou — Sem saída · US$ 0.13 · /workflows/runs/9. Cadeia interrompida: 1 execução cancelada.'
    )
  })
})

describe('selo do time na listagem', () => {
  it('traz o time e as runs do recebimento mais recente, e nada para task sem time', () => {
    const team = teamWith('Jacto', [{ name: 'Planejar' }, { name: 'Revisar' }])
    const first = assignTeam(db, taskId, null, team).runs
    updateRun(db, first[0].id, { status: 'rodando' })
    updateRun(db, first[0].id, { status: 'ok' })
    updateRun(db, first[1].id, { status: 'rodando' })
    const member = createMember(db, { team_id: team, role: 'Revisora' })
    createRunStep(db, { run_id: first[1].id, node_type: 'membro', member_id: member.id })

    const badges = taskTeamBadges(db, [taskId, 2])

    expect(badges.get(taskId)).toEqual({
      name: 'Jacto',
      color: null,
      intake: [
        { status: 'ok', intake_position: 1, workflow_name: 'Planejar', member_role: null },
        { status: 'rodando', intake_position: 2, workflow_name: 'Revisar', member_role: 'Revisora' }
      ]
    })
    expect(badges.has(2)).toBe(false)
  })

  it('time sem entrada dá selo sem runs', () => {
    const team = teamWith('Vazio', [])
    assignTeam(db, taskId, null, team)

    expect(taskTeamBadges(db, [taskId]).get(taskId)).toMatchObject({ name: 'Vazio', intake: [] })
    expect(taskTeamBadges(db, []).size).toBe(0)
  })
})
