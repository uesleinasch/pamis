import { describe, expect, it } from 'vitest'
import { EMPTY_TASK_FILTERS, activeFilterCount, listIntentFromSearch } from './taskFilterState'

describe('contagem de filtros ativos', () => {
  it('zero sem filtro e um por filtro ligado', () => {
    expect(activeFilterCount(EMPTY_TASK_FILTERS)).toBe(0)
    expect(
      activeFilterCount({
        ...EMPTY_TASK_FILTERS,
        category: 'urgente',
        projectId: -1,
        energy: 'alto',
        teamId: 2,
        sort: 'due_date'
      })
    ).toBe(5)
  })
})

describe('listIntentFromSearch', () => {
  it('lê o time, ou sem time, e abre em Todas', () => {
    expect(listIntentFromSearch('?status=all&time=4')).toEqual({
      status: 'all',
      filters: { ...EMPTY_TASK_FILTERS, teamId: 4 }
    })
    expect(listIntentFromSearch('?time=sem')?.filters.teamId).toBe(-1)
    expect(listIntentFromSearch('?time=x')).toBeNull()
  })

  it('lê contexto e tag da query e abre em Todas', () => {
    expect(listIntentFromSearch('?context=3')).toEqual({
      status: 'all',
      filters: { ...EMPTY_TASK_FILTERS, contextId: 3 }
    })
    expect(listIntentFromSearch('?tag=7')?.filters.tagId).toBe(7)
  })

  it('lê status, parada há N dias e ordem pela mais parada', () => {
    expect(listIntentFromSearch('?status=aguardando&parada=7&ordem=parada')).toEqual({
      status: 'aguardando',
      filters: { ...EMPTY_TASK_FILTERS, staleDays: 7, sort: 'status_changed' }
    })
  })

  it('lê a categoria e ignora categoria desconhecida', () => {
    expect(listIntentFromSearch('?categoria=time_leak')).toEqual({
      status: 'all',
      filters: { ...EMPTY_TASK_FILTERS, category: 'time_leak' }
    })
    expect(listIntentFromSearch('?categoria=xyz')).toBeNull()
  })

  it('lê energia e "sem projeto"', () => {
    expect(listIntentFromSearch('?energia=alto')?.filters.energy).toBe('alto')
    expect(listIntentFromSearch('?energia=xyz')).toBeNull()
    expect(listIntentFromSearch('?projeto=sem')?.filters.projectId).toBe(-1)
  })

  it('prazo vencido abre em Todas', () => {
    expect(listIntentFromSearch('?prazo=vencido')).toEqual({
      status: 'all',
      filters: { ...EMPTY_TASK_FILTERS, overdue: true }
    })
  })

  it('ignora query vazia ou inválida', () => {
    expect(listIntentFromSearch('')).toBeNull()
    expect(listIntentFromSearch('?context=abc&tag=-1&status=xyz&parada=0')).toBeNull()
    expect(listIntentFromSearch('?parada=10')).toBeNull()
  })

  it('conta prazo vencido e parada como filtros ativos', () => {
    expect(activeFilterCount({ ...EMPTY_TASK_FILTERS, overdue: true, staleDays: 14 })).toBe(2)
  })
})
