import type { WorkflowAllowedTool, WorkflowToolOrigin } from './types'

export const COMMON_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'Edit',
  'Write',
  'Bash',
  'Bash(git diff:*)',
  'WebFetch',
  'WebSearch',
  'mcp__pamis'
]

const isOrigin = (value: unknown): value is WorkflowToolOrigin => {
  const o = value as Partial<WorkflowToolOrigin> | null
  return (
    typeof o === 'object' &&
    o !== null &&
    Number.isInteger(o.run_id) &&
    Number.isInteger(o.feed_item_id) &&
    typeof o.at === 'string'
  )
}

/** Aceita o formato antigo (`string[]`): cada string vira uma regra sem origem. */
export function normalizeAllowedTools(raw: unknown): WorkflowAllowedTool[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const tools: WorkflowAllowedTool[] = []
  for (const entry of raw) {
    const value: unknown = typeof entry === 'string' ? entry : entry?.rule
    const rule = typeof value === 'string' ? value.trim() : ''
    if (!rule || seen.has(rule)) continue
    seen.add(rule)
    tools.push(isOrigin(entry?.origin) ? { rule, origin: entry.origin } : { rule })
  }
  return tools
}

export function keepOrigins(
  prev: WorkflowAllowedTool[],
  next: WorkflowAllowedTool[]
): WorkflowAllowedTool[] {
  const origins = new Map(prev.flatMap((t) => (t.origin ? [[t.rule, t.origin] as const] : [])))
  return next.map((t) => {
    const origin = t.origin ?? origins.get(t.rule)
    return origin ? { ...t, origin } : t
  })
}

export const toolRules = (tools: WorkflowAllowedTool[]): string[] => tools.map((t) => t.rule)

export function allowedToolError(tools: WorkflowAllowedTool[], rule: string): string | null {
  const value = rule.trim()
  if (value.startsWith('-')) return 'A regra não pode começar com "-".'
  if (tools.some((t) => t.rule === value)) return 'Essa regra já está na lista.'
  return null
}

export function withTool(
  tools: WorkflowAllowedTool[],
  rule: string,
  origin?: WorkflowToolOrigin
): WorkflowAllowedTool[] | null {
  if (tools.some((t) => t.rule === rule)) return null
  return [...tools, origin ? { rule, origin } : { rule }]
}
