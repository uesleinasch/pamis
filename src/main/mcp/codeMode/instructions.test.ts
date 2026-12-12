import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { createConfirmStore } from '../confirmGuard'
import { MCP_INSTRUCTIONS } from '../instructions'
import {
  capturarPrompt,
  encerrarPrompt,
  planejarDiaPrompt,
  retomarPrompt,
  revisaoPrompt
} from '../prompts'
import { createMcpServer } from '../server'
import { CODE_MODE_INSTRUCTIONS, CODE_MODE_PREAMBLE, CODE_MODE_PROMPT_SUFFIX } from './instructions'

const RESPONSE_FIELDS = [
  'open_subtasks',
  'notes_markdown',
  'must_read',
  'last_checkpoint',
  'previous_session',
  'needs_confirmation',
  'already_open',
  'still_waiting'
]

let tools: Tool[] = []
let known = new Set<string>()

function collect(schema: unknown, into: Set<string>): void {
  if (Array.isArray(schema)) return schema.forEach((item) => collect(item, into))
  if (!schema || typeof schema !== 'object') {
    if (typeof schema === 'string') into.add(schema)
    return
  }
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties') Object.keys(value as object).forEach((name) => into.add(name))
    collect(value, into)
  }
}

beforeAll(async () => {
  const client = new Client({ name: 'teste', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createMcpServer(5, createConfirmStore(), { kind: 'user' }).connect(a)
  await client.connect(b)
  tools = (await client.listTools()).tools
  await client.close()
  known = new Set(['api_search', ...tools.map((tool) => tool.name), ...RESPONSE_FIELDS])
  tools.forEach((tool) => collect(tool.inputSchema, known))
})

const TEXTS = {
  MCP_INSTRUCTIONS,
  CODE_MODE_INSTRUCTIONS,
  CODE_MODE_PROMPT_SUFFIX,
  retomar: retomarPrompt() + retomarPrompt('1'),
  'planejar-dia': planejarDiaPrompt('2026-12-12'),
  revisao: revisaoPrompt(),
  capturar: capturarPrompt('x'),
  encerrar: encerrarPrompt()
}

describe('textos das instruções e dos prompts', () => {
  it.each(Object.entries(TEXTS))('%s só cita ferramentas e campos que existem', (_, text) => {
    const cited = text.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []
    expect(cited.filter((name) => !known.has(name))).toEqual([])
  })

  it.each(Object.entries(TEXTS))('%s só chama métodos de pamis que existem', (_, text) => {
    const names = tools.map((tool) => tool.name)
    for (const [, method] of text.matchAll(/\bpamis\.(\w+)/g)) expect(names).toContain(method)
  })

  it('o modo código é o preâmbulo seguido das instruções clássicas inteiras', () => {
    expect(CODE_MODE_INSTRUCTIONS).toBe(`${CODE_MODE_PREAMBLE}\n\n${MCP_INSTRUCTIONS}`)
    expect(CODE_MODE_PREAMBLE).toMatch(/api_search/)
    expect(CODE_MODE_PREAMBLE).toMatch(/needs_confirmation[^\n]*outro execute/)
  })
})
