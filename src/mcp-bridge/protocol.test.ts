import { describe, expect, it } from 'vitest'
import { CLASSIC_ROUTE, CODE_ROUTE, isInitialize, replyFrame, routeFor } from './protocol'

const ok = '{"jsonrpc":"2.0","id":7,"result":{}}'

describe('replyFrame', () => {
  it('repassa a resposta 2xx', () => {
    expect(replyFrame(7, 200, 'application/json', ok)).toBe(ok)
    expect(replyFrame(7, 200, 'text/event-stream', `event: message\ndata: ${ok}\n\n`)).toBe(ok)
  })

  it.each([
    [500, ''],
    [404, ''],
    [406, '{"jsonrpc":"2.0","id":null,"error":{"code":-32000,"message":"Not Acceptable"}}'],
    [200, '']
  ])('responde HTTP %i com erro JSON-RPC no id do pedido', (status, body) => {
    expect(JSON.parse(replyFrame(7, status, 'application/json', body) ?? '')).toEqual({
      jsonrpc: '2.0',
      id: 7,
      error: { code: -32000, message: `A Pamis respondeu HTTP ${status} sem uma resposta válida.` }
    })
  })

  it('não responde notificação', () => {
    expect(replyFrame(null, 202, '', '')).toBeNull()
    expect(replyFrame(null, 500, '', '')).toBeNull()
  })
})

describe('routeFor', () => {
  it('usa o modo código só com codeMode true', () => {
    expect(routeFor({ codeMode: true })).toBe(CODE_ROUTE)
    expect(routeFor({ codeMode: false })).toBe(CLASSIC_ROUTE)
    expect(routeFor({})).toBe(CLASSIC_ROUTE)
    expect(routeFor({ codeMode: 'true' })).toBe(CLASSIC_ROUTE)
  })
})

describe('isInitialize', () => {
  it('reconhece só o initialize', () => {
    expect(isInitialize('{"jsonrpc":"2.0","id":0,"method":"initialize","params":{}}')).toBe(true)
    expect(isInitialize('{"jsonrpc":"2.0","id":1,"method":"tools/list"}')).toBe(false)
    expect(isInitialize('não é json')).toBe(false)
  })
})
