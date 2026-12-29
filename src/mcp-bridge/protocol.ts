export interface FrameSplit {
  frames: string[]
  rest: string
}

export function splitFrames(buffer: string): FrameSplit {
  const parts = buffer.split('\n')
  const rest = parts.pop() ?? ''
  const frames = parts.map((line) => line.trim()).filter((line) => line.length > 0)
  return { frames, rest }
}

// O servidor HTTP é stateless (um McpServer por requisição) e não vê o initialize nas chamadas
// seguintes; a ponte repete o clientInfo.name nesse header, codificado por encodeURIComponent.
export const CLIENT_HEADER = 'x-pamis-client'

export function initializeClientName(frame: string): string | null {
  try {
    const parsed = JSON.parse(frame) as {
      method?: string
      params?: { clientInfo?: { name?: unknown } }
    }
    const name = parsed.method === 'initialize' ? parsed.params?.clientInfo?.name : undefined
    return typeof name === 'string' && name.trim().length > 0 ? name.trim() : null
  } catch {
    return null
  }
}

export function isInitialize(frame: string): boolean {
  try {
    return (JSON.parse(frame) as { method?: unknown }).method === 'initialize'
  } catch {
    return false
  }
}

export const CLASSIC_ROUTE = '/mcp'
export const CODE_ROUTE = '/mcp/code'
export const HOOK_ROUTE = '/hook'
export const FILE_TOOLS = ['Read', 'Edit', 'Write', 'NotebookEdit']

// Escolhida só no initialize: o cliente guarda a lista de tools da sessão, e trocar de rota no
// meio faria tools/call de uma tool que a outra rota não tem.
export function routeFor(config: { codeMode?: unknown }): string {
  return config.codeMode === true ? CODE_ROUTE : CLASSIC_ROUTE
}

export function frameId(frame: string): string | number | null {
  try {
    const parsed = JSON.parse(frame) as { id?: string | number }
    return parsed.id ?? null
  } catch {
    return null
  }
}

// O StreamableHTTPServerTransport responde JSON puro ou um stream SSE, conforme o Accept e o
// tipo da mensagem; em SSE a mensagem JSON-RPC vem nas linhas "data:" (concatenadas por \n).
export function extractPayload(contentType: string, body: string): string | null {
  const trimmed = body.trim()
  if (trimmed.length === 0) return null

  if (!contentType.includes('text/event-stream')) {
    return trimmed
  }

  const data = trimmed
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).trim())
    .join('\n')

  return data.length > 0 ? data : null
}

export function jsonRpcError(id: string | number | null, message: string): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: { code: -32000, message }
  })
}

// Os 4xx do SDK trazem "id": null e o 500/404 do servidor vem sem corpo; em ambos o cliente
// ficaria sem resposta para o pedido, então a ponte responde com o id dele.
export function replyFrame(
  id: string | number | null,
  status: number,
  contentType: string,
  body: string
): string | null {
  const payload = extractPayload(contentType, body)
  if (status >= 200 && status < 300 && payload) return payload
  if (id === null) return null
  return jsonRpcError(id, `A Pamis respondeu HTTP ${status} sem uma resposta válida.`)
}
