import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { createConfirmStore } from '../confirmGuard'
import { createMcpServer } from '../server'
import { accessLabel, isReadCall, readOnlyApi, TOOL_ACCESS } from './toolAccess'

let tools: Tool[] = []

beforeAll(async () => {
  const client = new Client({ name: 'teste', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createMcpServer(5, createConfirmStore(), { kind: 'user' }).connect(a)
  await client.connect(b)
  tools = (await client.listTools()).tools
  await client.close()
})

function actionsOf(tool: Tool): string[] {
  const action = (tool.inputSchema.properties ?? {}).action as { enum?: string[] } | undefined
  return action?.enum ?? []
}

describe('TOOL_ACCESS', () => {
  it('classifica toda tool registrada e nenhuma que não existe', () => {
    const names = tools.map((tool) => tool.name).sort()
    expect(names.filter((name) => !(name in TOOL_ACCESS))).toEqual([])
    expect(Object.keys(TOOL_ACCESS).sort()).toEqual(names)
  })

  it('separa por action só ações que existem, e nunca todas', () => {
    for (const tool of tools) {
      const access = TOOL_ACCESS[tool.name]
      if (typeof access === 'string') continue
      const actions = actionsOf(tool)
      expect(actions, tool.name).toEqual(expect.arrayContaining([...access.readActions]))
      expect(access.readActions.length, tool.name).toBeLessThan(actions.length)
    }
  })
})

describe('isReadCall', () => {
  it('leitura, escrita, tool mista por action e tool desconhecida', () => {
    expect(isReadCall('get_task', { id: 1 })).toBe(true)
    expect(isReadCall('create_task', { name: 'x' })).toBe(false)
    expect(isReadCall('feed', { action: 'list' })).toBe(true)
    expect(isReadCall('feed', { action: 'wait', id: 1 })).toBe(true)
    expect(isReadCall('feed', { action: 'delete', ids: [1] })).toBe(false)
    expect(isReadCall('feed', {})).toBe(false)
    expect(isReadCall('feed', undefined)).toBe(false)
    expect(isReadCall('task_history', { action: 'add', task_id: 1 })).toBe(false)
    expect(isReadCall('task_findings', { action: 'list', task_id: 1 })).toBe(true)
    expect(isReadCall('task_findings', { action: 'confirm', task_id: 1 })).toBe(false)
    expect(isReadCall('project_memory', { action: 'search', project: 1 })).toBe(true)
    expect(isReadCall('project_memory', { action: 'add', project: 1 })).toBe(false)
    expect(isReadCall('project_memory', { action: 'get', id: 1 })).toBe(true)
    expect(isReadCall('project_memory', { action: 'rate', id: 1 })).toBe(false)
    expect(isReadCall('project_memory', { action: 'words', id: 1 })).toBe(false)
    expect(isReadCall('manage_teams', { action: 'get', entity: 'entry' })).toBe(false)
    expect(isReadCall('tool_nova', {})).toBe(false)
  })

  it('accessLabel descreve cada caso', () => {
    expect(accessLabel('get_task')).toBe('leitura')
    expect(accessLabel('delete_tasks')).toBe('escrita')
    expect(accessLabel('timer')).toBe('leitura com action status; escrita no resto')
    expect(accessLabel('tool_nova')).toBe('escrita')
  })
})

describe('readOnlyApi', () => {
  it('repassa a leitura e recusa a escrita sem chamar a tool', async () => {
    const called: string[] = []
    const api = readOnlyApi({
      get_task: async () => called.push('get_task'),
      feed: async () => called.push('feed')
    })
    await api.get_task({ id: 1 })
    await api.feed({ action: 'counts' })
    await expect(api.feed({ action: 'publish', title: 'x' })).rejects.toMatchObject({
      code: 'forbidden',
      message: expect.stringContaining('execute_write')
    })
    expect(called).toEqual(['get_task', 'feed'])
  })
})
