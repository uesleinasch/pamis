import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { McpCaller } from './auth'
import { createConfirmStore } from './confirmGuard'
import { MCP_INSTRUCTIONS, STEP_INSTRUCTIONS } from './instructions'
import { createMcpServer } from './server'
import { STEP_HIDDEN_TOOLS, guardStepTools, stepRefusal } from './stepPolicy'

type Handler = (...params: unknown[]) => Promise<CallToolResult>

function guardedServer(iterative = false): { server: McpServer; handlers: Map<string, Handler> } {
  const handlers = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => handlers.set(name, handler)
  } as unknown as McpServer
  guardStepTools(server, iterative)
  return { server, handlers }
}

const code = (result: CallToolResult): unknown => {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}').code
}

describe('stepRefusal', () => {
  it('recusa tools destrutivas e em lote', () => {
    for (const tool of ['delete_tasks', 'delete_page', 'bulk_update_tasks']) {
      expect(stepRefusal(tool, { ids: [1] })).toContain(tool)
    }
    expect(stepRefusal('manage_structure', { action: 'delete' })).not.toBeNull()
    expect(stepRefusal('manage_structure', { action: 'merge_tag' })).not.toBeNull()
    expect(stepRefusal('manage_notebooks', { action: 'delete' })).not.toBeNull()
    expect(stepRefusal('manage_structure', { action: 'create' })).toBeNull()
  })

  it('recusa a fila do time e os pacotes, também a leitura', () => {
    expect(stepRefusal('team_queue', { action: 'list' })).toContain('não está disponível')
    expect(stepRefusal('workflow_packages', { action: 'preview' })).toContain('não está disponível')
  })

  it('recusa a entrega de projeto inteira, também a leitura', () => {
    for (const action of ['preview', 'start', 'get', 'list', 'pause', 'resume', 'stop']) {
      expect(stepRefusal('project_delivery', { action, project: 1 })).toContain('project_delivery')
    }
  })

  it('recusa integrações e marcar o Feed', () => {
    expect(stepRefusal('integrations', { action: 'backup' })).toContain('integrations')
    expect(stepRefusal('feed', { action: 'mark', all: true })).not.toBeNull()
  })

  it('só o membro iterativo publica pergunta no Feed', () => {
    for (const kind of ['confirmar', 'texto']) {
      expect(stepRefusal('feed', { action: 'publish', kind, title: 'x' })).toContain('iterativo')
      expect(stepRefusal('feed', { action: 'publish', kind, title: 'x' }, true)).toBeNull()
    }
    expect(stepRefusal('feed', { action: 'publish', kind: 'informativo', title: 'x' })).toBeNull()
    expect(stepRefusal('feed', { action: 'publish', title: 'x' })).toBeNull()
  })

  it('deixa o status e o tempo com o runner: sem timer e sem abrir sessão', () => {
    for (const action of ['start', 'stop', 'status', 'add_manual_time']) {
      expect(stepRefusal('timer', { action, task_id: 1 })).toContain('não mexe no timer')
    }
    for (const action of ['start', 'pause', 'status']) {
      expect(stepRefusal('work_session', { action, task_id: 1 })).toContain(
        'não abre sessão de trabalho'
      )
    }
    expect(stepRefusal('work_session', { action: 'finish', task_id: 1, summary: 'x' })).toBeNull()
  })

  it('recusa entregar tarefa a time e qualquer confirm_token', () => {
    expect(stepRefusal('update_task', { id: 1, team: 2 })).not.toBeNull()
    expect(stepRefusal('create_task', { name: 'x', team: null })).not.toBeNull()
    expect(stepRefusal('update_task', { id: 1, name: 'x' })).toBeNull()
    expect(stepRefusal('write_notes', { task_id: 1, confirm_token: 't' })).not.toBeNull()
    expect(stepRefusal('get_task', undefined)).toBeNull()
  })
})

describe('guardStepTools', () => {
  it('devolve forbidden sem chamar a tool recusada e deixa passar as outras', async () => {
    const { server, handlers } = guardedServer()
    const remove = vi.fn()
    const read = vi.fn(async () => ({ content: [] }))
    const info = vi.fn(async () => ({ content: [] }))
    server.registerTool('delete_tasks', { inputSchema: {} }, remove)
    server.registerTool('get_task', { inputSchema: {} }, read)
    server.registerTool('server_info', {}, info)

    expect(code(await handlers.get('delete_tasks')!({ ids: [1] }, {}))).toBe('forbidden')
    expect(remove).not.toHaveBeenCalled()
    await handlers.get('get_task')!({ id: 1 }, { extra: true })
    expect(read).toHaveBeenCalledWith({ id: 1 }, { extra: true })
    await handlers.get('server_info')!({ confirm_token: 'extra-sem-schema' })
    expect(info).toHaveBeenCalled()
  })

  it('funciona sobre o McpServer real', async () => {
    const server = new McpServer({ name: 't', version: '1' })
    guardStepTools(server)
    const run = vi.fn(async () => ({ content: [] }))
    server.registerTool(
      'update_task',
      { inputSchema: { id: z.number(), team: z.number().optional() } },
      run
    )
    const [a, b] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'c', version: '1' })
    await Promise.all([server.connect(a), client.connect(b)])
    const refused = await client.callTool({ name: 'update_task', arguments: { id: 1, team: 2 } })
    expect(code(refused as CallToolResult)).toBe('forbidden')
    await client.callTool({ name: 'update_task', arguments: { id: 1 } })
    expect(run).toHaveBeenCalledTimes(1)
    await client.close()
  })

  it('passa o modo iterativo do passo para a pergunta no Feed', async () => {
    const ask = { action: 'publish', kind: 'confirmar', title: 'Posso?' }
    for (const iterative of [false, true]) {
      const { server, handlers } = guardedServer(iterative)
      const publish = vi.fn(async () => ({ content: [] }))
      server.registerTool('feed', { inputSchema: {} }, publish)
      await handlers.get('feed')!(ask, {})
      expect(publish).toHaveBeenCalledTimes(iterative ? 1 : 0)
    }
  })
})

const step = (iterative: boolean): McpCaller => ({
  kind: 'step',
  runId: 1,
  stepId: 2,
  memberId: 3,
  teamId: 4,
  depth: 0,
  iterative
})

async function connect(caller: McpCaller): Promise<Client> {
  const client = new Client({ name: 'teste', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createMcpServer(5, createConfirmStore(), caller).connect(a)
  await client.connect(b)
  return client
}

const toolNames = async (client: Client): Promise<string[]> =>
  (await client.listTools()).tools.map((tool) => tool.name)

describe('servidor do passo', () => {
  it('tools/list do passo esconde as recusadas e o timer e mantém as do passo', async () => {
    for (const iterative of [false, true]) {
      const client = await connect(step(iterative))
      const names = await toolNames(client)
      for (const hidden of [...STEP_HIDDEN_TOOLS, 'timer', 'delete_tasks', 'integrations']) {
        expect(names).not.toContain(hidden)
      }
      for (const present of [
        'my_team',
        'delegate_to_member',
        'get_task',
        'feed',
        'run_workflow',
        'work_session'
      ]) {
        expect(names).toContain(present)
      }
      expect(names.includes('ask_user')).toBe(iterative)
      await client.close()
    }
  })

  it('a tool escondida continua recusada com forbidden se o passo chamar pelo nome', async () => {
    const client = await connect(step(false))
    for (const [name, args] of [
      ['delete_tasks', { ids: [1] }],
      ['timer', { action: 'start', task_id: 1 }],
      ['work_session', { action: 'start', task_id: 1 }]
    ] as const) {
      const result = (await client.callTool({ name, arguments: args })) as CallToolResult
      expect(code(result), name).toBe('forbidden')
    }
    await client.close()
  })

  it('o passo recebe as instruções curtas, que só citam tools que ele vê', async () => {
    const client = await connect(step(true))
    expect(client.getInstructions()).toBe(STEP_INSTRUCTIONS)
    expect(Buffer.byteLength(STEP_INSTRUCTIONS)).toBeLessThan(1500)
    for (const ritual of [
      'briefing',
      'task_capsule',
      'task_history',
      'work_session com action=start'
    ]) {
      expect(STEP_INSTRUCTIONS).not.toContain(ritual)
    }
    const { tools } = await client.listTools()
    const known = new Set(tools.map((tool) => tool.name))
    tools.forEach((tool) =>
      Object.keys(tool.inputSchema.properties ?? {}).forEach((p) => known.add(p))
    )
    const cited = STEP_INSTRUCTIONS.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []
    expect(cited.length).toBeGreaterThan(0)
    expect(cited.filter((name) => !known.has(name))).toEqual([])
    await client.close()
  })

  it('o cliente comum continua com as instruções e o catálogo inteiros', async () => {
    const client = await connect({ kind: 'user' })
    expect(client.getInstructions()).toBe(MCP_INSTRUCTIONS)
    const names = await toolNames(client)
    for (const tool of [...STEP_HIDDEN_TOOLS, 'work_session']) expect(names).toContain(tool)
    for (const stepOnly of ['my_team', 'delegate_to_member', 'ask_user']) {
      expect(names).not.toContain(stepOnly)
    }
    await client.close()
  })
})
