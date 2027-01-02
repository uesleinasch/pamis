import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { ASK_USER_TOOL } from '../../askUser'
import { fail, ok } from '../reply'
import type { ToolContext } from '../toolContext'

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>

// Import dinâmico: o runner importa electron e mcp/transport (ciclo server → tools → transport).
export const runner = (): Promise<typeof import('../../workflowRunner')> =>
  import('../../workflowRunner')

/** Opções para esperar um filho: cancela se o cliente desistir e manda progresso contra o limite de ociosidade. */
export function childCallOptions(extra: Extra): {
  signal: AbortSignal
  onProgress: (message: string) => void
} {
  const token = extra._meta?.progressToken
  let progress = 0
  return {
    signal: extra.signal,
    onProgress: (message) => {
      if (token === undefined) return
      progress += 1
      extra
        .sendNotification({
          method: 'notifications/progress',
          params: { progressToken: token, progress, message }
        })
        .catch(() => undefined)
    }
  }
}

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function registerTeamTools(server: McpServer, ctx: ToolContext): void {
  const caller = ctx.caller
  if (caller.kind !== 'step') return

  server.registerTool(
    'my_team',
    {
      title: 'Meu time',
      description:
        'Quem você é no time (cargo e responsabilidade), seu chefe, seus subordinados diretos, se este passo pode delegar, a profundidade atual e a máxima, as delegações usadas na execução, o gasto e o que resta do teto, os workflows da sua lista (para run_workflow) e seus agentes de apoio (support_agents: subagent_type, name, when_to_use), que você chama pela tool Agent com esse subagent_type, no mesmo passo.'
    },
    async () => {
      try {
        const { teamOverview } = await runner()
        return ok(teamOverview(caller))
      } catch (error) {
        return fail('app_state', errorText(error))
      }
    }
  )

  server.registerTool(
    'delegate_to_member',
    {
      title: 'Delegar a um subordinado',
      description:
        'Passa trabalho a um subordinado direto seu (id ou cargo, veja my_team) e espera a resposta: devolve a saída final dele. Ele não vê a sua conversa, então a instrução precisa trazer o contexto: objetivo, arquivos ou área, o que já foi decidido, o que não mexer, como provar que ficou pronto e o formato da resposta (curta). Até 2 membros diferentes ao mesmo tempo: chame duas vezes na mesma resposta quando os trabalhos não dependem um do outro e não mexem nos mesmos arquivos (todos usam a mesma pasta); senão, um de cada vez. Cada delegação começa uma sessão nova do membro; se ele já entregou algo nesta execução, a instrução chega com o fim dessas saídas. Cada delegação conta no limite da execução; se recusada, entregue o resultado com o que você tem. Se o subordinado passar de 50 min, a chamada volta antes com parked: true e ele segue trabalhando: encerre a sua vez e você volta nesta sessão com o resultado.',
      inputSchema: {
        member: z.union([z.number().int().positive(), z.string().min(1)]),
        instruction: z.string().min(1).max(100_000)
      },
      // O Claude Code só chama em paralelo a ferramenta MCP marcada assim; sem isto, as delegações viram fila.
      annotations: { readOnlyHint: true }
    },
    async ({ member, instruction }, extra) => {
      try {
        const { delegateToMember } = await runner()
        const result = await delegateToMember(caller, member, instruction, childCallOptions(extra))
        if (result.ok) return ok(result)
        return fail(
          'app_state',
          `${result.role} não concluiu: ${result.error ?? 'sem detalhe'}. Tentar de novo conta no limite de delegações; ou entregue o resultado com o que você tem.`,
          { step_id: result.step_id, output: result.output, cost_usd: result.cost_usd }
        )
      } catch (error) {
        return fail('app_state', errorText(error))
      }
    }
  )

  if (!caller.iterative) return

  server.registerTool(
    ASK_USER_TOOL,
    {
      title: 'Perguntar ao usuário',
      description:
        'Pergunta ao usuário pelo Feed e espera a resposta (o tempo esperando não conta no limite do passo). Só quando faltar uma decisão que só ele pode tomar; no resto, decida sozinho e siga. kind=confirmar devolve answer sim ou nao; kind=texto devolve o texto que ele escreveu. Sem resposta (expirada ou execução parada), decida sozinho.',
      inputSchema: {
        kind: z.enum(['confirmar', 'texto']),
        question: z.string().trim().min(1).max(200),
        details: z.string().trim().max(4000).optional()
      }
    },
    async (input, extra) => {
      try {
        const { askUser } = await runner()
        return ok(await askUser(caller, input, childCallOptions(extra)))
      } catch (error) {
        return fail('app_state', errorText(error))
      }
    }
  )
}
