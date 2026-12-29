import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { CodeModePermission } from '@shared/types'
import http from 'http'
import { resolveCaller, type McpCaller } from './auth'
import { CLIENT_HEADER, clientFromHeader } from './clientLabel'
import type { McpConfig } from './config'
import { createCodeModeServer } from './codeMode/server'
import { createConfirmStore, type ConfirmStore } from './confirmGuard'
import { handleHookRequest } from './hook'
import { LIST_MAX_CHARS } from './listCap'
import { createMcpServer } from './server'

const HOST = '127.0.0.1'
export const ROUTE = '/mcp'
export const CODE_ROUTE = '/mcp/code'
export const HOOK_ROUTE = '/hook'

let httpServer: http.Server | null = null
let startPromise: Promise<void> | null = null
let codeModePermission: CodeModePermission = 'perguntar'

export function setCodeModePermission(permission: CodeModePermission): void {
  codeModePermission = permission
}

export function isMcpRunning(): boolean {
  return httpServer !== null
}

export function mcpAddress(): string | null {
  const address = httpServer?.address()
  return address && typeof address === 'object' ? `${HOST}:${address.port}` : null
}

export function startMcpServer(config: McpConfig): Promise<void> {
  if (httpServer) return Promise.resolve()

  // Chamadas concorrentes (ex.: duplo clique no toggle) recebem a mesma promise em
  // curso em vez de disputar o bind da porta com um segundo McpServer/transport.
  if (!startPromise) {
    startPromise = performStart(config).finally(() => {
      startPromise = null
    })
  }

  return startPromise
}

// O SDK só sustenta uma requisição por transport em modo stateless (sessionIdGenerator:
// undefined); reusar o par para a próxima chamada faz o transport rejeitar com erro. Por isso o
// par server+transport nasce e morre dentro de cada requisição. O confirmStore não pode nascer
// junto: o token da prévia é consumido numa requisição seguinte, que veria um store vazio.
async function handleMcpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  config: McpConfig,
  confirmStore: ConfirmStore,
  caller: McpCaller,
  codeMode: boolean
): Promise<void> {
  const client = clientFromHeader(req.headers[CLIENT_HEADER])
  const server = codeMode
    ? await createCodeModeServer(
        config.bulkThreshold,
        confirmStore,
        caller,
        client,
        codeModePermission
      )
    : createMcpServer(config.bulkThreshold, confirmStore, caller, client, LIST_MAX_CHARS)
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })

  res.on('close', () => {
    transport.close().catch(() => undefined)
    server.close().catch(() => undefined)
  })

  await server.connect(transport)
  await transport.handleRequest(req, res)
}

async function performStart(config: McpConfig): Promise<void> {
  const confirmStore = createConfirmStore()
  codeModePermission = config.codeModePermission
  const instance = http.createServer((req, res) => {
    const url = (req.url ?? '').split('?')[0]
    if (url !== ROUTE && url !== CODE_ROUTE && url !== HOOK_ROUTE) {
      res.writeHead(404).end()
      return
    }
    const caller = resolveCaller(req.headers.authorization, config.token)
    if (!caller) {
      res.writeHead(401).end()
      return
    }
    // Com execute, liberar uma tool no --allowedTools do passo seria liberar todas.
    const codeMode = url === CODE_ROUTE
    if (url !== ROUTE && caller.kind === 'step') {
      res.writeHead(403).end()
      return
    }
    if (url === HOOK_ROUTE) {
      handleHookRequest(req, res).catch((error) => {
        console.error('[mcp] falha ao tratar o hook:', error)
        if (!res.headersSent) res.writeHead(500).end()
      })
      return
    }
    handleMcpRequest(req, res, config, confirmStore, caller, codeMode).catch((error) => {
      console.error('[mcp] falha ao tratar requisição:', error)
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32603, message: 'Erro interno da Pamis ao tratar a chamada.' }
          })
        )
      }
    })
  })

  await new Promise<void>((resolve, reject) => {
    instance.once('error', reject)
    instance.listen(config.port, HOST, () => {
      instance.removeListener('error', reject)
      resolve()
    })
  })

  httpServer = instance
}

export async function stopMcpServer(): Promise<void> {
  // Um start em andamento ainda não marcou `httpServer`; sem esperar por ele aqui,
  // o stop vira no-op e o bind conclui por trás com a config já persistida como off.
  if (startPromise) {
    await startPromise.catch(() => undefined)
  }

  const instance = httpServer
  if (!instance) return
  httpServer = null
  const closed = new Promise<void>((resolve) => instance.close(() => resolve()))
  instance.closeAllConnections()
  await closed
}
