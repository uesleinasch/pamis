import { describe, expect, it } from 'vitest'
import type { FeedItem } from '@shared/types'
import {
  feedAnswerText,
  feedAnsweredAt,
  feedContext,
  feedDayLabel,
  feedDeleteConfirm,
  feedDeleteResult,
  feedGroups,
  feedMoment,
  feedOriginText,
  feedRoute,
  feedStateParam,
  feedTarget,
  feedTime
} from './feedView'

const sql = (d: Date): string => d.toISOString().slice(0, 19).replace('T', ' ')

function item(patch: Partial<FeedItem>): FeedItem {
  return {
    id: 1,
    origin: 'workflow',
    sub_origin: null,
    kind: 'informativo',
    tone: null,
    title: 'Item',
    body: '',
    state: 'nao_lido',
    ask_state: null,
    answer: null,
    expires_at: null,
    expired_reason: null,
    permission_tool: null,
    permission_input: null,
    permission_rule: null,
    task_id: null,
    task_name: null,
    workflow_id: null,
    workflow_name: null,
    run_id: null,
    step_id: null,
    node_id: null,
    step_label: null,
    team_id: null,
    team_name: null,
    team_color: null,
    member_id: null,
    member_role: null,
    member_iterative: false,
    route: null,
    created_at: sql(new Date(2026, 10, 16, 16, 18)),
    read_at: null,
    answered_at: null,
    ...patch
  }
}

const now = new Date(2026, 10, 16, 18, 0)

describe('feedView', () => {
  it('mostra a hora local de created_at, gravado em UTC', () => {
    expect(feedTime(item({}))).toBe('16:18')
  })

  it('leva ao destino gravado, senão à execução, tarefa, time ou workflow', () => {
    expect(feedRoute(item({ route: '/project/3', run_id: 9 }))).toBe('/project/3')
    expect(feedRoute(item({ run_id: 9, task_id: 4 }))).toBe('/workflows/runs/9')
    expect(feedRoute(item({ task_id: 4, team_id: 2 }))).toBe('/task/4')
    expect(feedRoute(item({ team_id: 2, workflow_id: 7 }))).toBe('/teams/2')
    expect(feedRoute(item({ workflow_id: 7 }))).toBe('/workflows/7')
    expect(feedRoute(item({}))).toBeNull()
  })

  it('monta origem e contexto só com o que existe', () => {
    expect(feedOriginText(item({ origin: 'integracao', sub_origin: 'Jira' }))).toBe(
      'Integrações · Jira'
    )
    expect(feedOriginText(item({ kind: 'permissao' }))).toBe('Workflow · permissão')
    expect(
      feedContext(
        item({
          workflow_name: 'Revisar PR',
          run_id: 67,
          step_label: 'Executor',
          member_role: 'Designer',
          team_name: 'Jacto',
          task_id: 698
        })
      )
    ).toBe('Revisar PR · Execução #67 · Passo Executor · Designer · Jacto · Tarefa #698')
    expect(feedContext(item({ team_name: 'Jacto' }))).toBe('Time Jacto')
    expect(feedContext(item({}))).toBe('')
  })

  it('traduz a resposta das escolhas e mantém o texto', () => {
    expect(feedAnswerText(item({ kind: 'confirmar', answer: 'sim' }))).toBe('Confirmado')
    expect(feedAnswerText(item({ kind: 'permissao', answer: 'sempre' }))).toBe('Permitido')
    expect(feedAnswerText(item({ kind: 'texto', answer: 'sim' }))).toBe('sim')
  })

  it('mostra só a hora da resposta de hoje e dia e hora das outras', () => {
    const today = sql(new Date(2026, 10, 16, 9, 5))
    const before = sql(new Date(2026, 10, 14, 9, 12))
    expect(feedAnsweredAt(item({ answered_at: today }), now)).toBe('09:05')
    expect(feedAnsweredAt(item({ answered_at: before }), now)).toBe('14/11 09:12')
  })

  it('diz o momento como hoje, ontem ou dia/mês, com a hora', () => {
    const at = (d: Date): { day: string; time: string } => feedMoment(sql(d), now)
    expect(at(new Date(2026, 10, 16, 9, 5))).toEqual({ day: 'hoje', time: '09:05' })
    expect(at(new Date(2026, 10, 15, 23, 59))).toEqual({ day: 'ontem', time: '23:59' })
    expect(at(new Date(2026, 10, 14, 9, 12))).toEqual({ day: '14/11', time: '09:12' })
  })

  it('nomeia o dia como Hoje, Ontem ou por extenso', () => {
    expect(feedDayLabel(new Date(2026, 10, 16, 0, 1), now)).toBe('Hoje')
    expect(feedDayLabel(new Date(2026, 10, 15, 23, 59), now)).toBe('Ontem')
    expect(feedDayLabel(new Date(2026, 10, 13, 10), now)).toMatch(/^Sexta-feira, 13 de novembro$/)
  })

  it('agrupa por dia, do mais novo, com as perguntas esperando no topo', () => {
    const at = (d: number, h: number): string => sql(new Date(2026, 10, d, h))
    const list = [
      item({ id: 1, created_at: at(15, 10) }),
      item({ id: 2, created_at: at(16, 9), kind: 'confirmar', ask_state: 'aguardando' }),
      item({ id: 3, created_at: at(16, 12) }),
      item({ id: 4, created_at: at(13, 8), kind: 'texto', ask_state: 'aguardando' })
    ]
    const groups = feedGroups(list, true, now)
    expect(groups.map((g) => [g.label, g.items.map((i) => i.id)])).toEqual([
      ['Precisam de você', [2, 4]],
      ['Hoje', [3]],
      ['Ontem', [1]]
    ])
    expect(feedGroups(list, false, now).map((g) => g.items.map((i) => i.id))).toEqual([
      [3, 2],
      [1],
      [4]
    ])
  })
})

describe('feedTarget', () => {
  it('nomeia o destino pela rota', () => {
    expect(feedTarget(item({ run_id: 66, task_id: 3 }))).toEqual({
      route: '/workflows/runs/66',
      kind: 'run',
      label: 'Abrir execução #66'
    })
    expect(feedTarget(item({ task_id: 698 }))?.label).toBe('Abrir tarefa #698')
    expect(feedTarget(item({ team_id: 2 }))?.kind).toBe('team')
    expect(feedTarget(item({ workflow_id: 9 }))?.label).toBe('Abrir workflow')
    expect(feedTarget(item({ route: '/settings?section=jira' }))?.label).toBe('Abrir Configurações')
    expect(feedTarget(item({ route: '/calendar' }))?.kind).toBe('other')
    expect(feedTarget(item({}))).toBeNull()
  })
})

describe('feedStateParam', () => {
  it('aceita só estados do Feed', () => {
    expect(feedStateParam('aguardando')).toBe('aguardando')
    expect(feedStateParam('nao_lido')).toBe('nao_lido')
    expect(feedStateParam('qualquer')).toBeNull()
    expect(feedStateParam(null)).toBeNull()
  })
})

describe('feedDeleteConfirm e feedDeleteResult', () => {
  it('um item, vários e o lote com perguntas de execução que ficam', () => {
    expect(feedDeleteConfirm(1, 1)).toEqual({
      title: 'Apagar este item do Feed?',
      content: 'O item some do Feed de vez. Não dá para desfazer.'
    })
    expect(feedDeleteConfirm(3, 3).title).toBe('Apagar 3 itens do Feed?')
    expect(feedDeleteConfirm(3, 1)).toEqual({
      title: 'Apagar 1 item do Feed?',
      content:
        'O item some do Feed de vez. Não dá para desfazer. 2 perguntas esperando resposta ficam no Feed: responda ou cancele a execução.'
    })
  })

  it('avisa o que ficou quando o main apagou menos', () => {
    expect(feedDeleteResult(1, 1)).toEqual({ type: 'success', text: 'Item apagado.' })
    expect(feedDeleteResult(2, 2)).toEqual({ type: 'success', text: '2 itens apagados.' })
    expect(feedDeleteResult(3, 2)).toEqual({
      type: 'warning',
      text: '2 itens apagados. 1 pergunta esperando resposta ficou: responda ou cancele a execução.'
    })
  })
})
