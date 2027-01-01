import { describe, expect, it } from 'vitest'
import {
  canDelegateBelow,
  crossedBudgetWarning,
  delegationRefusal,
  DELIVER_WHAT_YOU_HAVE,
  findReport,
  subRunRefusal,
  type DelegationUsage,
  type ReportMember
} from './delegationRules'

// 1 líder → 2 arquiteto → 3 engenheiro; 1 → 4 revisor
const members: ReportMember[] = [
  { id: 1, team_id: 9, reports_to_member_id: null, role: 'Líder' },
  { id: 2, team_id: 9, reports_to_member_id: 1, role: 'Arquiteto' },
  { id: 3, team_id: 9, reports_to_member_id: 2, role: 'Engenheiro' },
  { id: 4, team_id: 9, reports_to_member_id: 1, role: 'Revisor' }
]
const limits = { max_delegation_depth: 3, max_delegations_per_run: 10 }
const usage = (extra: Partial<DelegationUsage> = {}): DelegationUsage => ({
  depth: 0,
  delegations: 0,
  remainingUsd: 1,
  ...extra
})

describe('findReport', () => {
  it('acha o subordinado direto por id, id em texto ou cargo sem caixa', () => {
    expect(findReport(members, 1, 2)?.id).toBe(2)
    expect(findReport(members, 1, '4')?.id).toBe(4)
    expect(findReport(members, 1, ' revisor ')?.id).toBe(4)
  })

  it('não acha o neto nem o chefe', () => {
    expect(findReport(members, 1, 3)).toBeUndefined()
    expect(findReport(members, 2, 'Líder')).toBeUndefined()
  })
})

describe('delegationRefusal', () => {
  it('deixa delegar ao subordinado direto dentro dos limites', () => {
    expect(delegationRefusal(members, 1, 'Arquiteto', limits, usage())).toBeNull()
    expect(
      delegationRefusal(members, 2, 3, limits, usage({ depth: 2, remainingUsd: null }))
    ).toBeNull()
  })

  it('toda recusa termina com a frase de entregar com o que tem', () => {
    const reason = delegationRefusal(members, 1, 3, limits, usage())
    expect(reason).toContain('não é subordinado direto')
    expect(reason).toContain('Arquiteto (membro 2), Revisor (membro 4)')
    expect(reason?.endsWith(DELIVER_WHAT_YOU_HAVE)).toBe(true)
  })

  it('recusa quem não é membro e quem não tem subordinados', () => {
    expect(delegationRefusal(members, null, 2, limits, usage())).toContain('Só um membro')
    expect(delegationRefusal(members, 3, 1, limits, usage())).toContain('não tem subordinados')
  })

  it('recusa o passo que rodou sem a tool', () => {
    expect(delegationRefusal(members, 1, 2, limits, usage({ blocked: true }))).toContain(
      'sem delegação'
    )
  })

  it('recusa na profundidade máxima', () => {
    expect(delegationRefusal(members, 2, 3, limits, usage({ depth: 3 }))).toContain('3 saltos')
  })

  it('recusa quando a run já usou as delegações (todos os níveis e voltas)', () => {
    expect(delegationRefusal(members, 1, 2, limits, usage({ delegations: 10 }))).toContain(
      'limite de delegações (10)'
    )
  })

  it('recusa sem gasto restante', () => {
    expect(delegationRefusal(members, 1, 2, limits, usage({ remainingUsd: 0 }))).toContain(
      'teto de gasto'
    )
  })

  it('aceita dois membros diferentes ao mesmo tempo; recusa o mesmo membro e o terceiro', () => {
    const refusal = (waitingFor: (number | null)[]): string | null =>
      delegationRefusal(members, 1, 2, limits, usage({ waitingFor }))
    expect(refusal([99])).toBeNull()
    expect(refusal([2])).toContain('ainda está trabalhando')
    expect(refusal([98, 99])).toContain('No máximo 2 membros')
    expect(refusal([null])).toContain('chamada anterior')
  })
})

describe('subRunRefusal', () => {
  it('sub-execução não corre junto com outra espera', () => {
    expect(subRunRefusal([5], 5, limits, usage({ waitingFor: [2] }))).toContain('chamada anterior')
  })

  it('só os workflows da lista do membro', () => {
    expect(subRunRefusal([5, 6], 6, limits, usage())).toBeNull()
    expect(subRunRefusal([5], 6, limits, usage())).toContain('Seus workflows: 5')
    expect(subRunRefusal([], 6, limits, usage())).toContain('não tem workflows')
    expect(subRunRefusal(null, 6, limits, usage())).toContain('Só um membro')
  })

  it('conta na profundidade, no gasto e no número de delegações da árvore', () => {
    expect(subRunRefusal([6], 6, limits, usage({ depth: 3 }))).toContain('saltos')
    expect(subRunRefusal([6], 6, limits, usage({ remainingUsd: -0.1 }))).toContain('teto')
    expect(subRunRefusal([6], 6, limits, usage({ delegations: 10 }))).toContain(
      'limite de delegações'
    )
  })
})

describe('canDelegateBelow', () => {
  it('o último nível roda sem a tool', () => {
    expect(canDelegateBelow(2, limits)).toBe(true)
    expect(canDelegateBelow(3, limits)).toBe(false)
  })
})

describe('crossedBudgetWarning', () => {
  it('avisa só na passagem dos 80%', () => {
    expect(crossedBudgetWarning(5, 3.9, 4)).toBe(true)
    expect(crossedBudgetWarning(5, 4, 4.5)).toBe(false)
    expect(crossedBudgetWarning(5, 1, 2)).toBe(false)
    expect(crossedBudgetWarning(null, 0, 100)).toBe(false)
  })
})
