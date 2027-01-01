import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { guardStepTools, stepRefusal } from './stepPolicy'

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
