import { describe, expect, it } from 'vitest'
import { isIdle } from './memory'

const NOW = new Date('2026-12-29T12:00:00Z')
const fact = (patch: Partial<Parameters<typeof isIdle>[0]> = {}): Parameters<typeof isIdle>[0] => ({
  pinned: false,
  updated_at: '2026-09-30 12:00:00',
  last_useful_at: null,
  ...patch
})

describe('isIdle', () => {
  it('completa 90 dias no segundo exato, lendo o banco em UTC', () => {
    expect(isIdle(fact(), NOW)).toBe(true)
    expect(isIdle(fact({ updated_at: '2026-09-30 12:00:01' }), NOW)).toBe(false)
  })

  it('nota útil renova até vencer também; fixado nunca é esquecido', () => {
    expect(isIdle(fact({ last_useful_at: '2026-10-01 00:00:00' }), NOW)).toBe(false)
    expect(isIdle(fact({ last_useful_at: '2026-09-01 00:00:00' }), NOW)).toBe(true)
    expect(
      isIdle(
        fact({ updated_at: '2026-01-01 00:00:00', last_useful_at: '2026-02-01 00:00:00' }),
        NOW
      )
    ).toBe(true)
    expect(isIdle(fact({ pinned: true }), NOW)).toBe(false)
  })
})
