import { describe, expect, it } from 'vitest'
import { drainSyncs, pendingSyncs, trackSync } from './syncDrain'

const later = (ms: number, fail = false): Promise<void> =>
  new Promise((done, reject) => setTimeout(() => (fail ? reject(new Error('x')) : done()), ms))

describe('drainSyncs', () => {
  it('espera os envios em andamento, inclusive os que falham', async () => {
    trackSync(later(20)).catch(() => undefined)
    trackSync(later(10, true)).catch(() => undefined)
    expect(pendingSyncs()).toBe(2)
    expect(await drainSyncs(1_000)).toBe(true)
    expect(pendingSyncs()).toBe(0)
  })

  it('espera o envio que outro enfileira ao terminar', async () => {
    let second = false
    trackSync(
      later(10).then(() => {
        trackSync(later(10).then(() => (second = true)))
      })
    )
    expect(await drainSyncs(1_000)).toBe(true)
    expect(second).toBe(true)
  })

  it('desiste no teto e diz que sobrou envio', async () => {
    const slow = trackSync(later(200))
    const began = Date.now()
    expect(await drainSyncs(30)).toBe(false)
    expect(Date.now() - began).toBeLessThan(150)
    await slow
  })

  it('sem nada em andamento resolve na hora', async () => {
    expect(await drainSyncs(0)).toBe(true)
  })
})
