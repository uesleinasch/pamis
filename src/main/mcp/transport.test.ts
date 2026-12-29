import http from 'http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpConfig } from './config'
import type { ConfirmStore } from './confirmGuard'
import * as mcpServer from './server'
import { PROMPT_NAMES } from './prompts'
import { isAuthorized, stepTokens } from './auth'
import {
  isMcpRunning,
  mcpAddress,
  setCodeModePermission,
  startMcpServer,
  stopMcpServer
} from './transport'

vi.mock('./server', async (importOriginal) => {
  const original = await importOriginal<typeof import('./server')>()
  return { ...original, createMcpServer: vi.fn(original.createMcpServer) }
})

const TOKEN = 'a'.repeat(64)

function buildConfig(port: number): McpConfig {
  return {
    enabled: true,
    port,
    token: TOKEN,
    bulkThreshold: 5,
    codeMode: false,
    codeModePermission: 'perguntar'
  }
}

describe('isAuthorized', () => {
  it('aceita o token correto com o prefixo Bearer', () => {
    expect(isAuthorized(`Bearer ${TOKEN}`, TOKEN)).toBe(true)
  })

  it('recusa header ausente', () => {
    expect(isAuthorized(undefined, TOKEN)).toBe(false)
  })

  it('recusa token errado do mesmo tamanho', () => {
    expect(isAuthorized(`Bearer ${'b'.repeat(64)}`, TOKEN)).toBe(false)
  })

  it('recusa token de tamanho diferente sem estourar', () => {
    expect(isAuthorized('Bearer curto', TOKEN)).toBe(false)
  })

  it('recusa esquema diferente de Bearer', () => {
    expect(isAuthorized(`Basic ${TOKEN}`, TOKEN)).toBe(false)
  })

  it('recusa token vazio configurado', () => {
    expect(isAuthorized('Bearer ', '')).toBe(false)
  })
})

describe('startMcpServer', () => {
  afterEach(async () => {
    await stopMcpServer()
  })

  it('devolve a mesma promise em curso para chamadas concorrentes', async () => {
    const config = buildConfig(0)
    const first = startMcpServer(config)
    const second = startMcpServer(config)

    expect(second).toBe(first)
    await first
    expect(isMcpRunning()).toBe(true)
  })

  it('libera para nova tentativa depois de uma falha de bind', async () => {
    const blocker = http.createServer()
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
    const address = blocker.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0

    await expect(startMcpServer(buildConfig(port))).rejects.toThrow()
    expect(isMcpRunning()).toBe(false)

    await new Promise<void>((resolve) => blocker.close(() => resolve()))
    await startMcpServer(buildConfig(port))
    expect(isMcpRunning()).toBe(true)
  })

  it('para mesmo com uma requisição aberta', async () => {
    await startMcpServer(buildConfig(0))
    const port = Number(mcpAddress()?.split(':')[1])
    const pending = http.request({
      host: '127.0.0.1',
      port,
      path: '/mcp',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'Content-Length': '1000'
      }
    })
    pending.on('error', () => undefined)
    pending.write('{')
    await new Promise((resolve) => setTimeout(resolve, 100))

    const outcome = await Promise.race([
      stopMcpServer().then(() => 'parou'),
      new Promise((resolve) => setTimeout(() => resolve('travou'), 1000))
    ])
    pending.destroy()
    expect(outcome).toBe('parou')
  })
})

describe('rota /hook', () => {
  afterEach(async () => {
    await stopMcpServer()
  })

  const post = async (token: string, body: string): Promise<number> => {
    const response = await fetch(`http://${mcpAddress()}/hook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body
    })
    return response.status
  }

  it('recusa sem token, token de passo, corpo inválido e corpo grande demais', async () => {
    await startMcpServer(buildConfig(0))
    const step = stepTokens.issue({ runId: 1, stepId: 1, memberId: null, teamId: null, depth: 0 })
    const event = { hook_event_name: 'SubagentStart', session_id: 's', cwd: '/repo' }
    try {
      expect(await post('errado', JSON.stringify(event))).toBe(401)
      expect(await post(step, JSON.stringify(event))).toBe(403)
    } finally {
      stepTokens.revoke(step)
    }
    for (const invalid of [
      '',
      '{',
      JSON.stringify({ ...event, hook_event_name: 'Stop' }),
      JSON.stringify({ ...event, hook_event_name: 'SessionStart' }),
      JSON.stringify({ ...event, session_id: 'a b' }),
      JSON.stringify({ ...event, cwd: 'relativa' }),
      JSON.stringify({ ...event, hook_event_name: 'PostToolUse', tool_name: 'Read' }),
      JSON.stringify({
        ...event,
        hook_event_name: 'PostToolUse',
        tool_name: 'Bash',
        file_path: '/repo/a'
      })
    ]) {
      expect(await post(TOKEN, invalid)).toBe(400)
    }
    expect(await post(TOKEN, 'x'.repeat(20_000))).toBe(413)
  })
})

describe('integração HTTP', () => {
  const PORT = 48765

  afterEach(async () => {
    await stopMcpServer()
  })

  it('atende duas chamadas initialize e um tools/list em sequência', async () => {
    await startMcpServer(buildConfig(PORT))

    const url = `http://127.0.0.1:${PORT}/mcp`
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${TOKEN}`
    }
    const initializeBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'transport-test', version: '1.0.0' }
      }
    })

    const firstInitialize = await fetch(url, { method: 'POST', headers, body: initializeBody })
    expect(firstInitialize.status).toBe(200)
    await firstInitialize.text()

    const secondInitialize = await fetch(url, { method: 'POST', headers, body: initializeBody })
    expect(secondInitialize.status).toBe(200)
    await secondInitialize.text()

    const toolsListResponse = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    })
    expect(toolsListResponse.status).toBe(200)

    const body = await toolsListResponse.text()
    const dataLine = body.split('\n').find((line) => line.startsWith('data: '))
    const payload = JSON.parse((dataLine ?? '').slice('data: '.length))
    expect(payload.result.tools.map((t: { name: string }) => t.name)).toEqual(
      expect.arrayContaining([
        'list_workflows',
        'workflow_guide',
        'parallel_guide',
        'task_capsule',
        'task_findings',
        'task_graph',
        'project_memory',
        'manage_agents',
        'manage_teams',
        'write_workflow'
      ])
    )
  })
})

describe('prompts', () => {
  // Porta própria: o fetch guarda a conexão keep-alive do teste anterior, que morre com o servidor.
  const PORT = 48767

  afterEach(async () => {
    await stopMcpServer()
  })

  it('lista os prompts e devolve o texto de um deles', async () => {
    await startMcpServer(buildConfig(PORT))

    const url = `http://127.0.0.1:${PORT}/mcp`
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${TOKEN}`
    }
    const call = async (method: string, params: unknown): Promise<{ result: never }> => {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      })
      const body = await response.text()
      const dataLine = body.split('\n').find((line) => line.startsWith('data: '))
      return JSON.parse((dataLine ?? '').slice('data: '.length))
    }

    const list = (await call('prompts/list', {})) as { result: { prompts: { name: string }[] } }
    expect(list.result.prompts.map((prompt) => prompt.name).sort()).toEqual(
      [...PROMPT_NAMES].sort()
    )

    const got = (await call('prompts/get', {
      name: 'retomar',
      arguments: { task_id: '42' }
    })) as { result: { messages: { content: { text: string } }[] } }
    expect(got.result.messages[0].content.text).toContain('task_id=42')
  })
})

describe('confirmação entre requisições', () => {
  const PORT = 48766

  afterEach(async () => {
    await stopMcpServer()
  })

  it('o token emitido numa requisição vale na seguinte', async () => {
    const createMcpServer = vi.mocked(mcpServer.createMcpServer)
    createMcpServer.mockClear()
    await startMcpServer(buildConfig(PORT))

    const initialize = (): Promise<Response> =>
      fetch(`http://127.0.0.1:${PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${TOKEN}`
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'transport-test', version: '1.0.0' }
          }
        })
      }).then((response) => response.text())

    await initialize()
    await initialize()

    const [primeira, segunda] = createMcpServer.mock.calls.map(
      (args) => args[1] as ConfirmStore | undefined
    )
    const operation = { kind: 'delete_tasks', payload: { ids: [1, 2] } }
    const token = primeira!.issue(operation)
    expect(segunda!.consume(token, operation)).toEqual({ ok: true })
  })
})

describe('token do passo', () => {
  const PORT = 48768

  afterEach(async () => {
    await stopMcpServer()
  })

  it('aceita o token do passo enquanto vale e passa quem chama ao servidor', async () => {
    const createMcpServer = vi.mocked(mcpServer.createMcpServer)
    createMcpServer.mockClear()
    await startMcpServer(buildConfig(PORT))
    const identity = { runId: 1, stepId: 2, memberId: 3, teamId: 4, depth: 0 }
    const stepToken = stepTokens.issue(identity)

    const call = (): Promise<Response> =>
      fetch(`http://127.0.0.1:${PORT}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${stepToken}`
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
      })

    const accepted = await call()
    await accepted.text()
    expect(accepted.status).toBe(200)
    expect(createMcpServer.mock.calls[0][2]).toEqual({ kind: 'step', ...identity })

    stepTokens.revoke(stepToken)
    const refused = await call()
    await refused.text()
    expect(refused.status).toBe(401)
  })
})

describe('cliente da ponte', () => {
  const PORT = 48769

  afterEach(async () => {
    await stopMcpServer()
  })

  it('passa ao servidor o rótulo do cliente vindo do header da ponte', async () => {
    const createMcpServer = vi.mocked(mcpServer.createMcpServer)
    createMcpServer.mockClear()
    await startMcpServer(buildConfig(PORT))

    const reply = await fetch(`http://127.0.0.1:${PORT}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${TOKEN}`,
        'X-Pamis-Client': 'claude-code'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    })
    await reply.text()

    expect(createMcpServer.mock.calls[0][3]).toBe('Claude Code')
  })
})

describe('stopMcpServer', () => {
  afterEach(async () => {
    await stopMcpServer()
  })

  it('interrompe um start em andamento e libera para um novo start em seguida', async () => {
    const pendingStart = startMcpServer(buildConfig(0))

    await stopMcpServer()
    await pendingStart

    expect(isMcpRunning()).toBe(false)

    await startMcpServer(buildConfig(0))
    expect(isMcpRunning()).toBe(true)
  })

  it('não propaga a falha de um start em andamento', async () => {
    const blocker = http.createServer()
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', resolve))
    const address = blocker.address()
    const port = typeof address === 'object' && address !== null ? address.port : 0

    const pendingStart = startMcpServer(buildConfig(port))

    await expect(stopMcpServer()).resolves.toBeUndefined()
    await expect(pendingStart).rejects.toThrow()
    expect(isMcpRunning()).toBe(false)

    await new Promise<void>((resolve) => blocker.close(() => resolve()))
  })
})

describe('rota /mcp/code', () => {
  const PORT = 48770

  afterEach(async () => {
    await stopMcpServer()
  })

  it('serve o modo código ao usuário, recusa o passo e não conhece outras rotas', async () => {
    await startMcpServer(buildConfig(PORT))
    const post = (path: string, token: string | null, method: string): Promise<Response> =>
      fetch(`http://127.0.0.1:${PORT}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} })
      })
    const toolNames = async (response: Response): Promise<string[]> => {
      const body = await response.text()
      const dataLine = body.split('\n').find((line) => line.startsWith('data: '))
      return JSON.parse((dataLine ?? '').slice('data: '.length)).result.tools.map(
        (tool: { name: string }) => tool.name
      )
    }

    const code = await post('/mcp/code', TOKEN, 'tools/list')
    expect(code.status).toBe(200)
    expect((await toolNames(code)).sort()).toEqual(['api_search', 'execute', 'execute_write'])

    setCodeModePermission('automatico')
    const automatic = await post('/mcp/code', TOKEN, 'tools/list')
    expect((await toolNames(automatic)).sort()).toEqual(['api_search', 'execute'])

    const classic = await post('/mcp', TOKEN, 'tools/list')
    expect(await toolNames(classic)).toContain('get_task')

    const anonymous = await post('/mcp/code', null, 'tools/list')
    await anonymous.text()
    expect(anonymous.status).toBe(401)

    const stepToken = stepTokens.issue({ runId: 1, stepId: 2, memberId: 3, teamId: 4, depth: 0 })
    const fromStep = await post('/mcp/code', stepToken, 'tools/list')
    await fromStep.text()
    expect(fromStep.status).toBe(403)
    const stepClassic = await post('/mcp', stepToken, 'tools/list')
    await stepClassic.text()
    expect(stepClassic.status).toBe(200)
    stepTokens.revoke(stepToken)

    for (const path of ['/mcp/outra', '/mcp/code/x', '/']) {
      const unknown = await post(path, TOKEN, 'tools/list')
      await unknown.text()
      expect(unknown.status).toBe(404)
    }
  })
})
