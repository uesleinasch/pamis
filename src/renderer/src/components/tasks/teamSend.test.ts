import { describe, expect, it } from 'vitest'
import { planTeamSend, teamSendSummary } from './teamSend'

const task = (
  id: number,
  team_id: number | null,
  is_blocked = false
): { id: number; team_id: number | null; is_blocked: boolean } => ({
  id,
  team_id,
  is_blocked
})

describe('planTeamSend', () => {
  it('separa as que já estão no time, as que trocam e as bloqueadas', () => {
    const plan = planTeamSend([task(1, null), task(2, 5), task(3, 7), task(4, null, true)], 5)
    expect(plan.same.map((t) => t.id)).toEqual([2])
    expect(plan.fresh.map((t) => t.id)).toEqual([1, 3])
    expect(plan.moving.map((t) => t.id)).toEqual([3])
    expect(plan.blocked.map((t) => t.id)).toEqual([4])
  })

  it('sem time escolhido não envia nada', () => {
    expect(planTeamSend([task(1, null)], null).fresh).toEqual([])
  })
})

describe('teamSendSummary', () => {
  it('conta as enviadas e avisa as bloqueadas', () => {
    expect(teamSendSummary('Jacto', 2, [9], true)).toEqual({
      success: '2 tarefas enviadas ao time Jacto. Cada uma entra na fila, uma depois da outra.',
      warning:
        '1 tarefa bloqueada ficou de fora (#9): conclua as dependências antes de enviar ao time.'
    })
  })

  it('time sem entrada só marca, e nada muda quando todas já estavam lá', () => {
    expect(teamSendSummary('Jacto', 1, [], false).success).toContain('ficam só marcadas')
    expect(teamSendSummary('Jacto', 0, [], true)).toEqual({
      success: 'Nada mudou: as tarefas já estavam no time Jacto.',
      warning: null
    })
    expect(teamSendSummary('Jacto', 0, [3, 4], true).success).toBeNull()
  })
})
