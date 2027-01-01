import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { McpCaller } from '../auth'
import type { ToolContext } from '../toolContext'
import * as runner from '../../workflowRunner'
import { childCallOptions, registerTeamTools } from './teams'

vi.mock('../../workflowRunner', () => ({
  teamOverview: vi.fn(),
  delegateToMember: vi.fn(),
  askUser: vi.fn()
}))

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<CallToolResult>

const step: McpCaller = { kind: 'step', runId: 1, stepId: 2, memberId: 5, teamId: 9, depth: 0 }

function tools(caller: McpCaller): Map<string, Handler> {
  const registered = new Map<string, Handler>()
  const server = {
    registerTool: (name: string, _def: unknown, handler: Handler) => registered.set(name, handler)
  } as unknown as McpServer
  registerTeamTools(server, { caller } as ToolContext)
  return registered
}

function body(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const extra = (
  progressToken?: string
): {
  signal: AbortSignal
  _meta: { progressToken: string } | undefined
  sendNotification: ReturnType<typeof vi.fn>
} => ({
  signal: new AbortController().signal,
  _meta: progressToken ? { progressToken } : undefined,
  sendNotification: vi.fn().mockResolvedValue(undefined)
})

beforeEach(() => vi.clearAllMocks())

describe('registerTeamTools', () => {
  it('só existe para o token do passo', () => {
    expect(tools({ kind: 'user' }).size).toBe(0)
    expect([...tools(step).keys()]).toEqual(['my_team', 'delegate_to_member'])
  })

  it('ask_user só aparece para o membro em modo iterativo', () => {
    expect([...tools({ ...step, iterative: true }).keys()]).toEqual([
      'my_team',
      'delegate_to_member',
      'ask_user'
    ])
  })

  it('ask_user devolve a resposta do Feed', async () => {
    const caller = { ...step, iterative: true }
    vi.mocked(runner.askUser).mockResolvedValue({
      state: 'respondida',
      answer: 'sim',
      message: 'O usuário respondeu sim.'
    })
    const input = { kind: 'confirmar', question: 'Publico a tela nova?' }
    const result = await tools(caller).get('ask_user')!(input, extra())
    expect(runner.askUser).toHaveBeenCalledWith(caller, input, expect.anything())
    expect(body(result)).toMatchObject({ state: 'respondida', answer: 'sim' })
  })

  it('ask_user recusado vira erro da tool', async () => {
    vi.mocked(runner.askUser).mockRejectedValue(
      new Error('O modo iterativo deste membro está desligado: decida sozinho e siga.')
    )
    const result = await tools({ ...step, iterative: true }).get('ask_user')!(
      { kind: 'texto', question: 'Qual cor?' },
      extra()
    )
    expect(result.isError).toBe(true)
  })

  it('my_team devolve a visão do runner', async () => {
    vi.mocked(runner.teamOverview).mockReturnValue({ depth: 0 } as never)
    const result = await tools(step).get('my_team')!({})
    expect(runner.teamOverview).toHaveBeenCalledWith(step)
    expect(body(result)).toEqual({ depth: 0 })
  })

  it('delegate_to_member devolve a saída do subordinado', async () => {
    vi.mocked(runner.delegateToMember).mockResolvedValue({
      step_id: 30,
      member_id: 6,
      role: 'Engenheiro',
      ok: true,
      output: 'pronto',
      error: null,
      cost_usd: 0.01
    })
    const result = await tools(step).get('delegate_to_member')!(
      { member: 'Engenheiro', instruction: 'faça' },
      extra()
    )
    expect(runner.delegateToMember).toHaveBeenCalledWith(
      step,
      'Engenheiro',
      'faça',
      expect.any(Object)
    )
    expect(body(result)).toMatchObject({ step_id: 30, output: 'pronto' })
  })

  it('delegação estacionada volta como sucesso, com o aviso para encerrar a vez', async () => {
    vi.mocked(runner.delegateToMember).mockResolvedValue({
      step_id: 30,
      member_id: 6,
      role: 'Engenheiro',
      ok: true,
      output: null,
      error: null,
      cost_usd: 0,
      parked: true,
      message: 'Engenheiro ainda está trabalhando.'
    })
    const result = await tools(step).get('delegate_to_member')!(
      { member: 6, instruction: 'faça' },
      extra()
    )
    expect(result.isError).toBeFalsy()
    expect(body(result)).toMatchObject({
      step_id: 30,
      parked: true,
      message: 'Engenheiro ainda está trabalhando.'
    })
  })

  it('falha do subordinado volta como erro para o chefe decidir', async () => {
    vi.mocked(runner.delegateToMember).mockResolvedValue({
      step_id: 30,
      member_id: 6,
      role: 'Engenheiro',
      ok: false,
      output: null,
      error: 'quebrou',
      cost_usd: 0
    })
    const result = await tools(step).get('delegate_to_member')!(
      { member: 6, instruction: 'faça' },
      extra()
    )
    expect(result.isError).toBe(true)
    expect(body(result).message).toContain('Engenheiro não concluiu: quebrou')
    expect(body(result).message).toContain('entregue o resultado com o que você tem')
  })

  it('recusa da regra vira erro com o motivo', async () => {
    vi.mocked(runner.delegateToMember).mockRejectedValue(new Error('Sem subordinados.'))
    const result = await tools(step).get('delegate_to_member')!(
      { member: 6, instruction: 'faça' },
      extra()
    )
    expect(body(result)).toMatchObject({ code: 'app_state', message: 'Sem subordinados.' })
  })
})

describe('childCallOptions', () => {
  it('manda progresso só quando o cliente pediu', () => {
    const withToken = extra('p1')
    const opts = childCallOptions(withToken as never)
    opts.onProgress('trabalhando')
    opts.onProgress('trabalhando')
    expect(withToken.sendNotification).toHaveBeenLastCalledWith({
      method: 'notifications/progress',
      params: { progressToken: 'p1', progress: 2, message: 'trabalhando' }
    })
    expect(opts.signal).toBe(withToken.signal)

    const without = extra()
    childCallOptions(without as never).onProgress('x')
    expect(without.sendNotification).not.toHaveBeenCalled()
  })
})
