import { describe, expect, it } from 'vitest'
import { e2eApp, type Json } from './harness'

const { mcp, codeMode, query } = e2eApp({
  mcpConfig: { codeMode: true, codeModePermission: 'automatico' }
})

const execute = async (code: string): Promise<{ isError: boolean; body: Json }> => {
  const result = await codeMode('tools/call', { name: 'execute', arguments: { code } })
  return { isError: result.isError === true, body: JSON.parse(result.content[0].text) }
}

describe('E2E-MCP-05 modo código automatico', () => {
  it('lista só api_search e execute', async () => {
    const { tools } = await codeMode('tools/list', {})
    expect((tools as Json[]).map((tool) => tool.name).sort()).toEqual(['api_search', 'execute'])
  })

  it('execute escreve sem aprovação, mas apagar ainda pede confirmação em outro execute', async () => {
    const first = await execute(`
      const { created } = await pamis.create_task({ name: 'Comprar passagem' })
      await pamis.work_session({ action: 'start', task_id: created })
      await pamis.task_history({ action: 'add', task_id: created, summary: 'cotação feita' })
      try { await pamis.delete_tasks({ ids: [created] }) } catch (e) {
        return { created, token: e.data.confirm_token, code: e.code }
      }`)
    expect(first.isError, JSON.stringify(first.body)).toBe(false)
    const { created, token, code } = first.body.result as Json
    expect(code).toBe('needs_confirmation')
    expect(query('SELECT status, is_running FROM tasks WHERE id = ?', [created])).toEqual([
      { status: 'executando', is_running: 1 }
    ])

    const same = await execute(`
      try { await pamis.delete_tasks({ ids: [${created}] }) } catch (e) {
        return await pamis.delete_tasks({ ids: [${created}], confirm_token: e.data.confirm_token })
      }`)
    expect(same).toMatchObject({ isError: true, body: { code: 'invalid_token' } })
    expect(query('SELECT id FROM tasks WHERE id = ?', [created])).toHaveLength(1)

    const confirmed = await execute(
      `return await pamis.delete_tasks({ ids: [${created}], confirm_token: '${token}' })`
    )
    expect(confirmed).toMatchObject({ isError: false, body: { result: { deleted: [created] } } })
    await expect(mcp('get_task', { id: created })).rejects.toThrow(/not_found/)
  })
})
