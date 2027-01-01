export const TOOL_KINDS = ['skill', 'agent', 'plugin', 'mcp', 'command', 'mod'] as const
export type ToolKind = (typeof TOOL_KINDS)[number]

export const TOOL_PRIORITIES = ['alta', 'media', 'baixa'] as const
export type ToolPriority = (typeof TOOL_PRIORITIES)[number]

export const MAX_RECOMMENDED_TOOLS = 100
export const TOOL_ID = new RegExp(`^(${TOOL_KINDS.join('|')}):\\S(.{0,198}\\S)?$`)

export interface RecommendedTool {
  id: string
  priority: ToolPriority
  /** Só no projeto: vale em toda tarefa. */
  global?: boolean
  /** Só na tarefa: fica na lista, mas não vai para o agente. */
  off?: boolean
}

export type ToolSource = 'pamis' | 'global' | 'project' | 'parent' | 'own'

export interface ResolvedTool {
  id: string
  priority: ToolPriority
  source: ToolSource
  enabled: boolean
  locked: boolean
}

export interface RecommendedToolsOwner {
  recommended_tools?: string | null
  parent_recommended_tools?: string | null
  project_recommended_tools?: string | null
}

/** Recursos da própria Pamis: valem em toda tarefa e nunca vão para o banco. */
export const PAMIS_TOOLS: readonly RecommendedTool[] = [{ id: 'mcp:pamis', priority: 'alta' }]

export function splitToolId(id: string): { kind: ToolKind; name: string } {
  const at = id.indexOf(':')
  return { kind: id.slice(0, at) as ToolKind, name: id.slice(at + 1) }
}

function isTool(value: unknown): value is RecommendedTool {
  const tool = value as RecommendedTool | null
  return (
    typeof tool?.id === 'string' && TOOL_ID.test(tool.id) && TOOL_PRIORITIES.includes(tool.priority)
  )
}

function storable(tools: RecommendedTool[]): RecommendedTool[] {
  const seen = new Set(PAMIS_TOOLS.map((tool) => tool.id))
  return tools.filter((tool) => !seen.has(tool.id) && seen.add(tool.id))
}

export function parseRecommendedTools(raw: string | null | undefined): RecommendedTool[] {
  if (!raw) return []
  try {
    const data: unknown = JSON.parse(raw)
    return Array.isArray(data) ? storable(data.filter(isTool)) : []
  } catch {
    return []
  }
}

export function serializeRecommendedTools(
  tools: RecommendedTool[] | null,
  owner: 'task' | 'project'
): string | null {
  const invalid = tools?.find((tool) => !isTool(tool))
  if (invalid) throw new Error(`Ferramenta recomendada inválida: ${JSON.stringify(invalid)}.`)
  const list = storable(tools ?? []).map(({ id, priority, global, off }) => ({
    id,
    priority,
    ...(owner === 'project' && global && { global: true }),
    ...(owner === 'task' && off && { off: true })
  }))
  if (list.length > MAX_RECOMMENDED_TOOLS) {
    throw new Error(`No máximo ${MAX_RECOMMENDED_TOOLS} ferramentas recomendadas.`)
  }
  return list.length ? JSON.stringify(list) : null
}

const byPriority = (a: ResolvedTool, b: ResolvedTool): number =>
  TOOL_PRIORITIES.indexOf(a.priority) - TOOL_PRIORITIES.indexOf(b.priority)

export function resolveRecommendedTools(owner: RecommendedToolsOwner): ResolvedTool[] {
  const own = parseRecommendedTools(owner.recommended_tools)
  const parent = parseRecommendedTools(owner.parent_recommended_tools)
  const project = parseRecommendedTools(owner.project_recommended_tools)
  const globals = project.filter((tool) => tool.global)
  const [source, list]: [ToolSource, RecommendedTool[]] = own.length
    ? ['own', own]
    : parent.length
      ? ['parent', parent]
      : ['project', project]
  const fixed = (tools: readonly RecommendedTool[], from: ToolSource): ResolvedTool[] =>
    tools.map(({ id, priority }) => ({ id, priority, source: from, enabled: true, locked: true }))
  const rest = list
    .filter((tool) => !globals.some((item) => item.id === tool.id))
    .map(({ id, priority, off }) => ({ id, priority, source, enabled: !off, locked: false }))
  return [
    ...fixed(PAMIS_TOOLS, 'pamis'),
    ...[...fixed(globals, 'global'), ...rest].sort(byPriority)
  ]
}

export function toolsForAgent(owner: RecommendedToolsOwner): ResolvedTool[] {
  return resolveRecommendedTools(owner).filter((tool) => tool.enabled)
}
