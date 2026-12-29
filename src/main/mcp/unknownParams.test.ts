import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { McpCaller } from './auth'
import { openBridge } from './codeMode/bridge'
import { createCodeModeServer } from './codeMode/server'
import { createConfirmStore } from './confirmGuard'
import { createMcpServer } from './server'
import { similarParam, unknownParamMessage } from './unknownParams'

const user: McpCaller = { kind: 'user' }
const step: McpCaller = {
  kind: 'step',
  runId: 1,
  stepId: 2,
  memberId: 3,
  teamId: 4,
  depth: 0,
  iterative: true
}

async function connect(server: McpServer): Promise<Client> {
  const client = new Client({ name: 'teste', version: '1' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  return client
}

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<unknown> {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult
  const [part] = result.content
  return { isError: result.isError, ...JSON.parse(part.type === 'text' ? part.text : '{}') }
}

const refusal = (name: string): object => ({
  isError: true,
  code: 'validation',
  message: expect.stringContaining(`Parâmetro desconhecido em ${name}: parametro_inexistente`)
})

describe('toda tool recusa parâmetro desconhecido', () => {
  it.each([
    ['usuário em /mcp', () => createMcpServer(5, createConfirmStore(), user), []],
    ['passo em /mcp', () => createMcpServer(5, createConfirmStore(), step), ['ask_permission']],
    ['modo código', () => createCodeModeServer(5, createConfirmStore(), user), []]
  ])('%s', async (_, create, open) => {
    const client = await connect(await create())
    const { tools } = await client.listTools()
    const names = tools.map((tool) => tool.name)
    expect(names.length).toBeGreaterThan(2)
    expect(names).toEqual(expect.arrayContaining(open))
    for (const name of names.filter((item) => !open.includes(item))) {
      expect(await call(client, name, { parametro_inexistente: 1 }), name).toMatchObject(
        refusal(name)
      )
    }
    await client.close()
  })

  it('métodos de pamis dentro do script', async () => {
    const bridge = await openBridge({
      bulkThreshold: 5,
      confirmStore: createConfirmStore(),
      caller: user
    })
    for (const [name, method] of Object.entries(bridge.api)) {
      await expect(method({ parametro_inexistente: 1 }), name).rejects.toMatchObject({
        code: 'validation',
        message: expect.stringContaining(`Parâmetro desconhecido em ${name}:`)
      })
    }
    await bridge.close()
  })
})

describe('unknownParamMessage', () => {
  const schema = z.object({
    project: z.string().optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
    files: z.array(z.looseObject({ path: z.string() })).optional(),
    subtasks: z.array(z.object({ name: z.string(), due_date: z.string().optional() })).optional()
  })

  it('diz o nome errado, o parecido e os aceitos', () => {
    expect(unknownParamMessage('buscar', schema, { project_id: 1, xyz: 2 })).toBe(
      'Parâmetro desconhecido em buscar: project_id (quis dizer project?), xyz. Aceitos: project, extra, files, subtasks.'
    )
  })

  it('olha dentro de objetos e listas, menos onde a chave é livre', () => {
    expect(
      unknownParamMessage('criar', schema, { subtasks: [{ name: 'a' }, { name: 'b', due: 'x' }] })
    ).toBe(
      'Parâmetro desconhecido em criar, dentro de subtasks[1]: due (quis dizer due_date?). Aceitos: name, due_date.'
    )
    expect(
      unknownParamMessage('criar', schema, { extra: { livre: 1 }, files: [{ path: 'a', x: 1 }] })
    ).toBeNull()
  })

  it('aceita de volta o que a leitura devolve em files e entries', () => {
    const lists = z.object({
      files: z.array(z.object({ path: z.string() })),
      entries: z.array(z.object({ workflow_id: z.number() }))
    })
    const entry = { id: 1, team_id: 2, workflow_id: 3, workflow_name: 'W', position: 0 }
    const files = [{ path: 'a.ts', version: 'abc' }]
    expect(unknownParamMessage('t', lists, { files, entries: [entry] })).toBeNull()
    expect(unknownParamMessage('t', lists, { files, version: 'abc' })).toContain('version')
    expect(unknownParamMessage('t', lists, { files: [{ path: 'a', hash: 'x' }] })).toContain(
      'dentro de files[0]: hash'
    )
  })

  it('aceita o conhecido, o undefined e a falta de argumentos', () => {
    expect(unknownParamMessage('t', schema, { project: 'a', velho: undefined })).toBeNull()
    expect(unknownParamMessage('t', undefined, undefined)).toBeNull()
    expect(unknownParamMessage('t', undefined, { a: 1 })).toBe(
      'Parâmetro desconhecido em t: a. Aceitos: nenhum.'
    )
  })

  it('não confunde nome herdado do objeto com parâmetro', () => {
    expect(unknownParamMessage('t', schema, { constructor: 1 })).toContain('constructor')
  })
})

describe('similarParam', () => {
  it.each([
    ['project_id', ['id', 'project'], 'project'],
    ['task_id', ['id', 'parent_task_id', 'project'], 'id'],
    ['id', ['action', 'task_id', 'session_id'], 'task_id'],
    ['due_before', ['dueAfter', 'dueBefore'], 'dueBefore'],
    ['xyz', ['id', 'project'], undefined]
  ])('%s em %j sugere %s', (name, accepted, expected) => {
    expect(similarParam(name, accepted)).toBe(expected)
  })
})
