import { describe, expect, it } from 'vitest'
import { initializeClientName } from '../../mcp-bridge/protocol'
import { clientFromHeader, clientLabel } from './clientLabel'

describe('clientLabel', () => {
  it('traduz os clientes conhecidos', () => {
    expect(clientLabel('claude-code')).toBe('Claude Code')
    expect(clientLabel(' Claude-AI ')).toBe('Claude Desktop')
  })

  it('passa o desconhecido aparado e com limite de 80', () => {
    expect(clientLabel('  Meu Cliente  ')).toBe('Meu Cliente')
    expect(clientLabel('x'.repeat(100))).toHaveLength(80)
  })

  it('ignora nome vazio', () => {
    expect(clientLabel('   ')).toBeUndefined()
    expect(clientLabel(undefined)).toBeUndefined()
  })
})

describe('clientFromHeader', () => {
  it('decodifica o header da ponte', () => {
    expect(clientFromHeader(encodeURIComponent('claude-code'))).toBe('Claude Code')
    expect(clientFromHeader(encodeURIComponent('Ação Cliente'))).toBe('Ação Cliente')
  })

  it('ignora header ausente, repetido ou malformado', () => {
    expect(clientFromHeader(undefined)).toBeUndefined()
    expect(clientFromHeader(['a', 'b'])).toBeUndefined()
    expect(clientFromHeader('%E0%A4%A')).toBeUndefined()
  })
})

describe('initializeClientName', () => {
  const frame = (body: object): string => JSON.stringify({ jsonrpc: '2.0', id: 0, ...body })

  it('lê o clientInfo.name do initialize', () => {
    const init = frame({
      method: 'initialize',
      params: { clientInfo: { name: 'claude-code', version: '2.1.0' } }
    })
    expect(initializeClientName(init)).toBe('claude-code')
  })

  it('ignora outros métodos, nome ausente e JSON inválido', () => {
    expect(initializeClientName(frame({ method: 'tools/list', params: {} }))).toBeNull()
    expect(initializeClientName(frame({ method: 'initialize', params: {} }))).toBeNull()
    expect(initializeClientName('{')).toBeNull()
  })
})
