import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CodeModePermission } from '@shared/types'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import type { McpCaller } from '../auth'
import type { ConfirmStore } from '../confirmGuard'
import { registerPrompts } from '../prompts'
import { refuseUnknownParams } from '../unknownParams'
import { type ErrorCode, fail, ok } from '../reply'
import { apiIndex, searchApi } from './apiTypes'
import { IMAGE_REF_PREFIX, openBridge, type ToolImage } from './bridge'
import { codeModeInstructions, codeModePromptSuffix } from './instructions'
import { scopeConfirmStore } from './confirmScope'
import { LIMITS } from './limits'
import { runScript, type RunResult } from './sandbox'
import { readOnlyApi } from './toolAccess'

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

type ExecuteKind = 'leitura' | 'escrita' | 'tudo'

const EXECUTE_SCOPE: Record<ExecuteKind, string> = {
  leitura:
    'Só leitura: chama apenas as ferramentas marcadas como leitura no índice. Uma escrita falha com code forbidden; para criar, alterar ou apagar, use execute_write.',
  escrita:
    'Leitura e escrita: chama todas as ferramentas, inclusive as que criam, alteram e apagam dados, e o usuário aprova cada chamada. Para só ler, use execute.',
  tudo: 'Chama todas as ferramentas, de leitura e de escrita, sem aprovação do usuário a cada chamada.'
}

function executeDescription(index: string, kind: ExecuteKind): string {
  if (kind === 'escrita') {
    return `${EXECUTE_SCOPE.escrita} Mesmo script, limites, resposta e índice de ferramentas do execute.`
  }
  return [
    EXECUTE_SCOPE[kind],
    'Roda um script JavaScript (corpo de função async: use await e return) que chama as ferramentas da Pamis como métodos de `pamis`, com o mesmo nome e os mesmos argumentos: `const t = await pamis.get_task({ id: 12 }); return t.name`.',
    'Antes de usar uma ferramenta pela primeira vez, peça a assinatura com api_search. Junte passos dependentes num script só e devolva só o que precisa.',
    'Erro de ferramenta é exceção (e.code, e.message, e.data). needs_confirmation: o script para; mostre o preview ao usuário e confirme em outra execução (o confirm_token não vale no mesmo script).',
    `Sem rede, arquivos, require nem timers. Limites: ${LIMITS.defaultTimeoutMs / 1000} s (timeout_seconds até ${LIMITS.maxTimeoutMs / 1000}), ${LIMITS.maxCalls} chamadas, saída de ${LIMITS.maxResultChars} caracteres.`,
    'feed action=wait: timeout_seconds menor que o do script; trate still_waiting. Sem laço de espera em workflow_runs: consulte em outra execução.',
    'Resposta: { result, logs, calls, truncated }. Na falha, code, message, logs e calls (o que já foi feito não é desfeito).',
    `Imagens (read_drawing, read_page) chegam ao script como a referência image: "${IMAGE_REF_PREFIX}N"; devolva-a no return para receber a imagem junto da resposta (até ${LIMITS.maxImages}).`,
    '',
    'Ferramentas (leitura ou escrita):',
    index
  ].join('\n')
}

export async function createCodeModeServer(
  bulkThreshold: number,
  confirmStore: ConfirmStore,
  caller: McpCaller,
  client?: string,
  permission: CodeModePermission = 'perguntar'
): Promise<McpServer> {
  const listing = await openBridge({ bulkThreshold, confirmStore, caller, client })
  const tools = listing.tools
  await listing.close()

  const server = new McpServer(
    { name: 'pamis', version: '1.0.0' },
    { instructions: codeModeInstructions(permission) }
  )
  refuseUnknownParams(server)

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

  const index = apiIndex(tools)
  const registerExecute = (name: string, title: string, kind: ExecuteKind): void => {
    server.registerTool(
      name,
      {
        title,
        description: executeDescription(index, kind),
        inputSchema: {
          code: z.string().min(1).max(LIMITS.maxCodeChars),
          timeout_seconds: z
            .number()
            .int()
            .positive()
            .max(LIMITS.maxTimeoutMs / 1000)
            .optional()
            .describe(`Padrão: ${LIMITS.defaultTimeoutMs / 1000}.`)
        },
        ...(kind === 'leitura' ? { annotations: { readOnlyHint: true } } : {})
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
              api: kind === 'leitura' ? readOnlyApi(bridge.api) : bridge.api,
              timeoutMs: timeout_seconds === undefined ? undefined : timeout_seconds * 1000
            }),
            bridge.images
          )
        } finally {
          await bridge.close()
        }
      }
    )
  }

  if (permission === 'automatico') {
    registerExecute('execute', 'Rodar script', 'tudo')
  } else {
    registerExecute('execute', 'Rodar script de leitura', 'leitura')
    registerExecute('execute_write', 'Rodar script que grava', 'escrita')
  }

  registerPrompts(server, codeModePromptSuffix(permission))
  return server
}
