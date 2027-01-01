import { expect, it } from 'vitest'
import type { ClaudeTool } from '@shared/types'
import { pamisMcpGap, searchTools } from './toolView'

const tool = (id: string, extra: Partial<ClaudeTool>): ClaudeTool => ({
  id,
  kind: 'skill',
  name: id.slice(id.indexOf(':') + 1),
  description: '',
  source: 'usuario',
  plugin: null,
  project: null,
  ...extra
})
const tools = [
  tool('skill:tdd', { description: 'Correção guiada por testes', source: 'plugin', plugin: 'mp' }),
  tool('agent:revisor', { kind: 'agent', source: 'projeto', project: 'Oficina' })
]
const ids = (...args: [Parameters<typeof searchTools>[1], string]): string[] =>
  searchTools(tools, ...args).map(({ id }) => id)

it('busca sem acento por nome, descrição e origem, e filtra por tipo', () => {
  expect(ids('todos', '')).toEqual(['skill:tdd', 'agent:revisor'])
  expect(ids('todos', ' CORRECAO ')).toEqual(['skill:tdd'])
  expect(ids('todos', 'plugin mp')).toEqual(['skill:tdd'])
  expect(ids('todos', 'oficina')).toEqual(['agent:revisor'])
  expect(ids('agent', 'tdd')).toEqual([])
})

it('só diz que falta o MCP da Pamis quando a descoberta respondeu sem ele', () => {
  const mcp = (name: string): ClaudeTool => tool(`mcp:${name}`, { kind: 'mcp' })
  expect(pamisMcpGap(null)).toBeNull()
  expect(pamisMcpGap([])).toBe('missing')
  expect(pamisMcpGap([mcp('outro:pamis'), tool('skill:pamis', {})])).toBe('missing')
  expect(pamisMcpGap([mcp('pamis')])).toBeNull()
  expect(pamisMcpGap([mcp('crafytask')])).toBe('legacy')
  expect(pamisMcpGap([mcp('ticktask'), mcp('pamis')])).toBeNull()
})
