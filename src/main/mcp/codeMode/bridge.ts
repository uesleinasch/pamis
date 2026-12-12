import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { McpCaller } from '../auth'
import type { ConfirmStore } from '../confirmGuard'
import { createMcpServer } from '../server'
import type { ApiTool } from './apiTypes'
import { LIMITS } from './limits'
import type { ScriptApi } from './sandbox'

export class ToolCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly data?: Record<string, unknown>
  ) {
    super(message)
    this.name = 'ToolCallError'
  }
}

function parseText(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export interface ToolImage {
  data: string
  mimeType: string
}

export const IMAGE_REF_PREFIX = 'pamis-image:'

export function toolResultValue(result: CallToolResult, images: ToolImage[] = []): unknown {
  const texts = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
  const value = texts.length ? parseText(texts.join('\n')) : undefined

  if (result.isError) {
    if (
      value &&
      typeof value === 'object' &&
      typeof (value as { code?: unknown }).code === 'string'
    ) {
      const { code, message, ...data } = value as { code: string; message?: unknown }
      throw new ToolCallError(
        code,
        String(message ?? code),
        Object.keys(data).length ? data : undefined
      )
    }
    const text = texts.join('\n') || 'Erro sem mensagem.'
    // Erros que o SDK gera antes do handler (argumento inválido, tool inexistente) vêm como texto.
    throw new ToolCallError(/^MCP error -32602/.test(text) ? 'validation' : 'app_state', text)
  }

  const image = result.content.find((part) => part.type === 'image')
  if (!image) return value
  images.push({ data: image.data, mimeType: image.mimeType })
  const isRecord = typeof value === 'object' && value !== null && !Array.isArray(value)
  return {
    ...(isRecord ? value : value === undefined ? {} : { value }),
    image: IMAGE_REF_PREFIX + images.length
  }
}

export interface Bridge {
  tools: ApiTool[]
  api: ScriptApi
  images: ToolImage[]
  close(): Promise<void>
}

export async function openBridge(options: {
  bulkThreshold: number
  confirmStore: ConfirmStore
  caller: McpCaller
  client?: string
}): Promise<Bridge> {
  const server = createMcpServer(
    options.bulkThreshold,
    options.confirmStore,
    options.caller,
    options.client
  )
  const client = new Client({ name: 'pamis-code-mode', version: '1.0.0' })
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  await client.connect(clientSide)

  const { tools } = await client.listTools()
  const images: ToolImage[] = []
  const call = (name: string) => async (args: unknown) =>
    toolResultValue(
      (await client.callTool(
        { name, arguments: args as Record<string, unknown> },
        undefined,
        // O padrão do SDK corta em 60 s; quem limita a duração é o relógio da execução.
        { timeout: LIMITS.maxTimeoutMs }
      )) as CallToolResult,
      images
    )

  return {
    tools,
    api: Object.fromEntries(tools.map((tool) => [tool.name, call(tool.name)])),
    images,
    close: () => client.close()
  }
}
