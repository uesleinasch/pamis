import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { createConfirmStore } from './mcp/confirmGuard'
import { createMcpServer } from './mcp/server'
import { stepRefusal } from './mcp/stepPolicy'
import { projectContextPrompt } from './projectDeliveryRules'

let tools: Tool[] = []

beforeAll(async () => {
  const client = new Client({ name: 'teste', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createMcpServer(5, createConfirmStore(), { kind: 'user' }).connect(a)
  await client.connect(b)
  tools = (await client.listTools()).tools
  await client.close()
})

const text = projectContextPrompt({
  project: { id: 7, name: 'Loja' },
  tasks: [{ id: 12, name: 'Carrinho', status: 'executando' }],
  currentTaskId: 12
})

/** Cada "(tool com a 1, b=x e c)" do texto vira a chamada que o agente faria. */
function citedCalls(): { tool: string; args: Record<string, string> }[] {
  return [...text.matchAll(/\((\w+) com ([^)]+)\)/g)].map(([, tool, list]) => ({
    tool,
    args: Object.fromEntries(
      list.split(/, | e /).map((part) => {
        const [, name, value] = /^(\w+)(?:[= ](.+))?$/.exec(part.trim())!
        return [name, value ?? '']
      })
    )
  }))
}

describe('tools que o contexto do projeto manda chamar', () => {
  it('cita create_task e work_session', () => {
    expect(citedCalls().map((call) => call.tool)).toEqual(['create_task', 'work_session'])
  })

  it('só cita parâmetros que a tool tem', () => {
    for (const call of citedCalls()) {
      const tool = tools.find((t) => t.name === call.tool)
      expect(tool, call.tool).toBeDefined()
      const known = Object.keys(tool!.inputSchema.properties ?? {})
      expect(known, call.tool).toEqual(expect.arrayContaining(Object.keys(call.args)))
    }
  })

  it('a criação aponta o projeto pelo id e a conclusão aponta a tarefa da vez', () => {
    const [create, finish] = citedCalls()
    expect(create.args).toEqual({ project: '7' })
    expect(finish.args).toMatchObject({ action: 'finish', task_id: '12' })
    expect(Object.keys(finish.args)).toContain('summary')
  })

  it('o token de um passo pode fazer as duas chamadas', () => {
    for (const call of citedCalls()) expect(stepRefusal(call.tool, call.args)).toBeNull()
  })
})
