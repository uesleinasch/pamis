import { describe, expect, it, vi } from 'vitest'
import { mcpStartSettled } from './startGate'

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('mcpStartSettled', () => {
  it('libera na hora, sem subir o MCP, quando ele está desligado', async () => {
    const start = vi.fn(() => Promise.resolve())
    await mcpStartSettled(false, start, vi.fn())
    expect(start).not.toHaveBeenCalled()
  })

  it('só libera depois de o MCP terminar de subir', async () => {
    let finish = (): void => undefined
    const start = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    let released = false
    void mcpStartSettled(true, start, vi.fn()).then(() => (released = true))

    await flush()
    expect(start).toHaveBeenCalledOnce()
    expect(released).toBe(false)

    finish()
    await flush()
    expect(released).toBe(true)
  })

  it('libera e reporta o erro quando todas as tentativas falham', async () => {
    const error = new Error('EADDRINUSE')
    const start = vi.fn(() => Promise.reject(error))
    const onError = vi.fn()
    const wait = vi.fn(() => Promise.resolve())
    await expect(mcpStartSettled(true, start, onError, [1, 2], wait)).resolves.toBe(undefined)
    expect(start).toHaveBeenCalledTimes(3)
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith(error)
  })

  it('tenta de novo com espera crescente e sobe na terceira tentativa', async () => {
    const start = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('EADDRINUSE'))
      .mockRejectedValueOnce(new Error('EADDRINUSE'))
      .mockResolvedValueOnce(undefined)
    const onError = vi.fn()
    const wait = vi.fn(() => Promise.resolve())
    await mcpStartSettled(true, start, onError, [1_000, 3_000, 10_000], wait)
    expect(start).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls).toEqual([[1_000], [3_000]])
    expect(onError).not.toHaveBeenCalled()
  })
})
