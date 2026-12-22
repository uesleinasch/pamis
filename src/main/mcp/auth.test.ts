import { describe, expect, it } from 'vitest'
import { createStepTokenRegistry, resolveCaller } from './auth'

const USER = 'u'.repeat(64)
const identity = { runId: 7, stepId: 21, memberId: 3, teamId: 2, depth: 0 }

function registry(): ReturnType<typeof createStepTokenRegistry> {
  let n = 0
  return createStepTokenRegistry(() => `passo-${++n}`)
}

describe('resolveCaller', () => {
  it('aceita o token do usuário', () => {
    expect(resolveCaller(`Bearer ${USER}`, USER, registry())).toEqual({ kind: 'user' })
  })

  it('resolve o token do passo para run, passo, membro, time e profundidade', () => {
    const reg = registry()
    const token = reg.issue(identity)
    expect(resolveCaller(`Bearer ${token}`, USER, reg)).toEqual({ kind: 'step', ...identity })
  })

  it('recusa token revogado, desconhecido ou fora do formato Bearer', () => {
    const reg = registry()
    const token = reg.issue(identity)
    reg.revoke(token)
    expect(resolveCaller(`Bearer ${token}`, USER, reg)).toBeNull()
    expect(resolveCaller('Bearer outro', USER, reg)).toBeNull()
    expect(resolveCaller(undefined, USER, reg)).toBeNull()
    expect(resolveCaller(reg.issue(identity), USER, reg)).toBeNull()
  })

  it('cada passo ganha um token próprio', () => {
    const reg = registry()
    const a = reg.issue(identity)
    const b = reg.issue({ ...identity, stepId: 22 })
    expect(a).not.toBe(b)
    expect(reg.resolve(b)?.stepId).toBe(22)
  })
})
