import type { Agent, ClaudeItem, WorkflowGraph } from './types'
import type { WorkflowIssue } from './workflowGraph'

type AgentRef = Pick<Agent, 'source' | 'external_name'>

const trimSlash = (dir: string): string => dir.replace(/\/+$/, '') || '/'

export function claudeProjectDir(item: ClaudeItem): string | null {
  if (item.source !== 'projeto') return null
  const at = item.path.lastIndexOf('/.claude/agents/')
  return at < 0 ? null : item.path.slice(0, at)
}

export const findClaudeAgent = (
  agent: AgentRef | null | undefined,
  found: readonly ClaudeItem[]
): ClaudeItem | undefined =>
  agent?.source === 'claude' ? found.find((i) => i.name === agent.external_name?.trim()) : undefined

export function agentHandle(agent: AgentRef & Pick<Agent, 'id'>): string | null {
  if (agent.source === 'claude') return agent.external_name?.trim() || null
  return `crafytask-agent-${agent.id}`
}

export function projectAgentNotice(
  agent: AgentRef | null | undefined,
  found: readonly ClaudeItem[],
  role = ''
): string | null {
  const item = findClaudeAgent(agent, found)
  if (!item || item.source !== 'projeto') return null
  return `${item.name}${role} é do projeto ${item.project}: só roda quando o passo usa a pasta desse projeto.`
}

export const projectAgentIssues = (
  graph: WorkflowGraph,
  agents: readonly Agent[],
  found: readonly ClaudeItem[]
): WorkflowIssue[] =>
  graph.nodes.flatMap((n) => {
    if (n.type !== 'agente') return []
    const message = projectAgentNotice(
      agents.find((a) => a.id === n.agent_id),
      found
    )
    return message
      ? [{ level: 'aviso' as const, code: 'agente_de_projeto' as const, message, node_id: n.id }]
      : []
  })

/** O Claude Code ignora um --agent que não acha e roda sem ele; por isso a recusa vem antes. */
export function claudeAgentRefusal(
  agent: AgentRef | null | undefined,
  found: readonly ClaudeItem[],
  cwd: string
): string | null {
  if (agent?.source !== 'claude') return null
  const name = agent.external_name?.trim() ?? ''
  const item = findClaudeAgent(agent, found)
  if (!item) {
    return `O agente ${name || '(sem nome)'} não está mais no Claude Code (~/.claude, plugins ou pasta .claude dos projetos). Escolha outro agente.`
  }
  const dir = claudeProjectDir(item)
  const here = trimSlash(cwd)
  if (dir && here !== dir && !here.startsWith(`${dir}/`)) {
    return `O agente ${name} é do projeto ${item.project} e só existe em ${dir}, mas esta execução roda em ${here}. Rode por uma tarefa desse projeto ou ponha essa pasta no workflow ou no time.`
  }
  return null
}
