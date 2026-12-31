import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { ProjectDelivery, ProjectDeliveryPreview } from '@shared/types'
import { createConfirmStore } from '../confirmGuard'
import { fail } from '../reply'
import type { ToolContext } from '../toolContext'
import * as service from '../../projectDeliveryService'
import { registerProjectDeliveryTools } from './projectDelivery'

const PROJECTS: Record<string, number> = { Loja: 7 }
const TEAMS: Record<string, number> = { Squad: 2 }
const WORKFLOWS: Record<string, number> = { Revisar: 3 }
const resolveIn = (rows: Record<string, number>) => (input: string | number) => {
  const id = typeof input === 'number' ? input : rows[input]
  return Object.values(rows).includes(id)
    ? { ok: true, id }
    : { ok: false, response: fail('not_found', 'não encontrado ou ambíguo.') }
}

vi.mock('../../database', () => ({ getProject: (id: number) => ({ id, name: 'Loja' }) }))
vi.mock('./tasks', () => ({
  resolveProject: (input: string | number) => resolveIn(PROJECTS)(input),
  resolveTeam: (input: string | number) => resolveIn(TEAMS)(input),
  resolveWorkflow: (input: string | number) => resolveIn(WORKFLOWS)(input)
}))
vi.mock('../../projectDeliveryService', () => ({
  previewProjectDelivery: vi.fn(),
  startProjectDelivery: vi.fn(),
  getProjectDelivery: vi.fn(),
  listProjectDeliveries: vi.fn(),
  countProjectDeliveries: vi.fn(),
  pauseProjectDelivery: vi.fn(),
  resumeProjectDelivery: vi.fn(),
  stopProjectDelivery: vi.fn()
}))

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function tool(listMaxChars?: number): Handler {
  let handler: Handler | undefined
  const server = {
    registerTool: (_name: string, _def: unknown, h: Handler) => (handler = h)
  } as unknown as McpServer
  registerProjectDeliveryTools(server, {
    caller: { kind: 'user' },
    confirmStore: createConfirmStore(),
    listMaxChars
  } as ToolContext)
  return handler!
}

type Reply = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

function body(result: CallToolResult): Reply {
  const first = result.content[0]
  return JSON.parse(first.type === 'text' ? first.text : '{}')
}

const preview = (extra: Partial<ProjectDeliveryPreview> = {}): ProjectDeliveryPreview => ({
  refusal: null,
  tasks: [{ id: 11, name: 'Catálogo' }],
  waiting: [],
  skipped: [],
  workflows: [{ id: 3, name: 'Revisar' }],
  full_access_dirs: [],
  ...extra
})

const delivery = (extra: Partial<ProjectDelivery> = {}): ProjectDelivery => ({
  id: 40,
  project_id: 7,
  project_name: 'Loja',
  target: { kind: 'team', id: 2, name: 'Squad' },
  status: 'ativa',
  pause_kind: null,
  reason: null,
  pending_dirs: [],
  budget_usd: null,
  cost_usd: 0,
  remaining: 1,
  tasks: [{ task_id: 11, task_name: 'Catálogo', run_id: 90, result: 'andando' }],
  created_at: '2026-12-31 10:00:00',
  ended_at: null,
  ...extra
})

const svc = vi.mocked(service)
const TEAM = { kind: 'team', id: 2 }

beforeEach(() => {
  vi.clearAllMocks()
  svc.previewProjectDelivery.mockReturnValue(preview())
  svc.startProjectDelivery.mockReturnValue(delivery())
  svc.getProjectDelivery.mockReturnValue(delivery())
})

describe('project_delivery: preview e start', () => {
  it('preview resolve projeto e time pelo nome e devolve a prévia', async () => {
    const reply = body(await tool()({ action: 'preview', project: 'Loja', team: 'Squad' }))

    expect(svc.previewProjectDelivery).toHaveBeenCalledWith(7, TEAM)
    expect(reply.tasks).toEqual([{ id: 11, name: 'Catálogo' }])
  })

  it('exige um alvo só: time ou workflow', async () => {
    const call = tool()
    const none = body(await call({ action: 'start', project: 'Loja' }))
    const both = body(await call({ action: 'start', project: 'Loja', team: 2, workflow: 3 }))

    expect([none.code, both.code]).toEqual(['validation', 'validation'])
    expect(svc.startProjectDelivery).not.toHaveBeenCalled()
  })

  it('projeto ou alvo que não existe não chega ao serviço', async () => {
    const call = tool()
    expect(body(await call({ action: 'start', project: 'Outro', team: 2 })).code).toBe('not_found')
    expect(body(await call({ action: 'start', project: 7, workflow: 'x' })).code).toBe('not_found')
    expect(svc.previewProjectDelivery).not.toHaveBeenCalled()
  })

  it('start sem acesso total começa direto, sem teto e sem planejar quando há tarefa', async () => {
    const reply = body(await tool()({ action: 'start', project: 7, workflow: 'Revisar' }))

    expect(svc.startProjectDelivery).toHaveBeenCalledWith({
      project_id: 7,
      target: { kind: 'workflow', id: 3 },
      plan_first: false,
      budget_usd: null,
      confirmed_dirs: []
    })
    expect(reply).toMatchObject({ id: 40, status: 'ativa', route: '/project/7' })
  })

  it('sem plan_first, planeja antes quando nenhuma tarefa pode entrar', async () => {
    svc.previewProjectDelivery.mockReturnValue(preview({ tasks: [] }))
    const call = tool()

    await call({ action: 'start', project: 7, team: 2, budget_usd: 1.5 })
    await call({ action: 'start', project: 7, team: 2, plan_first: false })

    expect(svc.startProjectDelivery.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ plan_first: true, budget_usd: 1.5 }),
      expect.objectContaining({ plan_first: false })
    ])
  })

  it('a recusa do serviço volta como erro', async () => {
    svc.startProjectDelivery.mockImplementation(() => {
      throw new Error('Este projeto já tem uma entrega aberta. Encerre-a para entregar de novo.')
    })
    const reply = body(await tool()({ action: 'start', project: 7, team: 2 }))

    expect(reply).toMatchObject({ code: 'app_state' })
    expect(reply.message).toContain('já tem uma entrega aberta')
  })
})

describe('project_delivery: acesso total', () => {
  const dirs = ['/repo/loja', '/repo/site']
  const args = { action: 'start', project: 7, team: 2 }

  beforeEach(() => svc.previewProjectDelivery.mockReturnValue(preview({ full_access_dirs: dirs })))

  it('sem confirm_token devolve as pastas e avisa das perguntas Confirmar, sem começar', async () => {
    const reply = body(await tool()(args))

    expect(reply.code).toBe('needs_confirmation')
    expect(reply.confirm_token).toEqual(expect.any(String))
    expect(reply.preview.dirs).toEqual(dirs)
    expect(reply.message).toContain('/repo/loja')
    expect(reply.message).toContain('/repo/site')
    expect(reply.message).toMatch(/perguntas Confirmar.+respondidas Sim/)
    expect(svc.startProjectDelivery).not.toHaveBeenCalled()
  })

  it('com o token, confirma exatamente as pastas da prévia', async () => {
    const call = tool()
    const { confirm_token } = body(await call(args))

    const reply = body(await call({ ...args, confirm_token }))

    expect(reply.id).toBe(40)
    expect(svc.startProjectDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ confirmed_dirs: dirs })
    )
  })

  it('pasta que muda entre as duas chamadas invalida o token', async () => {
    const call = tool()
    const { confirm_token } = body(await call(args))
    svc.previewProjectDelivery.mockReturnValue(
      preview({ full_access_dirs: [...dirs, '/repo/nova'] })
    )

    const reply = body(await call({ ...args, confirm_token }))

    expect(reply.code).toBe('invalid_token')
    expect(svc.startProjectDelivery).not.toHaveBeenCalled()
  })

  it('o token de uma entrega não serve para outro alvo nem outro teto', async () => {
    const call = tool()
    const first = body(await call(args)).confirm_token
    expect(
      body(await call({ ...args, team: undefined, workflow: 3, confirm_token: first })).code
    ).toBe('invalid_token')
    const second = body(await call(args)).confirm_token
    expect(body(await call({ ...args, budget_usd: 9, confirm_token: second })).code).toBe(
      'invalid_token'
    )
    expect(svc.startProjectDelivery).not.toHaveBeenCalled()
  })
})

describe('project_delivery: acompanhar', () => {
  it('get devolve a última entrega do projeto com a rota', async () => {
    const reply = body(await tool()({ action: 'get', project: 'Loja' }))

    expect(svc.getProjectDelivery).toHaveBeenCalledWith(7)
    expect(reply).toMatchObject({ id: 40, route: '/project/7', tasks: [{ task_id: 11 }] })
  })

  it('projeto sem entrega', async () => {
    svc.getProjectDelivery.mockReturnValue(null)
    for (const action of ['get', 'pause', 'stop']) {
      expect(body(await tool()({ action, project: 7 })).code).toBe('not_found')
    }
    expect(svc.pauseProjectDelivery).not.toHaveBeenCalled()
  })

  it('pause e stop agem na entrega do projeto', async () => {
    svc.pauseProjectDelivery.mockReturnValue(delivery({ status: 'pausada', pause_kind: 'usuario' }))
    svc.stopProjectDelivery.mockReturnValue(delivery({ status: 'encerrada' }))
    const call = tool()

    expect(body(await call({ action: 'pause', project: 7 })).status).toBe('pausada')
    expect(body(await call({ action: 'stop', project: 7 })).status).toBe('encerrada')
    expect(svc.pauseProjectDelivery).toHaveBeenCalledWith(40)
    expect(svc.stopProjectDelivery).toHaveBeenCalledWith(40)
  })

  it('list filtra por time ou workflow, pagina e diz o total', async () => {
    svc.listProjectDeliveries.mockReturnValue([delivery(), delivery({ id: 39 })])
    svc.countProjectDeliveries.mockReturnValue(5)

    const reply = body(await tool()({ action: 'list', team: 'Squad', open: true, limit: 2 }))

    expect(svc.listProjectDeliveries).toHaveBeenCalledWith({
      team_id: 2,
      open: true,
      limit: 2,
      offset: 0
    })
    expect(svc.countProjectDeliveries).toHaveBeenCalledWith({ team_id: 2, open: true })
    expect(reply).toMatchObject({ total: 5, next_offset: 2 })
    expect(reply.deliveries.map((d: { id: number }) => d.id)).toEqual([40, 39])
    expect(reply.deliveries[0]).toMatchObject({ route: '/project/7', done: 0 })
    expect(reply.deliveries[0].tasks).toBeUndefined()
  })

  it('list corta pelo tamanho da resposta e diz como pegar o resto', async () => {
    svc.listProjectDeliveries.mockReturnValue([
      delivery(),
      delivery({ id: 39 }),
      delivery({ id: 38 })
    ])
    svc.countProjectDeliveries.mockReturnValue(3)

    const reply = body(await tool(300)({ action: 'list' }))

    expect(reply.deliveries).toHaveLength(1)
    expect(reply.next_offset).toBe(1)
    expect(reply.hint).toContain('offset=1')
  })
})

describe('project_delivery: resume', () => {
  it('exige resume e passa o teto novo', async () => {
    svc.getProjectDelivery.mockReturnValue(delivery({ status: 'pausada', pause_kind: 'teto' }))
    svc.resumeProjectDelivery.mockReturnValue(delivery())
    const call = tool()

    expect(body(await call({ action: 'resume', project: 7 })).code).toBe('validation')
    await call({ action: 'resume', project: 7, resume: 'continuar', budget_usd: 3 })

    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'continuar', { budget_usd: 3 })
  })

  it('pular depois de uma falha não pede confirmação', async () => {
    svc.getProjectDelivery.mockReturnValue(delivery({ status: 'pausada', pause_kind: 'falha' }))
    svc.resumeProjectDelivery.mockReturnValue(delivery())

    await tool()({ action: 'resume', project: 7, resume: 'pular' })

    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'pular', {})
  })

  it('pasta pendente pede confirmação com as pastas e só o token as confirma', async () => {
    const pending = ['/repo/nova']
    const paused = delivery({ status: 'pausada', pause_kind: 'pasta', pending_dirs: pending })
    svc.getProjectDelivery.mockReturnValue(paused)
    svc.resumeProjectDelivery.mockReturnValue(delivery())
    const call = tool()
    const args = { action: 'resume', project: 7, resume: 'continuar' }

    const asked = body(await call(args))
    expect(asked.code).toBe('needs_confirmation')
    expect(asked.preview.dirs).toEqual(pending)
    expect(asked.message).toContain('/repo/nova')
    expect(svc.resumeProjectDelivery).not.toHaveBeenCalled()

    svc.getProjectDelivery.mockReturnValue({ ...paused, pending_dirs: ['/repo/outra'] })
    expect(body(await call({ ...args, confirm_token: asked.confirm_token })).code).toBe(
      'invalid_token'
    )

    svc.getProjectDelivery.mockReturnValue(paused)
    const { confirm_token } = body(await call(args))
    await call({ ...args, confirm_token })
    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'continuar', {
      confirmed_dirs: pending
    })
  })

  it('repetir com pasta que falta confirmar: a primeira resposta já pede a confirmação e diz que não rodou', async () => {
    const pending = ['/repo/nova']
    const failed = delivery({ status: 'pausada', pause_kind: 'falha', reason: 'quebrou' })
    const asking = { ...failed, pending_dirs: pending }
    svc.getProjectDelivery.mockReturnValue(failed)
    svc.resumeProjectDelivery.mockReturnValue(asking)
    const call = tool()
    const args = { action: 'resume', project: 7, resume: 'repetir' }

    const asked = body(await call(args))

    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'repetir', {})
    expect(asked.code).toBe('needs_confirmation')
    expect(asked.preview.dirs).toEqual(pending)
    expect(asked.message).toMatch(/A tarefa não rodou.+falta confirmar/)
    expect(asked.message).toContain('/repo/nova')

    svc.getProjectDelivery.mockReturnValue(asking)
    svc.resumeProjectDelivery.mockClear()
    svc.resumeProjectDelivery.mockReturnValue(delivery())
    const done = body(await call({ ...args, confirm_token: asked.confirm_token }))

    expect(done.status).toBe('ativa')
    expect(svc.resumeProjectDelivery).toHaveBeenCalledTimes(1)
    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'repetir', {
      confirmed_dirs: pending
    })
  })

  it('repetir de novo sem o token não roda nada e pede a confirmação outra vez', async () => {
    svc.getProjectDelivery.mockReturnValue(
      delivery({ status: 'pausada', pause_kind: 'falha', pending_dirs: ['/repo/nova'] })
    )

    const asked = body(await tool()({ action: 'resume', project: 7, resume: 'repetir' }))

    expect(asked.code).toBe('needs_confirmation')
    expect(asked.message).toMatch(/A tarefa não rodou.+falta confirmar/)
    expect(svc.resumeProjectDelivery).not.toHaveBeenCalled()
  })

  it('pular com pasta pendente de uma falha não pede confirmação nem confirma pasta', async () => {
    svc.getProjectDelivery.mockReturnValue(
      delivery({ status: 'pausada', pause_kind: 'falha', pending_dirs: ['/repo/nova'] })
    )
    svc.resumeProjectDelivery.mockReturnValue(delivery())

    const reply = body(await tool()({ action: 'resume', project: 7, resume: 'pular' }))

    expect(reply.status).toBe('ativa')
    expect(svc.resumeProjectDelivery).toHaveBeenCalledWith(40, 'pular', {})
  })
})
