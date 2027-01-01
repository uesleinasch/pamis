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
import { codeModeInstructions, codeModePreamble, codeModePromptSuffix } from './instructions'

const RESPONSE_FIELDS = [
  'open_subtasks',
  'notes_markdown',
  'must_read',
  'read_first',
  'last_checkpoint',
  'previous_session',
  'needs_confirmation',
  'already_open',
  'still_waiting',
  'work_mode_summary'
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
  known = new Set([
    'api_search',
    'execute_write',
    ...tools.map((tool) => tool.name),
    ...RESPONSE_FIELDS
  ])
  tools.forEach((tool) => collect(tool.inputSchema, known))
})

const TEXTS = {
  MCP_INSTRUCTIONS,
  perguntar: codeModeInstructions('perguntar'),
  automatico: codeModeInstructions('automatico'),
  'sufixo perguntar': codeModePromptSuffix('perguntar'),
  'sufixo automatico': codeModePromptSuffix('automatico'),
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

  it.each(['perguntar', 'automatico'] as const)(
    '%s: o modo código é o preâmbulo seguido das instruções clássicas inteiras',
    (permission) => {
      const preamble = codeModePreamble(permission)
      expect(codeModeInstructions(permission)).toBe(`${preamble}\n\n${MCP_INSTRUCTIONS}`)
      expect(preamble).toMatch(/api_search/)
      expect(preamble).toMatch(/needs_confirmation[^\n]*outro execute/)
    }
  )

  it('só o perguntar cita execute_write', () => {
    expect(codeModePreamble('perguntar')).toMatch(/execute só lê[^\n]*execute_write/)
    expect(codeModePromptSuffix('perguntar')).toContain('execute_write')
    expect(codeModePreamble('automatico')).not.toContain('execute_write')
    expect(codeModePromptSuffix('automatico')).not.toContain('execute_write')
  })
})
