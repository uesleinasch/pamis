import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { fail } from './reply'

export const STEP_BLOCKED_TOOLS = [
  'delete_tasks',
  'delete_page',
  'bulk_update_tasks',
  'integrations',
  'project_delivery',
  'team_queue',
  'workflow_packages'
]

const BLOCKED_ACTIONS: Record<string, string[]> = {
  manage_structure: ['delete', 'merge_tag'],
  manage_notebooks: ['delete'],
  feed: ['answer', 'delete', 'mark']
}

const QUESTION_KINDS = ['confirmar', 'texto']

export const OUTSIDE_RUN_TREE =
  'Um passo de workflow só vê a própria execução, as sub-execuções dela e o Feed ligado a elas.'

const TEAM_TOOLS = ['create_task', 'update_task']

export function stepRefusal(tool: string, args: unknown, iterative = false): string | null {
  const input = (args ?? {}) as Record<string, unknown>
  if (STEP_BLOCKED_TOOLS.includes(tool)) {
    return `${tool} não está disponível para um passo de workflow: peça ao usuário.`
  }
  if (BLOCKED_ACTIONS[tool]?.includes(String(input.action))) {
    return `${tool} action=${input.action} não está disponível para um passo de workflow: peça ao usuário.`
  }
  if (
    tool === 'feed' &&
    input.action === 'publish' &&
    QUESTION_KINDS.includes(String(input.kind)) &&
    !iterative
  ) {
    return 'Só um membro no modo iterativo pergunta ao usuário: decida com o que você tem.'
  }
  if (TEAM_TOOLS.includes(tool) && input.team !== undefined) {
    return 'Um passo de workflow não entrega tarefa a time: use delegate_to_member.'
  }
  if (input.confirm_token !== undefined) {
    return 'Um passo de workflow não confirma operação: a confirmação é do usuário.'
  }
  return null
}

type Handler = (...params: unknown[]) => unknown

export function guardStepTools(server: McpServer, iterative = false): void {
  const register = server.registerTool.bind(server) as (
    name: string,
    config: { inputSchema?: unknown },
    handler: Handler
  ) => unknown
  const guarded = (name: string, config: { inputSchema?: unknown }, handler: Handler): unknown =>
    register(name, config, (...params) => {
      const refusal = stepRefusal(name, config.inputSchema ? params[0] : undefined, iterative)
      return refusal ? fail('forbidden', refusal) : handler(...params)
    })
  server.registerTool = guarded as unknown as McpServer['registerTool']
}
