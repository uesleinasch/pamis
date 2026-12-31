import { describe, expect, it } from 'vitest'
import type { ProjectDelivery, ProjectDeliveryPreview, ProjectDeliveryTask } from '@shared/types'
import {
  budgetIsLow,
  cardView,
  deliveredMessage,
  deliveriesNotice,
  deliveryBlock,
  deliveryRoute,
  headerNotice,
  isDeliveryOpen,
  modalView,
  openDeliveryProjects,
  resumeOptions,
  retryStarted,
  spendView,
  stopWarning,
  teamDeliveryLine
} from './projectDelivery'

const task = (
  task_id: number | null,
  result: ProjectDeliveryTask['result'],
  run_id: number | null = null,
  task_name = `Tarefa ${task_id}`
): ProjectDeliveryTask => ({ task_id, task_name, run_id, result })

const delivery = (patch: Partial<ProjectDelivery> = {}): ProjectDelivery => ({
  id: 3,
  project_id: 13,
  project_name: 'Pamis',
  target: { kind: 'workflow', id: 1, name: 'Revisar PR' },
  status: 'ativa',
  pause_kind: null,
  reason: null,
  pending_dirs: [],
  budget_usd: 10,
  cost_usd: 4.37,
  remaining: 4,
  tasks: [task(680, 'ok', 57), task(681, 'ok', 58), task(731, 'andando', 59)],
  created_at: '2026-11-17 14:02:00',
  ended_at: null,
  ...patch
})

const preview = (patch: Partial<ProjectDeliveryPreview> = {}): ProjectDeliveryPreview => ({
  refusal: null,
  tasks: [
    { id: 1, name: 'A' },
    { id: 2, name: 'B' }
  ],
  waiting: [],
  skipped: [],
  workflows: [{ id: 9, name: 'Revisar PR' }],
  full_access_dirs: [],
  ...patch
})

describe('entrega aberta e motivo do botão desabilitado', () => {
  it('aberta é ativa, aguardando ou pausada', () => {
    expect(isDeliveryOpen(null)).toBe(false)
    for (const status of ['ativa', 'aguardando', 'pausada'] as const)
      expect(isDeliveryOpen(delivery({ status }))).toBe(true)
    for (const status of ['concluida', 'encerrada'] as const)
      expect(isDeliveryOpen(delivery({ status }))).toBe(false)
  })

  it('projeto não ativo vem antes da entrega aberta', () => {
    expect(deliveryBlock('someday', true)).toBe(
      'Só dá para entregar projeto ativo. Mude o status para Ativo.'
    )
    expect(deliveryBlock('active', true)).toBe(
      'Este projeto já tem uma entrega aberta. Encerre-a para entregar de novo.'
    )
    expect(deliveryBlock('active', false)).toBeNull()
  })

  it('junta os projetos com entrega aberta', () => {
    const open = openDeliveryProjects([
      delivery({ project_id: 4 }),
      delivery({ project_id: 7, status: 'concluida' })
    ])
    expect([...open]).toEqual([4])
  })
})

describe('modal Entregar projeto', () => {
  it('resume o que entra, espera e fica de fora, sem as partes com zero', () => {
    expect(modalView(preview(), null, false).summary).toBe('2 tarefas entram')
    expect(
      modalView(
        preview({
          tasks: [{ id: 1, name: 'A' }],
          waiting: [{ id: 2, name: 'B', reason: 'bloqueada' }],
          skipped: [{ id: 3, name: 'C', reason: 'ja_entregue' }]
        }),
        null,
        false
      ).summary
    ).toBe('1 tarefa entra · 1 espera ser liberada · 1 fica de fora')
    expect(
      modalView(
        preview({
          tasks: [],
          waiting: [
            { id: 2, name: 'B', reason: 'aguardando' },
            { id: 4, name: 'D', reason: 'executando' }
          ],
          skipped: [
            { id: 3, name: 'C', reason: 'someday' },
            { id: 5, name: 'E', reason: 'recorrente' }
          ]
        }),
        false,
        false
      ).summary
    ).toBe('0 tarefas entram · 2 esperam ser liberadas · 2 ficam de fora')
  })

  it('Planejar antes vem ligado sem tarefa que entre, e a escolha do usuário vence', () => {
    expect(modalView(preview(), null, false).planOn).toBe(false)
    expect(modalView(preview({ tasks: [] }), null, false).planOn).toBe(true)
    expect(modalView(preview({ tasks: [] }), false, false).planOn).toBe(false)
    expect(modalView(preview(), true, false).planOn).toBe(true)
  })

  it('o botão diz o que faz', () => {
    expect(modalView(preview(), null, false).button).toBe('Entregar 2 tarefas')
    expect(modalView(preview({ tasks: [{ id: 1, name: 'A' }] }), null, false).button).toBe(
      'Entregar 1 tarefa'
    )
    expect(modalView(preview(), true, false).button).toBe('Planejar e entregar')
    const many = Array.from({ length: 51 }, (_, i) => ({ id: i + 1, name: `T${i}` }))
    const view = modalView(preview({ tasks: many }), null, false)
    expect(view.button).toBe('Entregar projeto')
    expect(view.overLimit).toBe(true)
    expect(
      modalView(
        preview({ tasks: [], waiting: [{ id: 2, name: 'B', reason: 'bloqueada' }] }),
        false,
        false
      ).button
    ).toBe('Entregar projeto')
  })

  it('nada entra, nada espera e Planejar antes desligado: não entrega', () => {
    const view = modalView(preview({ tasks: [] }), false, false)
    expect(view.nothing).toBe(true)
    expect(view.canSend).toBe(false)
    expect(modalView(preview({ tasks: [] }), null, false).canSend).toBe(true)
    expect(
      modalView(
        preview({ tasks: [], waiting: [{ id: 2, name: 'B', reason: 'bloqueada' }] }),
        false,
        false
      ).canSend
    ).toBe(true)
  })

  it('acesso total exige a caixa marcada', () => {
    const full = preview({ full_access_dirs: ['/repo'] })
    expect(modalView(full, null, false)).toMatchObject({ fullAccess: true, canSend: false })
    expect(modalView(full, null, true).canSend).toBe(true)
    expect(modalView(preview(), null, false)).toMatchObject({ fullAccess: false, canSend: true })
  })

  it('recusa ou prévia ausente não entrega', () => {
    expect(modalView(preview({ refusal: 'O projeto não está ativo.' }), null, true)).toMatchObject({
      refusal: 'O projeto não está ativo.',
      canSend: false,
      button: 'Entregar projeto'
    })
    expect(modalView(null, null, true).canSend).toBe(false)
  })

  it('a mensagem de sucesso cita o destino', () => {
    expect(deliveredMessage({ kind: 'team', name: 'Jacto' })).toBe(
      'Projeto entregue ao time Jacto.'
    )
    expect(deliveredMessage({ kind: 'workflow', name: 'Revisar PR' })).toBe(
      'Projeto entregue ao workflow Revisar PR.'
    )
  })
})

describe('cartão Entrega', () => {
  it('ativa: tarefa da vez, feitas, restantes e a barra pelas tentativas encerradas', () => {
    const view = cardView(delivery(), 'rodando')
    expect(view.current?.task_id).toBe(731)
    expect(view.currentLabel).toBe('Na vez')
    expect(view.runState).toBe('rodando')
    expect(view.done).toBe(2)
    expect(view.percent).toBe(Math.round((2 / 7) * 100))
    expect(view.tried.map((t) => t.task_id)).toEqual([681, 680])
    expect(view.alert).toBeNull()
    expect(view.actions).toEqual(['pausar', 'encerrar'])
  })

  it('sem execução, a tarefa da vez está na fila', () => {
    const view = cardView(delivery({ tasks: [task(713, 'andando')] }), null)
    expect(view.runState).toBe('fila')
  })

  it('execução parada avisa e leva à execução, sem ler o texto do motivo', () => {
    expect(cardView(delivery(), 'aguardando').alert).toEqual({
      kind: 'execucao',
      title: 'A execução #59 espera sua resposta',
      action: 'Responder',
      runId: 59
    })
    expect(cardView(delivery(), 'pausada').alert).toEqual({
      kind: 'execucao',
      title: 'A execução #59 pausou',
      action: 'Resolver',
      runId: 59
    })
  })

  it('aguardando mostra o motivo do back', () => {
    const view = cardView(
      delivery({ status: 'aguardando', reason: 'Esperando a #711.', tasks: [task(680, 'ok', 57)] }),
      null
    )
    expect(view.alert).toEqual({
      kind: 'aguardando',
      title: 'Esperando tarefas',
      text: 'Esperando a #711.'
    })
    expect(view.actions).toEqual(['pausar', 'encerrar'])
  })

  it('pausada por você, com e sem tarefa em curso', () => {
    const paused = delivery({ status: 'pausada', pause_kind: 'usuario' })
    expect(cardView(paused, 'rodando').alert).toEqual({
      kind: 'pausada',
      title: 'Pausada por você',
      text: 'A tarefa em curso termina. A próxima só começa quando você continuar.'
    })
    expect(cardView({ ...paused, tasks: [task(680, 'ok', 57)] }, null).alert).toMatchObject({
      text: 'A próxima tarefa só começa quando você continuar.'
    })
    expect(cardView(paused, 'rodando').actions).toEqual(['continuar', 'encerrar'])
    expect(cardView(paused, 'rodando').stuck).toBeNull()
  })

  it('pausada por falha: o título vem do resultado da última tentativa', () => {
    const failed = delivery({
      status: 'pausada',
      pause_kind: 'falha',
      reason: 'O login expirou.',
      tasks: [task(680, 'ok', 57), task(698, 'falhou', 56)]
    })
    expect(cardView(failed, null).alert).toEqual({
      kind: 'falha',
      title: 'A tarefa #698 falhou',
      text: 'O login expirou.',
      dirsLabel: 'As tarefas rodam nestas pastas:',
      dirs: []
    })
    expect(cardView(failed, null).stuck).toBeNull()
    expect(cardView(failed, null).actions).toEqual(['repetir', 'pular', 'encerrar'])
    const cancelled = { ...failed, tasks: [task(698, 'cancelada', 47)] }
    expect(cardView(cancelled, null).alert).toMatchObject({ title: 'A tarefa #698 foi cancelada' })
    const deleted = { ...failed, tasks: [task(null, 'falhou', 47, 'Sumiu')] }
    expect(cardView(deleted, null).alert).toMatchObject({ title: 'A tarefa “Sumiu” falhou' })
  })

  it('tentar de novo com pasta nova: mostra a falha, as pastas e exige a confirmação', () => {
    const failed = delivery({
      status: 'pausada',
      pause_kind: 'falha',
      reason: 'O login expirou.',
      pending_dirs: ['/repo/wt'],
      tasks: [task(698, 'falhou', 56)]
    })
    const view = cardView(failed, null)
    expect(view.alert).toEqual({
      kind: 'falha',
      title: 'A tarefa #698 falhou',
      text: 'O login expirou.',
      dirsLabel: 'A tarefa roda nesta pasta:',
      dirs: ['/repo/wt']
    })
    expect(view.actions).toEqual(['repetir', 'pular', 'encerrar'])
    expect(view.stuck).toBe('Para tentar de novo, confirme o acesso total.')
    expect(cardView(failed, null, { ack: true }).stuck).toBeNull()
    expect(resumeOptions(failed, null, false)).toBeUndefined()
    expect(resumeOptions(failed, null, true)).toEqual({ confirmed_dirs: ['/repo/wt'] })
    expect(resumeOptions({ ...failed, pending_dirs: [] }, null, true)).toBeUndefined()
  })

  it('a tentativa só começou quando a entrega devolvida não está mais pausada', () => {
    expect(retryStarted(delivery({ status: 'ativa' }))).toBe(true)
    expect(retryStarted(delivery({ status: 'pausada', pause_kind: 'falha' }))).toBe(false)
  })

  it('fechar o app no meio: falha com a tentativa ainda andando não quebra o título', () => {
    const interrupted = delivery({
      status: 'pausada',
      pause_kind: 'falha',
      reason: 'A execução foi interrompida.'
    })
    expect(cardView(interrupted, 'cancelada').alert).toMatchObject({
      kind: 'falha',
      title: 'A tarefa #731 foi cancelada',
      text: 'A execução foi interrompida.'
    })
    expect(cardView({ ...interrupted, tasks: [] }, null).alert).toMatchObject({
      title: 'Entrega pausada'
    })
  })

  it('pausada no teto: Continuar só com teto maior que o gasto ou vazio', () => {
    const capped = delivery({
      status: 'pausada',
      pause_kind: 'teto',
      cost_usd: 10.12,
      reason: 'O gasto chegou no teto.',
      tasks: [task(680, 'ok', 57)]
    })
    expect(cardView(capped, null).alert).toEqual({
      kind: 'pausada',
      title: 'Entrega pausada',
      text: 'O gasto chegou no teto.'
    })
    expect(cardView(capped, null).stuck).toBe(
      'Para continuar, informe um teto maior que US$ 10,12 ou deixe vazio para seguir sem teto.'
    )
    expect(cardView(capped, null, { budget: 10.12 }).stuck).not.toBeNull()
    expect(cardView(capped, null, { budget: 20 }).stuck).toBeNull()
    expect(cardView(capped, null, { budget: null }).stuck).toBeNull()
    expect(cardView(capped, null).showBudget).toBe(true)
    expect(budgetIsLow(capped, 10)).toBe(true)
    expect(budgetIsLow(capped, null)).toBe(false)
    expect(budgetIsLow(delivery(), 1)).toBe(false)
  })

  it('pausada nas 50 tarefas: Continuar segue desabilitado', () => {
    const view = cardView(delivery({ status: 'pausada', pause_kind: 'limite', reason: 'x' }), null)
    expect(view.stuck).toBe(
      'Limite de 50 tarefas atingido. Para seguir, encerre e entregue de novo: as já entregues não rodam outra vez.'
    )
    expect(view.actions).toEqual(['continuar', 'encerrar'])
  })

  it('pausada pela pasta: lista as pastas e exige a confirmação', () => {
    const folder = delivery({
      status: 'pausada',
      pause_kind: 'pasta',
      reason: 'A pasta da #731 não foi confirmada.',
      pending_dirs: ['/repo/wt']
    })
    expect(cardView(folder, null).alert).toEqual({
      kind: 'pasta',
      title: 'Entrega pausada',
      text: 'A pasta da #731 não foi confirmada.',
      dirsLabel: 'A tarefa roda nesta pasta:',
      dirs: ['/repo/wt']
    })
    expect(cardView(folder, null).stuck).toBe('Para continuar, confirme o acesso total.')
    expect(cardView(folder, null, { ack: true }).stuck).toBeNull()
    expect(cardView({ ...folder, pending_dirs: ['/a', '/b'] }, null).alert).toMatchObject({
      dirsLabel: 'As tarefas rodam nestas pastas:'
    })
  })

  it('concluída e encerrada oferecem entregar de novo', () => {
    const done = cardView(delivery({ status: 'concluida', tasks: [task(680, 'ok', 57)] }), null)
    expect(done.actions).toEqual(['entregar'])
    expect(done.note).toBe(
      'O status do projeto não mudou. Confira o resultado e conclua o projeto quando quiser.'
    )
    expect(done.endedLabel).toBe('Concluída em')
    const stopped = cardView(delivery({ status: 'encerrada' }), 'rodando')
    expect(stopped.actions).toEqual(['entregar'])
    expect(stopped.currentLabel).toBe('Terminando')
    expect(stopped.endedLabel).toBe('Encerrada em')
    expect(stopped.alert).toBeNull()
  })

  it('opções de Continuar por tipo de pausa', () => {
    expect(resumeOptions(delivery({ pause_kind: 'usuario' }), 5, true)).toBeUndefined()
  })

  it('projeto fora de Ativo trava continuar e tentar de novo, com o motivo', () => {
    const at = (pause_kind: ProjectDelivery['pause_kind'], active: boolean): string | null =>
      cardView(delivery({ status: 'pausada', pause_kind }), null, {}, active).stuck
    expect(at('projeto', false)).toBe('Para continuar, mude o status do projeto para Ativo.')
    expect(at('falha', false)).toBe('Para tentar de novo, mude o status do projeto para Ativo.')
    expect(at('projeto', true)).toBeNull()
  })

  it('falha com o teto já gasto: pede teto novo antes de tentar de novo', () => {
    const over = delivery({ status: 'pausada', pause_kind: 'falha', budget_usd: 5, cost_usd: 7 })
    const view = cardView(over, null)
    expect(view.showBudget).toBe(true)
    expect(view.stuck).toMatch(/tentar de novo, informe um teto maior/)
    expect(cardView(over, null, { budget: 10 }).stuck).toBeNull()
    expect(resumeOptions(over, 10, false)).toEqual({ budget_usd: 10 })
    expect(
      cardView(
        delivery({ status: 'pausada', pause_kind: 'falha', budget_usd: 5, cost_usd: 1 }),
        null
      ).showBudget
    ).toBe(false)
    expect(resumeOptions(delivery({ pause_kind: 'teto' }), 20, false)).toEqual({ budget_usd: 20 })
    expect(resumeOptions(delivery({ pause_kind: 'teto' }), null, false)).toEqual({
      budget_usd: null
    })
    expect(resumeOptions(delivery({ pause_kind: 'pasta', pending_dirs: ['/a'] }), 5, true)).toEqual(
      { confirmed_dirs: ['/a'] }
    )
  })

  it('gasto com e sem teto, e o alerta a partir de 80%', () => {
    expect(spendView(delivery())).toEqual({
      text: 'US$ 4,37 de US$ 10,00',
      noBudget: false,
      near: false
    })
    expect(spendView(delivery({ cost_usd: 8 }))).toMatchObject({
      text: 'US$ 8,00 de US$ 10,00',
      near: true
    })
    expect(spendView(delivery({ budget_usd: null }))).toEqual({
      text: 'US$ 4,37',
      noBudget: true,
      near: false
    })
  })

  it('aviso de Encerrar diz o que acontece com a tarefa da vez e com as restantes', () => {
    expect(stopWarning(delivery(), 'rodando')).toBe(
      'A execução #59, em andamento, termina e fica no histórico. 4 tarefas restantes ficam no projeto, sem rodar.'
    )
    expect(stopWarning(delivery({ remaining: 1 }), 'fila')).toBe(
      'A tarefa #731 sai da fila. 1 tarefa restante fica no projeto, sem rodar.'
    )
    expect(stopWarning(delivery({ remaining: 0, tasks: [task(680, 'ok', 57)] }), null)).toBe(
      'As tarefas ficam no projeto, como estão.'
    )
  })

  it('aviso do cabeçalho em tela estreita', () => {
    expect(headerNotice(delivery({ status: 'pausada', pause_kind: 'usuario' }), null)).toBe(
      'Entrega pausada'
    )
    expect(headerNotice(delivery(), 'aguardando')).toBe('A entrega espera você')
    expect(headerNotice(delivery(), 'pausada')).toBe('A entrega espera você')
    expect(headerNotice(delivery(), 'rodando')).toBeNull()
    expect(headerNotice(delivery({ status: 'concluida' }), 'pausada')).toBeNull()
    expect(headerNotice(null, null)).toBeNull()
  })
})

describe('time e execução', () => {
  it('linha de Projetos entregues', () => {
    expect(teamDeliveryLine(delivery())).toEqual({
      now: { id: 731, name: 'Tarefa 731' },
      text: null,
      counts: '2 feitas · 4 restantes'
    })
    expect(
      teamDeliveryLine(
        delivery({
          status: 'aguardando',
          reason: 'Esperando a #708.',
          remaining: 1,
          tasks: [task(1, 'ok', 5)]
        })
      )
    ).toEqual({ now: null, text: 'Esperando a #708.', counts: '1 feita · 1 restante' })
    expect(
      teamDeliveryLine(delivery({ status: 'pausada', pause_kind: 'usuario', tasks: [] })).text
    ).toBe('Pausada por você.')
  })

  it('aviso de exclusão com entrega aberta', () => {
    expect(deliveriesNotice(0)).toBeNull()
    expect(deliveriesNotice(1)).toBe('1 entrega de projeto está aberta (encerre no projeto)')
    expect(deliveriesNotice(3)).toBe('3 entregas de projeto estão abertas (encerre no projeto)')
  })

  it('monta a rota do cartão', () => {
    expect(deliveryRoute(9)).toBe('/project/9?entrega=1')
  })
})
