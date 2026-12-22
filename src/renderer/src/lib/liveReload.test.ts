import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createReloader, debounce, LIVE_RELOAD_MS, runEventConcerns } from './liveReload'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = (): Promise<void> => new Promise((r) => setImmediate(r))

describe('debounce', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('junta uma rajada de eventos numa chamada só', () => {
    const fn = vi.fn()
    const d = debounce(fn)
    d.call()
    d.call()
    vi.advanceTimersByTime(LIVE_RELOAD_MS - 1)
    d.call()
    vi.advanceTimersByTime(LIVE_RELOAD_MS - 1)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('cancel descarta a chamada pendente', () => {
    const fn = vi.fn()
    const d = debounce(fn, 50)
    d.call()
    d.cancel()
    vi.advanceTimersByTime(100)
    expect(fn).not.toHaveBeenCalled()
  })
})

describe('createReloader', () => {
  it('descarta a resposta velha que chega depois da nova', async () => {
    const slow = deferred<string>()
    const fast = deferred<string>()
    const loads = [slow, fast]
    const apply = vi.fn()
    const r = createReloader({ load: () => loads.shift()!.promise, apply, fail: vi.fn() })
    r.now()
    r.now()
    fast.resolve('B')
    await flush()
    slow.resolve('A')
    await flush()
    expect(apply.mock.calls).toEqual([['B']])
  })

  it('erro antes de qualquer dado é da primeira carga; depois, de recarga', async () => {
    let next: Promise<string> = Promise.reject(new Error('x'))
    const fail = vi.fn()
    const r = createReloader({ load: () => next, apply: vi.fn(), fail })
    r.now()
    await flush()
    expect(fail).toHaveBeenLastCalledWith(expect.any(Error), true)
    next = Promise.resolve('ok')
    r.now()
    await flush()
    next = Promise.reject(new Error('y'))
    r.now()
    await flush()
    expect(fail).toHaveBeenLastCalledWith(expect.any(Error), false)
    expect(fail).toHaveBeenCalledTimes(2)
  })

  it('erro síncrono do load vira falha, sem estourar', async () => {
    const fail = vi.fn()
    const r = createReloader<string>({
      load: () => {
        throw new Error('sync')
      },
      apply: vi.fn(),
      fail
    })
    expect(() => r.now()).not.toThrow()
    await flush()
    expect(fail).toHaveBeenCalledWith(expect.any(Error), true)
  })

  it('depois de dispose não aplica nem falha', async () => {
    const d = deferred<string>()
    const apply = vi.fn()
    const fail = vi.fn()
    const r = createReloader({ load: () => d.promise, apply, fail })
    r.now()
    r.dispose()
    d.resolve('A')
    await flush()
    r.now()
    await flush()
    expect(apply).not.toHaveBeenCalled()
    expect(fail).not.toHaveBeenCalled()
  })

  it('put vale mais que a carga em voo e conta como dado carregado', async () => {
    const d = deferred<string>()
    const apply = vi.fn()
    const fail = vi.fn()
    let next = d.promise
    const r = createReloader({ load: () => next, apply, fail })
    r.now()
    r.put('local')
    d.resolve('velho')
    await flush()
    expect(apply.mock.calls).toEqual([['local']])
    next = Promise.reject(new Error('x'))
    r.now()
    await flush()
    expect(fail).toHaveBeenCalledWith(expect.any(Error), false)
  })
})

describe('runEventConcerns', () => {
  const open = { id: 5, queued: false, related: [7] }

  it('aceita a execução aberta e as relacionadas', () => {
    expect(runEventConcerns({ run_id: 5 }, open)).toBe(true)
    expect(runEventConcerns({ run_id: 7 }, open)).toBe(true)
  })

  it('ignora execução de fora', () => {
    expect(runEventConcerns({ run_id: 9 }, open)).toBe(false)
  })

  it('execução na fila acompanha todas, para ver quem está rodando', () => {
    expect(runEventConcerns({ run_id: 9 }, { ...open, queued: true })).toBe(true)
  })
})
