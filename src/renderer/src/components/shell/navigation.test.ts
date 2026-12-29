import { describe, expect, it } from 'vitest'
import type { WeeklyReview } from '@shared/types'
import { emptyReviewCounters } from '@shared/reviewSteps'
import { NAV_FOOTER, NAV_GROUPS, isWeeklyReviewOverdue, navKeyFor, screenTitle } from './navigation'

const review = (completed_at?: string): WeeklyReview => ({
  id: 1,
  started_at: '2026-11-01T10:00:00.000Z',
  completed_at,
  inbox_cleared: true,
  steps: {},
  current_step: null,
  step_total: 10,
  counters: emptyReviewCounters(),
  captured: [],
  start_health: null
})

describe('navegação', () => {
  it('tem os grupos do guia e o rodapé', () => {
    expect(NAV_GROUPS.map((group) => group.label)).toEqual([
      'Fluxo',
      'Organizar',
      'Conhecimento',
      'Automação'
    ])
    expect(NAV_FOOTER.map((item) => item.route)).toEqual(['/feed', '/archived', '/settings'])
  })

  it('marca o item da lista no detalhe da tarefa e o de projetos no detalhe do projeto', () => {
    expect(navKeyFor('/')).toBe('tasks')
    expect(navKeyFor('/task/42')).toBe('tasks')
    expect(navKeyFor('/project/7')).toBe('projects')
    expect(navKeyFor('/tags')).toBe('labels')
    expect(navKeyFor('/feed')).toBe('feed')
    expect(screenTitle('/feed')).toBe('Feed')
    expect(navKeyFor('/contexts')).toBe('labels')
    expect(navKeyFor('/settings')).toBe('settings')
    expect(navKeyFor('/workflows')).toBe('workflows')
    expect(navKeyFor('/workflows/3')).toBe('workflows')
    expect(navKeyFor('/catalog')).toBe('catalog')
    expect(navKeyFor('/catalog/agents/3')).toBe('catalog')
    expect(navKeyFor('/teams')).toBe('teams')
    expect(navKeyFor('/teams/2')).toBe('teams')
    expect(navKeyFor('/memory')).toBe('memory')
    expect(navKeyFor('/float')).toBeNull()
  })

  it('dá título a cada tela', () => {
    expect(screenTitle('/')).toBe('Tarefas')
    expect(screenTitle('/task/1')).toBe('Tarefa')
    expect(screenTitle('/review')).toBe('Revisão semanal')
    expect(screenTitle('/tags')).toBe('Contextos e tags')
    expect(screenTitle('/workflows/7')).toBe('Workflow')
    expect(screenTitle('/catalog/agents/3')).toBe('Agente')
    expect(screenTitle('/catalog/skills/claude')).toBe('Skill')
    expect(screenTitle('/catalog')).toBe('Agentes e Skills')
    expect(screenTitle('/memory')).toBe('Memória')
    expect(screenTitle('/graph')).toBe('Grafo')
    expect(screenTitle('/contexts')).toBe('Contextos e tags')
    expect(screenTitle('/archived')).toBe('Arquivo')
    expect(screenTitle('/workflows')).toBe('Workflows')
    expect(screenTitle('/teams')).toBe('Times')
    expect(screenTitle('/teams/2')).toBe('Time')
  })
})

describe('revisão semanal atrasada', () => {
  const now = new Date('2026-11-18T12:00:00.000Z')

  it('está atrasada sem nenhuma revisão concluída', () => {
    expect(isWeeklyReviewOverdue([], now)).toBe(true)
    expect(isWeeklyReviewOverdue([review()], now)).toBe(true)
  })

  it('está em dia com revisão concluída nos últimos sete dias', () => {
    expect(isWeeklyReviewOverdue([review('2026-11-13T09:00:00.000Z')], now)).toBe(false)
    expect(isWeeklyReviewOverdue([review('2026-11-13 09:00:00')], now)).toBe(false)
  })

  it('atrasa quando a última concluída passou de sete dias', () => {
    expect(isWeeklyReviewOverdue([review('2026-11-10T09:00:00.000Z')], now)).toBe(true)
  })

  it('conta dias de calendário, como o card de revisão: no 7º dia ainda está em dia', () => {
    expect(isWeeklyReviewOverdue([review('2026-11-11T09:00:00.000Z')], now)).toBe(false)
  })
})
