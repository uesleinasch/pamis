import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { McpCaller } from '../auth'
import type { ConfirmStore } from '../confirmGuard'
import { registerPrompts } from '../prompts'
import { type ErrorCode, fail, ok } from '../reply'
import { apiIndex, searchApi } from './apiTypes'
import { IMAGE_REF_PREFIX, openBridge, type ToolImage } from './bridge'
import { CODE_MODE_INSTRUCTIONS, CODE_MODE_PROMPT_SUFFIX } from './instructions'
import { scopeConfirmStore } from './confirmScope'
import { LIMITS } from './limits'
import { runScript, type RunResult } from './sandbox'

function text(value: string): CallToolResult {
  return { content: [{ type: 'text', text: value }] }
}

const IMAGE_REF = new RegExp(`${IMAGE_REF_PREFIX}(\\d+)`, 'g')

function returnedImages(result: unknown, images: ToolImage[]): ToolImage[] {
  const refs = new Set(
    [...(JSON.stringify(result) ?? '').matchAll(IMAGE_REF)].map((match) => Number(match[1]))
  )
  return [...refs].flatMap((n) => (images[n - 1] ? [images[n - 1]] : [])).slice(0, LIMITS.maxImages)
}

export function executeReply(run: RunResult, images: ToolImage[] = []): CallToolResult {
  const { logs, calls, truncated } = run
  if (run.ok) {
    const reply = ok({ result: run.result, logs, calls, truncated })
    for (const image of returnedImages(run.result, images)) {
      reply.content.push({ type: 'image', ...image })
    }
    return reply
  }
  const { code, message, data, ...where } = run.error
  const pending = calls.filter((call) => call.pending).map((call) => call.tool)
  const warning = pending.length
    ? ` A chamada ${pending.join(', ')} pode ter sido concluída: confira antes de repetir.`
    : ''
  return fail(code as ErrorCode, message + warning, { ...data, ...where, logs, calls, truncated })
}

function executeDescription(index: string): string {
  return [
    'Roda um script JavaScript (corpo de função async: use await e return) que chama as ferramentas da Pamis como métodos de `pamis`, com o mesmo nome e os mesmos argumentos: `const t = await pamis.get_task({ id: 12 }); return t.name`.',
    'Antes de usar uma ferramenta pela primeira vez, peça a assinatura com api_search. Junte passos dependentes num script só e devolva só o que precisa.',
    'Erro de ferramenta é exceção (e.code, e.message, e.data). needs_confirmation: o script para; mostre o preview ao usuário e confirme em outro execute (o confirm_token não vale no mesmo script).',
    `Sem rede, arquivos, require nem timers. Limites: ${LIMITS.defaultTimeoutMs / 1000} s (timeout_seconds até ${LIMITS.maxTimeoutMs / 1000}), ${LIMITS.maxCalls} chamadas, saída de ${LIMITS.maxResultChars} caracteres.`,
    'feed action=wait: timeout_seconds menor que o do execute; trate still_waiting. Sem laço de espera em workflow_runs: consulte em outro execute.',
    'Resposta: { result, logs, calls, truncated }. Na falha, code, message, logs e calls (o que já foi feito não é desfeito).',
    `Imagens (read_drawing, read_page) chegam ao script como a referência image: "${IMAGE_REF_PREFIX}N"; devolva-a no return para receber a imagem junto da resposta (até ${LIMITS.maxImages}).`,
    '',
    'Ferramentas:',
    index
  ].join('\n')
}

export async function createCodeModeServer(
  bulkThreshold: number,
  confirmStore: ConfirmStore,
  caller: McpCaller,
  client?: string
): Promise<McpServer> {
  const listing = await openBridge({ bulkThreshold, confirmStore, caller, client })
  const tools = listing.tools
  await listing.close()

  const server = new McpServer(
    { name: 'pamis', version: '1.0.0' },
    { instructions: CODE_MODE_INSTRUCTIONS }
  )

  server.registerTool(
    'api_search',
    {
      title: 'Documentação das ferramentas',
      description:
        'Devolve as declarações TypeScript das ferramentas que o execute chama como pamis.<nome>. Sem argumentos: o índice. names: as declarações das ferramentas pedidas. query: busca por palavra em nome, título, descrição e parâmetros (até 8).',
      inputSchema: {
        query: z.string().max(200).optional(),
        names: z.array(z.string().max(100)).max(20).optional()
      }
    },
    async (args) => text(searchApi(tools, args))
  )

  server.registerTool(
    'execute',
    {
      title: 'Rodar script',
      description: executeDescription(apiIndex(tools)),
      inputSchema: {
        code: z.string().min(1).max(LIMITS.maxCodeChars),
        timeout_seconds: z
          .number()
          .int()
          .positive()
          .max(LIMITS.maxTimeoutMs / 1000)
          .optional()
          .describe(`Padrão: ${LIMITS.defaultTimeoutMs / 1000}.`)
      }
    },
    async ({ code, timeout_seconds }) => {
      const bridge = await openBridge({
        bulkThreshold,
        confirmStore: scopeConfirmStore(confirmStore),
        caller,
        client
      })
      try {
        return executeReply(
          await runScript(code, {
            api: bridge.api,
            timeoutMs: timeout_seconds === undefined ? undefined : timeout_seconds * 1000
          }),
          bridge.images
        )
      } finally {
        await bridge.close()
      }
    }
  )

  registerPrompts(server, CODE_MODE_PROMPT_SUFFIX)
  return server
}
