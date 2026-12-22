import { describe, expect, it } from 'vitest'
import type {
  TaskTeamBadge,
  TeamQueueRun,
  WorkflowRunStatus,
  WorkflowRunSummary
} from '@shared/types'
import { CHAIN_BROKEN } from '@shared/teamTree'
import {
  badgeQueue,
  chainNote,
  entrySummary,
  groupIntakes,
  intakeOutcome,
  intakeProgress,
  intakeState,
  latestIntakeByTask,
  moveItem,
  queueView,
  teamQueueIndicator
} from './teamWork'

const run = (
  id: number,
  intake: number | null,
  task: number,
  position: number,
  status: WorkflowRunStatus,
  extra: Partial<WorkflowRunSummary> = {}
): WorkflowRunSummary => ({
  id,
  workflow_id: position,
  workflow_name: `wf${position}`,
  origin: 'time',
  task_id: task,
  team_id: 1,
  intake_id: intake,
  intake_position: position,
  intake_mode: 'cadeia',
  parent_step_id: null,
  input: null,
  output: null,
  status,
  pause_reason: null,
  created_at: '2026-12-05 10:00:00',
  started_at: null,
  ended_at: null,
  error: null,
  cost_usd: 0.5,
  ...extra
})

const s = (...statuses: WorkflowRunStatus[]): { status: WorkflowRunStatus }[] =>
  statuses.map((status) => ({ status }))

describe('intakeState', () => {
  it('pausa vence e para a fila', () => {
    expect(intakeState(s('ok', 'pausada', 'fila'))).toBe('parada')
  })
  it('execução aguardando sua resposta também para a fila', () => {
    expect(intakeState(s('ok', 'aguardando', 'fila'))).toBe('parada')
  })
  it('entre uma execução e a próxima o recebimento continua andando', () => {
    expect(intakeState(s('ok', 'fila'))).toBe('andando')
    expect(intakeState(s('rodando', 'fila'))).toBe('andando')
  })
  it('só na fila é espera', () => {
    expect(intakeState(s('fila', 'fila'))).toBe('espera')
  })
  it('tudo cancelado volta a ser só marcada; o resto terminado é concluída', () => {
    expect(intakeState(s('cancelada', 'cancelada'))).toBe('marcada')
    expect(intakeState(s('falhou', 'cancelada'))).toBe('concluida')
  })
})

describe('groupIntakes e queueView', () => {
  const history = [
    run(1, 1, 10, 1, 'ok'),
    run(2, 1, 10, 2, 'falhou'),
    run(3, 3, 11, 1, 'ok'),
    run(4, 3, 11, 2, 'rodando'),
    run(5, 5, 12, 1, 'fila'),
    run(6, null, 13, 1, 'ok'),
    run(7, 3, 11, 3, 'ok', { parent_step_id: 9 })
  ]
  const queue: TeamQueueRun[] = [
    { ...run(4, 3, 11, 2, 'rodando'), task_name: 'Onze', current_member_id: 2 },
    { ...run(5, 5, 12, 1, 'fila'), task_name: 'Doze', current_member_id: null }
  ]

  it('agrupa por recebimento, ignora run solta e sub-run, e a fila vence o histórico', () => {
    const intakes = groupIntakes(history, queue)
    expect(intakes.map((i) => [i.id, i.task_id, i.state])).toEqual([
      [1, 10, 'concluida'],
      [3, 11, 'andando'],
      [5, 12, 'espera']
    ])
    expect(intakes[1].runs.map((r) => r.id)).toEqual([3, 4])
    expect(intakes[1].runs[1].current_member_id).toBe(2)
  })

  it('separa agora, esperando a vez e recentes', () => {
    const view = queueView(groupIntakes(history, queue))
    expect(view.current?.id).toBe(3)
    expect(view.waiting.map((i) => i.id)).toEqual([5])
    expect(view.recent.map((i) => i.id)).toEqual([1])
    expect(intakeOutcome(view.recent[0])).toBe('falhou')
  })

  it('recebimento cancelado no meio não aparece como concluído', () => {
    const [intake] = groupIntakes([run(1, 1, 10, 1, 'ok'), run(2, 1, 10, 2, 'cancelada')], [])
    expect(intakeOutcome(intake)).toBe('cancelada')
  })

  it('sem nada rodando, o primeiro da fila é o agora', () => {
    const view = queueView(groupIntakes([run(5, 5, 12, 1, 'fila'), run(8, 8, 14, 1, 'fila')], []))
    expect(view.current?.id).toBe(5)
    expect(view.waiting.map((i) => i.id)).toEqual([8])
  })

  it('a tarefa mostra o recebimento mais recente', () => {
    const intakes = groupIntakes([run(1, 1, 10, 1, 'ok'), run(2, 2, 10, 1, 'fila')], [])
    expect(latestIntakeByTask(intakes).get(10)?.id).toBe(2)
  })
})

describe('entrySummary', () => {
  it('descreve o que cada workflow ligado recebe', () => {
    const steps = entrySummary([
      { workflow_id: 1, workflow_name: 'Triagem', mode: 'cadeia', enabled: true },
      { workflow_id: 2, workflow_name: 'Desligado', mode: 'cadeia', enabled: false },
      { workflow_id: 3, workflow_name: 'Lint', mode: 'isolado', enabled: true },
      { workflow_id: 4, workflow_name: 'Plano', mode: 'cadeia', enabled: true }
    ])
    expect(steps.map((x) => x.note)).toEqual([
      'em cadeia: o primeiro recebe só a tarefa',
      'isolado: recebe só a tarefa',
      'em cadeia: recebe a saída de Triagem em {{entrada}}'
    ])
  })
})

describe('moveItem', () => {
  it('move e ignora índices fora da lista', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b'])
  })
})

describe('teamQueueIndicator', () => {
  it('soma tarefas andando e esperando e descreve por time', () => {
    expect(
      teamQueueIndicator([
        { team_id: 1, team_name: 'Jacto', working_tasks: 1, waiting_tasks: 1 },
        { team_id: 2, team_name: 'Docs', working_tasks: 0, waiting_tasks: 2 },
        { team_id: 3, team_name: 'Vazio', working_tasks: 0, waiting_tasks: 0 }
      ])
    ).toEqual({
      count: 4,
      hint: 'Jacto: 1 tarefa em andamento, 1 esperando; Docs: 2 tarefas esperando'
    })
  })
  it('sem nada some', () => {
    expect(teamQueueIndicator([])).toBeNull()
  })
})

describe('chainNote', () => {
  const intake = (runs: WorkflowRunSummary[]): Parameters<typeof chainNote>[0] => ({
    id: runs[0].id,
    task_id: 1,
    runs,
    state: 'concluida'
  })

  it('diz onde a cadeia parou, quem foi cancelado e se o isolado rodou', () => {
    expect(
      chainNote(
        intake([
          run(1, 1, 1, 1, 'ok'),
          run(2, 1, 1, 2, 'falhou'),
          run(3, 1, 1, 3, 'cancelada', { error: CHAIN_BROKEN }),
          run(4, 1, 1, 4, 'ok', { intake_mode: 'isolado' })
        ])
      )
    ).toBe('Cadeia interrompida no 2º: o 3º em cadeia foi cancelado, o isolado rodou.')
  })

  it('junta vários cancelados e não cita isolado que não houve', () => {
    expect(
      chainNote(
        intake([
          run(1, 1, 1, 1, 'cancelada'),
          run(2, 1, 1, 2, 'cancelada', { error: CHAIN_BROKEN }),
          run(3, 1, 1, 3, 'cancelada', { error: CHAIN_BROKEN })
        ])
      )
    ).toBe('Cadeia interrompida no 1º: o 2º e o 3º em cadeia foram cancelados.')
  })

  it('sem cadeia interrompida não há nota', () => {
    expect(chainNote(intake([run(1, 1, 1, 1, 'falhou'), run(2, 1, 1, 2, 'ok')]))).toBeNull()
  })
})

describe('intakeProgress', () => {
  it('diz a posição da run em curso, ou nada quando a fila acabou', () => {
    const [andando] = groupIntakes(
      [run(1, 9, 5, 1, 'ok'), run(2, 9, 5, 2, 'rodando'), run(3, 9, 5, 3, 'fila')],
      []
    )
    expect(intakeProgress(andando)).toBe('2 de 3 · wf2')
    const [espera] = groupIntakes([run(4, 10, 6, 1, 'fila'), run(5, 10, 6, 2, 'fila')], [])
    expect(intakeProgress(espera)).toBe('1 de 2 · wf1')
    const [fim] = groupIntakes([run(6, 11, 7, 1, 'ok'), run(7, 11, 7, 2, 'falhou')], [])
    expect(intakeProgress(fim)).toBeNull()
  })
})

describe('badgeQueue', () => {
  const r = (
    status: WorkflowRunStatus,
    intake_position: number,
    workflow_name = `W${intake_position}`
  ): TaskTeamBadge['intake'][number] => ({
    status,
    intake_position,
    workflow_name
  })

  it('diz a posição e o workflow em curso', () => {
    expect(badgeQueue([r('ok', 1), r('rodando', 2, 'Revisar'), r('fila', 3)])).toEqual({
      state: 'andando',
      detail: '2 de 3 · Revisar'
    })
    expect(badgeQueue([{ ...r('rodando', 1, 'Revisar'), member_role: 'Revisora' }]).detail).toBe(
      '1 de 1 · Revisar · Revisora'
    )
  })

  it('cobre espera, parada, concluída, cancelada e time sem entrada', () => {
    expect(badgeQueue([r('fila', 1), r('fila', 2)]).detail).toBe(
      'Esperando a vez: 2 workflows quando chegar'
    )
    expect(badgeQueue([r('pausada', 1)]).state).toBe('parada')
    expect(badgeQueue([r('ok', 1)]).state).toBe('concluida')
    expect(badgeQueue([r('cancelada', 1)])).toEqual({
      state: 'marcada',
      detail: 'A fila foi cancelada'
    })
    expect(badgeQueue([])).toEqual({
      state: 'marcada',
      detail: 'O time não tem workflow de entrada'
    })
  })
})
