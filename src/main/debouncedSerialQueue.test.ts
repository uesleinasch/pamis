import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDebouncedSerialQueue, createKeyedSerial } from './debouncedSerialQueue'
import { drainSyncs } from './syncDrain'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createDebouncedSerialQueue', () => {
  it('agrupa agendamentos da mesma chave e roda só o último', async () => {
    const queue = createDebouncedSerialQueue(100)
    const calls: string[] = []
    queue.schedule('p:1', async () => void calls.push('a'))
    queue.schedule('p:1', async () => void calls.push('b'))
    queue.schedule('p:2', async () => void calls.push('c'))
    await vi.advanceTimersByTimeAsync(99)
    expect(calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toEqual(['b', 'c'])
  })

  it('roda um por vez, na ordem, mesmo com erro no meio', async () => {
    const queue = createDebouncedSerialQueue(0)
    const log: string[] = []
    const slow = (name: string, ms: number) => async (): Promise<void> => {
      log.push(`${name}:start`)
      await new Promise((r) => setTimeout(r, ms))
      log.push(`${name}:end`)
    }
    const first = queue.now('a', slow('a', 50))
    const failing = queue.now('b', async () => {
      throw new Error('falhou')
    })
    const third = queue.now('c', slow('c', 10))
    await vi.advanceTimersByTimeAsync(100)
    await first
    await expect(failing).rejects.toThrow('falhou')
    await third
    expect(log).toEqual(['a:start', 'a:end', 'c:start', 'c:end'])
  })

  it('now cancela o agendado da mesma chave', async () => {
    const queue = createDebouncedSerialQueue(100)
    const calls: string[] = []
    queue.schedule('p:1', async () => void calls.push('agendado'))
    await queue.now('p:1', async () => void calls.push('agora'))
    await vi.advanceTimersByTimeAsync(200)
    expect(calls).toEqual(['agora'])
  })

  it('flush roda já o que esperava o atraso, e a saída consegue esperar por ele', async () => {
    const queue = createDebouncedSerialQueue(10_000)
    const calls: string[] = []
    queue.schedule('p:1', async () => void calls.push('p1'))
    queue.schedule('p:2', async () => void calls.push('p2'))
    queue.flush()
    const drained = drainSyncs(1_000)
    await vi.advanceTimersByTimeAsync(0)
    expect(await drained).toBe(true)
    expect(calls).toEqual(['p1', 'p2'])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(calls).toEqual(['p1', 'p2'])
  })
})

describe('createKeyedSerial', () => {
  it('roda a mesma chave em ordem, mesmo com erro, e chaves diferentes em paralelo', async () => {
    const serial = createKeyedSerial<number>()
    const log: string[] = []
    const job =
      (name: string, ms: number, fail = false) =>
      async (): Promise<string> => {
        log.push(`${name}:start`)
        await new Promise((r) => setTimeout(r, ms))
        log.push(`${name}:end`)
        if (fail) throw new Error(name)
        return name
      }
    const a1 = serial(1, job('a1', 50, true))
    const a2 = serial(1, job('a2', 10))
    const b1 = serial(2, job('b1', 10))
    await vi.advanceTimersByTimeAsync(100)

    await expect(a1).rejects.toThrow('a1')
    await expect(a2).resolves.toBe('a2')
    await expect(b1).resolves.toBe('b1')
    expect(log).toEqual(['a1:start', 'b1:start', 'b1:end', 'a1:end', 'a2:start', 'a2:end'])
  })
})
