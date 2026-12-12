import { afterEach, describe, expect, it, vi } from 'vitest'
import { createConfirmStore } from '../confirmGuard'
import { fail, ok, okImage } from '../reply'
import * as mcpServer from '../server'
import { type Bridge, ToolCallError, type ToolImage, openBridge, toolResultValue } from './bridge'
import { runScript } from './sandbox'

vi.mock('../server', async (importOriginal) => {
  const original = await importOriginal<typeof import('../server')>()
  return { ...original, createMcpServer: vi.fn(original.createMcpServer) }
})

function caught(fn: () => unknown): ToolCallError {
  try {
    fn()
  } catch (e) {
    return e as ToolCallError
  }
  throw new Error('não lançou')
}

describe('toolResultValue', () => {
  it('devolve o JSON do ok() como objeto e texto solto como string', () => {
    expect(toolResultValue(ok({ id: 1, tags: ['a'] }))).toEqual({ id: 1, tags: ['a'] })
    expect(toolResultValue({ content: [{ type: 'text', text: 'guia em texto' }] })).toBe(
      'guia em texto'
    )
  })

  it('transforma fail() em ToolCallError com code, message e data', () => {
    const error = caught(() =>
      toolResultValue(fail('needs_confirmation', 'Confirme.', { confirm_token: 't', preview: [1] }))
    )
    expect(error).toBeInstanceOf(ToolCallError)
    expect(error).toMatchObject({ code: 'needs_confirmation', message: 'Confirme.' })
    expect(error.data).toEqual({ confirm_token: 't', preview: [1] })
    expect(caught(() => toolResultValue(fail('not_found', 'Sumiu.'))).data).toBeUndefined()
  })

  it('classifica os erros em texto do SDK', () => {
    const invalid = {
      isError: true,
      content: [{ type: 'text' as const, text: 'MCP error -32602: x' }]
    }
    expect(caught(() => toolResultValue(invalid)).code).toBe('validation')
    const other = { isError: true, content: [{ type: 'text' as const, text: 'quebrou' }] }
    expect(caught(() => toolResultValue(other))).toMatchObject({
      code: 'app_state',
      message: 'quebrou'
    })
  })

  it('guarda a imagem fora do script e devolve só a referência', () => {
    const images: ToolImage[] = []
    expect(toolResultValue(okImage('AAAA', 'image/png', { elements: 3 }), images)).toEqual({
      elements: 3,
      image: 'pamis-image:1'
    })
    expect(toolResultValue(okImage('BBBB', 'image/png'), images)).toEqual({
      image: 'pamis-image:2'
    })
    expect(images).toEqual([
      { data: 'AAAA', mimeType: 'image/png' },
      { data: 'BBBB', mimeType: 'image/png' }
    ])
  })
})

describe('openBridge', () => {
  let bridge: Bridge | undefined

  afterEach(async () => {
    await bridge?.close()
    bridge = undefined
  })

  it('cria o servidor interno com o mesmo caller e cliente', async () => {
    const createMcpServer = vi.mocked(mcpServer.createMcpServer)
    createMcpServer.mockClear()
    const confirmStore = createConfirmStore()
    const caller = { kind: 'user' } as const
    bridge = await openBridge({ bulkThreshold: 7, confirmStore, caller, client: 'Claude Code' })
    expect(createMcpServer).toHaveBeenCalledWith(7, confirmStore, caller, 'Claude Code')
  })

  it('chama a tool real e devolve o valor', async () => {
    bridge = await openBridge({
      bulkThreshold: 5,
      confirmStore: createConfirmStore(),
      caller: { kind: 'user' }
    })
    expect(await bridge.api.server_info({})).toEqual({ app: 'Pamis', status: 'ok' })
    await expect(bridge.api.get_task({ id: 'x' })).rejects.toMatchObject({ code: 'validation' })
  })

  it('chega ao script como PamisError, com code e data', async () => {
    bridge = await openBridge({
      bulkThreshold: 5,
      confirmStore: createConfirmStore(),
      caller: { kind: 'user' }
    })
    const api = {
      ...bridge.api,
      confirmar: async () =>
        toolResultValue(fail('needs_confirmation', 'Confirme.', { confirm_token: 't' }))
    }
    const run = await runScript(
      `const info = await pamis.server_info()
      const errors = []
      for (const call of [() => pamis.get_task({ id: 'x' }), () => pamis.confirmar()]) {
        try { await call() } catch (e) { errors.push([e.name, e.code, e.data ?? null]) }
      }
      return { info, errors }`,
      { api }
    )
    expect(run).toMatchObject({
      ok: true,
      result: {
        info: { app: 'Pamis', status: 'ok' },
        errors: [
          ['PamisError', 'validation', null],
          ['PamisError', 'needs_confirmation', { confirm_token: 't' }]
        ]
      }
    })
  })
})
