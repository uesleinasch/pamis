import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { McpCaller } from '../auth'
import type { ToolContext } from '../toolContext'
import * as runner from '../../workflowRunner'
import { registerPermissionTools } from './permission'

vi.mock('../../workflowRunner', () => ({ askPermission: vi.fn() }))

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<CallToolResult>

const step: McpCaller = {
  kind: 'step',
  runId: 1,
  stepId: 2,
  memberId: null,
  teamId: null,
  depth: 0
}
const extra = { signal: new AbortController().signal, sendNotification: vi.fn() }

function tools(caller: McpCaller): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  registerPermissionTools(server, { caller } as ToolContext)
  return registered
}

const decision = (result: CallToolResult): unknown => {
  expect(result.content).toHaveLength(1)
  expect(result.structuredContent).toBeUndefined()
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

beforeEach(() => vi.clearAllMocks())

describe('registerPermissionTools', () => {
  it('só o token de um passo vê ask_permission', () => {
    expect(tools({ kind: 'user' }).size).toBe(0)
    expect([...tools(step).keys()]).toEqual(['ask_permission'])
  })

  it('devolve a decisão como o único bloco de texto', async () => {
    const input = { command: 'npm test' }
    vi.mocked(runner.askPermission).mockResolvedValue({ behavior: 'allow', updatedInput: input })
    const result = await tools(step).get('ask_permission')!(
      { tool_name: 'Bash', input, tool_use_id: 'toolu_1' },
      extra
    )
    expect(runner.askPermission).toHaveBeenCalledWith(step, 'Bash', input, expect.anything())
    expect(decision(result)).toEqual({ behavior: 'allow', updatedInput: input })
  })

  it('falha ao perguntar vira recusa, nunca permissão', async () => {
    vi.mocked(runner.askPermission).mockRejectedValue(
      new Error('A execução deste passo não está rodando.')
    )
    const result = await tools(step).get('ask_permission')!({ tool_name: 'Bash', input: {} }, extra)
    expect(decision(result)).toEqual({
      behavior: 'deny',
      message:
        'A Pamis não conseguiu perguntar ao usuário: A execução deste passo não está rodando.'
    })
  })
})
