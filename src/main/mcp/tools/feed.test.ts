import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { FeedItem } from '@shared/types'
import type { McpCaller } from '../auth'
import { createConfirmStore } from '../confirmGuard'
import { stepRefusal } from '../stepPolicy'
import type { ToolContext } from '../toolContext'
import * as feed from '../../feedService'
import { registerFeedTools, waitForAnswer } from './feed'

vi.mock('../../database', () => ({
  feedDb: () => ({}),
  workflowDb: () => ({})
}))
vi.mock('../../feedQueries', () => ({
  missingFeedLink: (_db: unknown, links: { task_id?: number; run_id?: number }) =>
    links.task_id === 99
      ? 'Task 99 não existe.'
      : links.run_id === 98
        ? 'Execução 98 não existe.'
        : null
}))
vi.mock('../../workflowQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../workflowQueries')>()),
  getRun: () => ({ workflow_id: 4 }),
  runTreeIds: () => [3, 4]
}))
vi.mock('../../feedService', () => ({
  publishFeed: vi.fn((input) => ({ id: 10, ...input })),
  listFeed: vi.fn(() => []),
  countFeed: vi.fn(() => ({ total: 9, unread: 7, pending: 1 })),
  getFeedItem: vi.fn(),
  markFeed: vi.fn(() => 7),
  answerFeed: vi.fn(),
  deleteFeed: vi.fn(() => 1)
}))

type Handler = (args: Record<string, unknown>, extra?: unknown) => Promise<CallToolResult>

const step: McpCaller = { kind: 'step', runId: 3, stepId: 30, memberId: 5, teamId: 9, depth: 0 }

function feedTool(caller: McpCaller = { kind: 'user' }): Handler {
  let handler: Handler | null = null
  const server = {
    registerTool: (_name: string, _def: unknown, h: Handler) => (handler = h)
  } as unknown as McpServer
  registerFeedTools(server, {
    caller,
    bulkThreshold: 5,
    confirmStore: createConfirmStore()
  } as ToolContext)
  return handler!
}

function body(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const question = (over: Partial<FeedItem> = {}): FeedItem =>
  ({ id: 8, kind: 'confirmar', ask_state: 'aguardando', answer: null, ...over }) as FeedItem

const extra = { signal: new AbortController().signal, sendNotification: vi.fn() }

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.useRealTimers())

describe('feed publish', () => {
  it('publica com origem mcp, sub_origin e a rota do projeto', async () => {
    const result = await feedTool()({
      action: 'publish',
      kind: 'texto',
      title: 'Qual nome?',
      sub_origin: 'Claude Code',
      project_id: 2
    })
    expect(feed.publishFeed).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: 'mcp',
        kind: 'texto',
        sub_origin: 'Claude Code',
        route: '/project/2'
      })
    )
    expect(body(result).item).toMatchObject({ id: 10 })
  })

  it('recusa vínculo inexistente sem publicar', async () => {
    const task = await feedTool()({ action: 'publish', title: 'x', task_id: 99 })
    expect(body(task)).toMatchObject({ code: 'not_found', message: 'Task 99 não existe.' })
    const run = await feedTool()({ action: 'publish', title: 'x', run_id: 98 })
    expect(body(run)).toMatchObject({ code: 'not_found', message: 'Execução 98 não existe.' })
    expect(feed.publishFeed).not.toHaveBeenCalled()
  })

  it('pelo passo vira origem workflow com execução, passo, membro e workflow', async () => {
    await feedTool(step)({ action: 'publish', title: 'Pronto' })
    expect(feed.publishFeed).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: 'workflow',
        run_id: 3,
        step_id: 30,
        member_id: 5,
        team_id: 9,
        workflow_id: 4,
        route: '/workflows/runs/3'
      })
    )
  })
})

describe('feed list e mark', () => {
  it('lista com os filtros e devolve as contagens', async () => {
    const result = await feedTool()({ action: 'list', origin: 'mcp', unread: true, limit: 10 })
    expect(feed.listFeed).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'mcp', unread: true, limit: 10 })
    )
    expect(body(result).counts).toEqual({ total: 9, unread: 7, pending: 1 })
  })

  it('marcar todos acima do limite pede confirm_token', async () => {
    const tool = feedTool()
    const first = body(await tool({ action: 'mark', all: true }))
    expect(first.code).toBe('needs_confirmation')
    expect(feed.markFeed).not.toHaveBeenCalled()

    const second = body(
      await tool({ action: 'mark', all: true, confirm_token: first.confirm_token })
    )
    expect(feed.markFeed).toHaveBeenCalledWith('all', true)
    expect(second).toEqual({ changed: 7 })
  })

  it('marca ids como não lidos sem confirmação', async () => {
    await feedTool()({ action: 'mark', ids: [1, 2], read: false })
    expect(feed.markFeed).toHaveBeenCalledWith([1, 2], false)
  })
})

describe('feed pelo passo', () => {
  it('lista e lê só o que é da árvore da execução dele', async () => {
    await feedTool(step)({ action: 'list', state: 'aguardando' })
    expect(feed.listFeed).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'aguardando', run_ids: [3, 4] })
    )

    vi.mocked(feed.getFeedItem).mockReturnValue(question({ run_id: 7 }))
    expect(body(await feedTool(step)({ action: 'get', id: 8 })).code).toBe('forbidden')
    vi.mocked(feed.getFeedItem).mockReturnValue(question({ run_id: null }))
    expect(body(await feedTool(step)({ action: 'get', id: 8 })).code).toBe('forbidden')
    vi.mocked(feed.getFeedItem).mockReturnValue(question({ run_id: 4 }))
    expect(body(await feedTool(step)({ action: 'get', id: 8 })).item).toMatchObject({ id: 8 })
  })

  it('o usuário lista pela execução sem limite de árvore', async () => {
    await feedTool()({ action: 'list', run_id: 7 })
    expect(feed.listFeed).toHaveBeenCalledWith(
      expect.not.objectContaining({ run_ids: expect.anything() })
    )
    expect(feed.listFeed).toHaveBeenCalledWith(expect.objectContaining({ run_id: 7 }))
  })
})

describe('feed answer', () => {
  it('sempre com rules grava as regras; fora disso, rules é recusado', async () => {
    const ask = { kind: 'permissao', permission_rule: 'Bash(git log -3 && npm test)' } as const
    vi.mocked(feed.getFeedItem).mockReturnValue(question(ask))
    const got = body(await feedTool()({ action: 'get', id: 8 }))
    expect(got.suggested_rules).toEqual(['Bash(git log *)', 'Bash(npm test *)'])

    const rules = ['git log *', 'Bash(npm test *)']
    await feedTool()({ action: 'answer', id: 8, answer: 'sempre', rules })
    expect(feed.answerFeed).toHaveBeenCalledWith(8, 'sempre', [
      'Bash(git log *)',
      'Bash(npm test *)'
    ])

    vi.mocked(feed.answerFeed).mockClear()
    const refused = async (args: Record<string, unknown>): Promise<unknown> =>
      body(await feedTool()({ action: 'answer', id: 8, ...args })).code
    expect(await refused({ answer: 'permitir', rules })).toBe('validation')
    expect(await refused({ answer: 'sempre', rules: ['--perigo'] })).toBe('validation')
    vi.mocked(feed.getFeedItem).mockReturnValue(question({ ...ask, permission_rule: null }))
    expect(await refused({ answer: 'sempre', rules })).toBe('validation')
    expect(feed.answerFeed).not.toHaveBeenCalled()
  })

  it('valida a resposta pelo tipo da pergunta', async () => {
    vi.mocked(feed.getFeedItem).mockReturnValue(question())
    const result = await feedTool()({ action: 'answer', id: 8, answer: 'talvez' })
    expect(body(result).code).toBe('validation')
    expect(feed.answerFeed).not.toHaveBeenCalled()

    await feedTool()({ action: 'answer', id: 8, answer: 'sim' })
    expect(feed.answerFeed).toHaveBeenCalledWith(8, 'sim')
  })

  it('o passo não responde nem aprova permissão, mas publica e lê', () => {
    expect(stepRefusal('feed', { action: 'answer', id: 8, answer: 'sim' })).not.toBeNull()
    expect(stepRefusal('feed', { action: 'publish', title: 'x' })).toBeNull()
    expect(stepRefusal('feed', { action: 'wait', id: 8 })).toBeNull()
  })
})

describe('feed delete', () => {
  it('sempre pede confirm_token, com quantos apagam e quantos ficam bloqueados', async () => {
    vi.mocked(feed.getFeedItem).mockImplementation((id) =>
      id === 8
        ? question({ run_id: 3 })
        : id === 9
          ? question({ id: 9, ask_state: null, run_id: null })
          : null
    )
    const tool = feedTool()
    const first = body(await tool({ action: 'delete', ids: [9, 8, 77] }))
    expect(first.code).toBe('needs_confirmation')
    expect(first.preview).toEqual({ deletes: 1, blocked: [8], missing: 1 })
    expect(feed.deleteFeed).not.toHaveBeenCalled()

    const second = body(
      await tool({ action: 'delete', ids: [8, 9, 77], confirm_token: first.confirm_token })
    )
    expect(feed.deleteFeed).toHaveBeenCalledWith([8, 9, 77])
    expect(second).toEqual({ deleted: 1, kept: 2 })
  })

  it('o passo não apaga', () => {
    expect(stepRefusal('feed', { action: 'delete', ids: [8] })).not.toBeNull()
  })
})

describe('feed wait', () => {
  it('devolve a resposta quando chega', async () => {
    vi.useFakeTimers()
    vi.mocked(feed.getFeedItem)
      .mockReturnValueOnce(question())
      .mockReturnValueOnce(question())
      .mockReturnValue(question({ ask_state: 'respondida', answer: 'sim' }))
    const pending = feedTool()({ action: 'wait', id: 8, timeout_seconds: 60 }, extra)
    await vi.advanceTimersByTimeAsync(2000)
    expect(body(await pending)).toMatchObject({ still_waiting: false, answer: 'sim' })
  })

  it('estoura o limite e diz que ainda aguarda', async () => {
    vi.useFakeTimers()
    vi.mocked(feed.getFeedItem).mockReturnValue(question())
    const pending = feedTool()({ action: 'wait', id: 8, timeout_seconds: 2 }, extra)
    await vi.advanceTimersByTimeAsync(2000)
    expect(body(await pending)).toMatchObject({ still_waiting: true })
  })

  it('recusa esperar item que não é pergunta', async () => {
    vi.mocked(feed.getFeedItem).mockReturnValue(question({ kind: 'informativo', ask_state: null }))
    const result = await feedTool()({ action: 'wait', id: 8 }, extra)
    expect(body(result).code).toBe('validation')
  })

  it('avisa o progresso a cada 30 s', async () => {
    vi.useFakeTimers()
    const onProgress = vi.fn()
    const pending = waitForAnswer(() => question(), 61_000, {
      signal: new AbortController().signal,
      onProgress
    })
    await vi.advanceTimersByTimeAsync(61_000)
    await pending
    expect(onProgress).toHaveBeenCalledTimes(2)
  })
})
