import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { PERMISSION_TOOL, type PermissionDecision } from '../../permissionPrompt'
import type { ToolContext } from '../toolContext'
import { childCallOptions, errorText, runner } from './teams'

// O --permission-prompt-tool exige um único bloco de texto com o JSON, sem o envelope de ok().
const reply = (decision: PermissionDecision): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(decision) }]
})

export function registerPermissionTools(server: McpServer, ctx: ToolContext): void {
  const caller = ctx.caller
  if (caller.kind !== 'step') return

  server.registerTool(
    PERMISSION_TOOL,
    {
      title: 'Pedido de permissão',
      description:
        'Chamada pelo próprio Claude Code (--permission-prompt-tool) quando o passo pede uma ferramenta fora da lista do workflow: pergunta ao usuário pelo Feed e espera a resposta. Não chame diretamente.',
      inputSchema: {
        tool_name: z.string().min(1).max(200),
        input: z.record(z.string(), z.unknown()),
        tool_use_id: z.string().optional()
      }
    },
    async ({ tool_name, input }, extra) => {
      try {
        const { askPermission } = await runner()
        return reply(await askPermission(caller, tool_name, input, childCallOptions(extra)))
      } catch (error) {
        return reply({
          behavior: 'deny',
          message: `A Pamis não conseguiu perguntar ao usuário: ${errorText(error)}`
        })
      }
    }
  )
}
