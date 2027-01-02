import { describe, expect, it } from 'vitest'
import {
  entryChain,
  entryOf,
  isFactoryLimits,
  isTeamTab,
  teamDeleteBlockers,
  teamQueueState
} from './teamMeta'

describe('teamMeta', () => {
  it('fila parada vence trabalhando, que vence sem fila', () => {
    expect(teamQueueState({ running_runs: 1, paused_runs: 1, default_model: null })).toBe('parada')
    expect(teamQueueState({ running_runs: 2, paused_runs: 0, default_model: null })).toBe('andando')
    const idle = { running_runs: 0, paused_runs: 0 }
    expect(teamQueueState({ ...idle, default_model: null })).toBe('sem_modelo')
    expect(teamQueueState({ ...idle, default_model: 'claude-sonnet-5-6' })).toBe('vazia')
  })

  it('reconhece os limites de fábrica', () => {
    const factory = { max_delegation_depth: 3, max_delegations_per_run: 10, run_budget_usd: 5 }
    expect(isFactoryLimits(factory)).toBe(true)
    expect(isFactoryLimits({ ...factory, run_budget_usd: 5.5 })).toBe(false)
  })

  it('diz por que o time não sai', () => {
    expect(teamDeleteBlockers(0, 0)).toBeNull()
    expect(teamDeleteBlockers(1, 0)).toBe('1 tarefa está com este time (tire o time delas).')
    expect(teamDeleteBlockers(2, 3)).toBe(
      '2 tarefas estão com este time (tire o time delas); 3 workflows são do time (mova para outro time ou para Global).'
    )
    expect(teamDeleteBlockers(0, 0, 1)).toBe(
      '1 entrega de projeto está aberta (encerre no projeto).'
    )
    expect(teamDeleteBlockers(0, 0, 0, ['Implementar', 'Revisar'])).toBe(
      'ele usa Implementar, Revisar, de outro time (tire o time nas opções do workflow).'
    )
    expect(teamDeleteBlockers(1, 0, 2)).toBe(
      '2 entregas de projeto estão abertas (encerre no projeto); 1 tarefa está com este time (tire o time delas).'
    )
  })

  it('a cadeia de entrada pula os desligados', () => {
    const entry = [
      { workflow_id: 1, workflow_name: 'Triar', mode: 'cadeia' as const, enabled: true },
      { workflow_id: 2, workflow_name: 'Off', mode: 'cadeia' as const, enabled: false },
      { workflow_id: 3, workflow_name: 'Revisar', mode: 'isolado' as const, enabled: true }
    ]
    expect(entryChain({ entry })).toEqual(['Triar', 'Revisar'])
  })

  it('aceita só as abas conhecidas', () => {
    expect(isTeamTab('config')).toBe(true)
    expect(isTeamTab('outra')).toBe(false)
    expect(isTeamTab(null)).toBe(false)
  })

  it('acha o time e a posição de um workflow de entrada ligado', () => {
    const base = { running_runs: 0, paused_runs: 0 } as const
    const team = {
      ...base,
      id: 1,
      entry: [
        { workflow_id: 5, workflow_name: 'Off', mode: 'cadeia' as const, enabled: false },
        { workflow_id: 7, workflow_name: 'Triar', mode: 'isolado' as const, enabled: true }
      ]
    } as unknown as Parameters<typeof entryOf>[0][number]
    expect(entryOf([team], 7)).toMatchObject({ position: 1, mode: 'isolado' })
    expect(entryOf([team], 5)).toBeNull()
    expect(entryOf([team], 9)).toBeNull()
    const second = { ...team, id: 99 }
    expect(entryOf([team, second], 7, 99)?.team.id).toBe(99)
  })
})
