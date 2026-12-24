import { describe, expect, it } from 'vitest'
import { at, edge, e2eApp, type Json } from './harness'

const { mcp, codeMode, classic, waitRun } = e2eApp()

const execute = async (
  code: string,
  name = 'execute'
): Promise<{ isError: boolean; body: Json }> => {
  const result = await codeMode('tools/call', { name, arguments: { code } })
  return { isError: result.isError === true, body: JSON.parse(result.content[0].text) }
}

describe('modo código (/mcp/code)', () => {
  it('no padrão perguntar lista api_search, execute e execute_write', async () => {
    const { tools } = await codeMode('tools/list', {})
    expect((tools as Json[]).map((tool) => tool.name).sort()).toEqual([
      'api_search',
      'execute',
      'execute_write'
    ])
  })

  it('execute só lê: a escrita falha antes de chegar à tool', async () => {
    const { isError, body } = await execute(`
      await pamis.search_tasks({ search: 'Só leitura E2E' })
      await pamis.create_task({ name: 'Só leitura E2E' })`)
    expect(isError).toBe(true)
    expect(body.code).toBe('forbidden')
    expect(body.message).toContain('execute_write')
    expect(body.calls.map((call: Json) => [call.tool, call.ok])).toEqual([
      ['search_tasks', true],
      ['create_task', false]
    ])
    expect((await mcp('search_tasks', { search: 'Só leitura E2E' })).tasks).toEqual([])
  })

  it('initialize e prompts do modo código pedem api_search e execute; /mcp fica clássico', async () => {
    const init = {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'e2e', version: '1.0.0' }
    }
    const code = await codeMode('initialize', init)
    const plain = await classic('initialize', init)
    expect(code.instructions).toMatch(/^Este servidor da Pamis está no modo código/)
    expect(code.instructions).toContain(plain.instructions)
    expect(plain.instructions).not.toContain('api_search')

    const prompt = await codeMode('prompts/get', { name: 'encerrar', arguments: {} })
    expect(prompt.messages[0].content.text).toContain('método de pamis dentro de execute')
    const classicPrompt = await classic('prompts/get', { name: 'encerrar', arguments: {} })
    expect(classicPrompt.messages[0].content.text).not.toContain('execute')
  })

  it('um script cria a task, abre a sessão e grava o checkpoint', async () => {
    const { isError, body } = await execute(
      `
      const { created } = await pamis.create_task({ name: 'Code Mode E2E' })
      await pamis.work_session({ action: 'start', task_id: created, timer: false })
      await pamis.task_history({ action: 'add', task_id: created, summary: 'checkpoint do script' })
      return created`,
      'execute_write'
    )
    expect(isError).toBe(false)
    expect(body.calls.map((call: Json) => [call.tool, call.ok])).toEqual([
      ['create_task', true],
      ['work_session', true],
      ['task_history', true]
    ])

    const id = body.result as number
    expect((await mcp('get_task', { id })).task.status).toBe('executando')
    const { entries } = await mcp('task_history', { action: 'read', task_id: id })
    const written = (entries as Json[]).filter((entry) => entry.kind !== 'status')
    expect(written).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'checkpoint', summary: 'checkpoint do script' })
      ])
    )
    expect(written.every((entry) => entry.origin === 'mcp')).toBe(true)
  })

  it('apagar só confirma em outro execute', async () => {
    const { created } = await mcp('create_task', { name: 'Apagar pelo modo código' })

    const same = await execute(
      `
      try { await pamis.delete_tasks({ ids: [${created}] }) } catch (e) {
        return await pamis.delete_tasks({ ids: [${created}], confirm_token: e.data.confirm_token })
      }`,
      'execute_write'
    )
    expect(same).toMatchObject({ isError: true, body: { code: 'invalid_token' } })

    const preview = await execute(
      `await pamis.delete_tasks({ ids: [${created}] })`,
      'execute_write'
    )
    expect(preview).toMatchObject({
      isError: true,
      body: { code: 'needs_confirmation', preview: [{ id: created }] }
    })
    const token = preview.body.confirm_token as string

    const confirmed = await execute(
      `return await pamis.delete_tasks({ ids: [${created}], confirm_token: '${token}' })`,
      'execute_write'
    )
    expect(confirmed).toMatchObject({ isError: false, body: { result: { deleted: [created] } } })
    await expect(mcp('get_task', { id: created })).rejects.toThrow(/not_found/)
  })

  it('laço infinito devolve timeout e o app segue respondendo', async () => {
    const { isError, body } = await execute('for (;;) {}')
    expect(isError).toBe(true)
    expect(body.code).toBe('timeout')
    expect(await mcp('server_info', {})).toEqual({ app: 'Pamis', status: 'ok' })
  })

  it('o token de um passo recebe 403', async () => {
    const workflow = await mcp('write_workflow', {
      name: 'E2E modo código',
      graph: {
        nodes: [
          { id: 'inicio', type: 'inicio', position: at(0) },
          { id: 'a', type: 'instrucao', position: at(280), prompt: 'CODE_MODE' },
          { id: 'fim', type: 'fim', position: at(560) }
        ],
        edges: [edge('inicio', 'a'), edge('a', 'fim')]
      }
    })
    const { run_id } = await mcp('run_workflow', { workflow_id: workflow.workflow.id })
    expect((await waitRun(run_id, 'ok')).output).toBe('CODE_MODE 403')
  })
})
