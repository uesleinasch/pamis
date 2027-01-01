import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { CodeModePermission } from '@shared/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { McpCaller } from '../auth'
import { createConfirmStore, type ConfirmStore } from '../confirmGuard'
import { PROMPT_NAMES, retomarPrompt } from '../prompts'
import { fail, ok, okImage } from '../reply'
import { createMcpServer } from '../server'
import { SAME_RUN_TOKEN_MESSAGE } from './confirmScope'
import { codeModeInstructions, codeModePromptSuffix } from './instructions'
import { createCodeModeServer } from './server'

const slow = vi.hoisted(() => ({ release: (): void => undefined, finished: false }))

vi.mock('../server', async (importOriginal) => {
  const original = await importOriginal<typeof import('../server')>()
  return {
    ...original,
    createMcpServer: (
      bulkThreshold: number,
      store: ConfirmStore,
      caller: McpCaller,
      client?: string
    ) => {
      const server = original.createMcpServer(bulkThreshold, store, caller, client)
      server.registerTool(
        'apagar_teste',
        { inputSchema: { confirm_token: z.string().optional() } },
        async ({ confirm_token }) => {
          const op = { kind: 'apagar_teste', payload: {} }
          if (!confirm_token)
            return fail('needs_confirmation', 'Confirme.', {
              confirm_token: store.issue(op),
              preview: { itens: 2 }
            })
          const consumed = store.consume(confirm_token, op)
          return consumed.ok ? ok({ apagado: true }) : fail(consumed.code, consumed.message)
        }
      )
      server.registerTool('imagem_teste', { inputSchema: { n: z.number() } }, async ({ n }) =>
        okImage(`PNG${n}`, 'image/png', { n })
      )
      server.registerTool('demorar_teste', {}, async () => {
        await new Promise<void>((resolve) => (slow.release = resolve))
        slow.finished = true
        return ok({ fim: true })
      })
      return server
    }
  }
})

const user: McpCaller = { kind: 'user' }
const step: McpCaller = { kind: 'step', runId: 1, stepId: 2, memberId: 3, teamId: 4, depth: 0 }

let client: Client | undefined

afterEach(async () => {
  await client?.close()
  client = undefined
})

async function connect(
  caller: McpCaller,
  permission?: CodeModePermission,
  store = createConfirmStore()
): Promise<Client> {
  const server = await createCodeModeServer(5, store, caller, undefined, permission)
  client = new Client({ name: 'teste', version: '1.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await client.connect(b)
  return client
}

function textOf(result: unknown): string {
  const first = (result as CallToolResult).content[0]
  return first.type === 'text' ? first.text : ''
}

async function execute(
  c: Client,
  code: string,
  timeout_seconds?: number,
  name = 'execute'
): Promise<{ isError: boolean; body: Record<string, unknown> }> {
  const result = (await c.callTool({
    name,
    arguments: timeout_seconds ? { code, timeout_seconds } : { code }
  })) as CallToolResult
  return { isError: result.isError === true, body: JSON.parse(textOf(result)) }
}

describe('createCodeModeServer', () => {
  it('automatico lista só api_search e execute, com os prompts do clássico', async () => {
    const c = await connect(user, 'automatico')
    const { tools } = await c.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual(['api_search', 'execute'])
    const { prompts } = await c.listPrompts()
    expect(prompts.map((prompt) => prompt.name).sort()).toEqual([...PROMPT_NAMES].sort())
  })

  it('initialize e prompts trazem o modo código; o clássico fica sem eles', async () => {
    const c = await connect(user, 'automatico')
    expect(c.getInstructions()).toBe(codeModeInstructions('automatico'))
    const classic = new Client({ name: 'classico', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await createMcpServer(5, createConfirmStore(), user).connect(a)
    await classic.connect(b)

    const promptText = async (on: Client): Promise<string> => {
      const { messages } = await on.getPrompt({ name: 'retomar', arguments: { task_id: '7' } })
      const content = messages[0].content
      return content.type === 'text' ? content.text : ''
    }
    expect(await promptText(c)).toBe(
      `${retomarPrompt('7')}\n\n${codeModePromptSuffix('automatico')}`
    )
    expect(await promptText(classic)).toBe(retomarPrompt('7'))
    expect(classic.getInstructions()).not.toContain('api_search')

    const size = async (on: Client): Promise<number> =>
      JSON.stringify((await on.listTools()).tools).length
    expect(await size(c)).toBeLessThan((await size(classic)) * 0.25)
    await classic.close()
  })

  it('o índice cobre todas as tools do clássico', async () => {
    const c = await connect(user, 'automatico')
    const classic = new Client({ name: 'classico', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await createMcpServer(5, createConfirmStore(), user).connect(a)
    await classic.connect(b)
    const names = (await classic.listTools()).tools.map((tool) => tool.name)
    await classic.close()

    const index = textOf(await c.callTool({ name: 'api_search', arguments: {} }))
    for (const name of names)
      expect(index).toMatch(new RegExp(`^${name} (— .+ )?\\((leitura|escrita)`, 'm'))
    const execute = (await c.listTools()).tools.find((tool) => tool.name === 'execute')
    expect(execute?.description).toContain(index)

    const declaration = textOf(
      await c.callTool({ name: 'api_search', arguments: { names: ['get_task'] } })
    )
    expect(declaration).toContain('get_task(args: {')
  })

  it('execute chama a tool real e devolve result, logs e calls', async () => {
    const c = await connect(user, 'automatico')
    const { isError, body } = await execute(
      c,
      'console.log("oi"); const info = await pamis.server_info(); return info.status'
    )
    expect(isError).toBe(false)
    expect(body).toMatchObject({
      result: 'ok',
      logs: ['oi'],
      calls: [{ tool: 'server_info', ok: true }],
      truncated: false
    })
  })

  it('erro de script vira isError com code, linha e calls', async () => {
    const c = await connect(user, 'automatico')
    const { isError, body } = await execute(c, 'await pamis.server_info()\nnull.x')
    expect(isError).toBe(true)
    expect(body).toMatchObject({
      code: 'script_error',
      name: 'TypeError',
      line: 2,
      calls: [{ tool: 'server_info', ok: true }]
    })
  })

  it('confirmação só vale em outro execute', async () => {
    const c = await connect(user, 'automatico')
    const first = await execute(c, 'await pamis.apagar_teste({})')
    expect(first.isError).toBe(true)
    expect(first.body).toMatchObject({
      code: 'needs_confirmation',
      preview: { itens: 2 },
      calls: [{ tool: 'apagar_teste', ok: false, code: 'needs_confirmation' }]
    })
    const token = first.body.confirm_token as string

    const second = await execute(
      c,
      `return await pamis.apagar_teste({ confirm_token: '${token}' })`
    )
    expect(second).toMatchObject({ isError: false, body: { result: { apagado: true } } })

    const same = await execute(
      c,
      `try { await pamis.apagar_teste({}) } catch (e) {
        return await pamis.apagar_teste({ confirm_token: e.data.confirm_token })
      }`
    )
    expect(same.body).toMatchObject({ code: 'invalid_token', message: SAME_RUN_TOKEN_MESSAGE })
  })

  it('anexa só as imagens devolvidas no result, até 3', async () => {
    const c = await connect(user, 'automatico')
    const run = async (code: string): Promise<CallToolResult> =>
      (await c.callTool({ name: 'execute', arguments: { code } })) as CallToolResult
    const imagesOf = (result: CallToolResult): string[] =>
      result.content.flatMap((part) => (part.type === 'image' ? [part.data] : []))

    const one = await run('return await pamis.imagem_teste({ n: 1 })')
    expect(JSON.parse(textOf(one)).result).toEqual({ n: 1, image: 'pamis-image:1' })
    expect(imagesOf(one)).toEqual(['PNG1'])
    expect(one.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' })

    expect(imagesOf(await run('await pamis.imagem_teste({ n: 1 }); return 1'))).toEqual([])

    const many = await run(`const r = []
      for (let n = 1; n <= 4; n++) r.push((await pamis.imagem_teste({ n })).image)
      return { r, de_novo: r[1] }`)
    expect(imagesOf(many)).toEqual(['PNG1', 'PNG2', 'PNG3'])

    const fora = await run('await pamis.imagem_teste({ n: 1 }); return "pamis-image:9"')
    expect(imagesOf(fora)).toEqual([])
  })

  it('perguntar é o padrão: execute só lê e execute_write grava', async () => {
    const server = await createCodeModeServer(5, createConfirmStore(), user)
    client = new Client({ name: 'teste', version: '1.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    await client.connect(b)
    const c = client

    expect(c.getInstructions()).toBe(codeModeInstructions('perguntar'))
    const { tools } = await c.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'api_search',
      'execute',
      'execute_write'
    ])
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    expect(byName.get('execute')?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('execute')?.description).toMatch(/^Só leitura/)
    expect(byName.get('execute_write')?.annotations?.readOnlyHint).toBeUndefined()
    expect(byName.get('execute_write')?.description).toMatch(/^Leitura e escrita/)
    const size = JSON.stringify(tools).length
    expect(size).toBeLessThan(JSON.stringify(byName.get('execute')).length * 1.3)

    const read = await execute(c, 'return (await pamis.server_info()).status')
    expect(read).toMatchObject({ isError: false, body: { result: 'ok' } })

    const refused = await execute(c, 'await pamis.server_info(); await pamis.apagar_teste({})')
    expect(refused.isError).toBe(true)
    expect(refused.body).toMatchObject({
      code: 'forbidden',
      calls: [
        { tool: 'server_info', ok: true },
        { tool: 'apagar_teste', ok: false, code: 'forbidden' }
      ]
    })
    expect(refused.body.message).toContain('execute_write')

    const written = await execute(c, 'await pamis.apagar_teste({})', undefined, 'execute_write')
    expect(written.body).toMatchObject({ code: 'needs_confirmation', preview: { itens: 2 } })
    const confirmed = await execute(
      c,
      `return await pamis.apagar_teste({ confirm_token: '${written.body.confirm_token}' })`,
      undefined,
      'execute_write'
    )
    expect(confirmed).toMatchObject({ isError: false, body: { result: { apagado: true } } })
  })

  it('caller de passo direto: delete_tasks e manage_agents não existem e a ação recusada volta forbidden', async () => {
    const c = await connect(step, 'automatico')
    const { body } = await execute(
      c,
      `const kinds = [typeof pamis.manage_agents, typeof pamis.delete_tasks]
      try { await pamis.manage_structure({ entity: 'project', action: 'delete', target: 'x' }) } catch (e) { return [...kinds, e.code] }`
    )
    expect(body.result).toEqual(['undefined', 'undefined', 'forbidden'])
  })

  it('timeout com tool em andamento avisa que ela pode ter sido concluída', async () => {
    const c = await connect(user, 'automatico')
    slow.finished = false
    const { isError, body } = await execute(c, 'await pamis.demorar_teste()', 1)
    expect(isError).toBe(true)
    expect(body).toMatchObject({
      code: 'timeout',
      calls: [{ tool: 'demorar_teste', pending: true }]
    })
    expect(body.message).toContain('demorar_teste pode ter sido concluída')

    slow.release()
    await vi.waitFor(() => expect(slow.finished).toBe(true))
    expect((await execute(c, 'return 1')).body.result).toBe(1)
  })
})
