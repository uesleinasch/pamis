import { describe, expect, it } from 'vitest'
import { isTeamConfirmed, markTeamConfirmed } from './teamIntakeConfirm'

const memoryStore = (initial?: string): Pick<Storage, 'getItem' | 'setItem'> => {
  let value = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key, next) => {
      value = next
    }
  }
}

describe('teamIntakeConfirm', () => {
  it('pergunta só na primeira vez por time', () => {
    const store = memoryStore()
    expect(isTeamConfirmed(3, store)).toBe(false)
    markTeamConfirmed(3, store)
    markTeamConfirmed(3, store)
    expect(isTeamConfirmed(3, store)).toBe(true)
    expect(isTeamConfirmed(4, store)).toBe(false)
    expect(store.getItem('')).toBe('[3]')
  })

  it('valor corrompido vale como nenhum time confirmado', () => {
    expect(isTeamConfirmed(1, memoryStore('{nao json'))).toBe(false)
    expect(isTeamConfirmed(1, memoryStore('{"1":true}'))).toBe(false)
    const store = memoryStore('[1, "2", null]')
    expect(isTeamConfirmed(1, store)).toBe(true)
    expect(isTeamConfirmed(2, store)).toBe(false)
  })
})
