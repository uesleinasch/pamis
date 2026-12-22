import type { Agent, AgentSkill, AgentSource, AgentUsage, ClaudeItem } from '@shared/types'
import type { TeamFilter } from './workflowCentral'

export type CatalogKind = 'agents' | 'skills'
export type SourceFilter = 'all' | AgentSource

export interface CatalogRow {
  key: string
  id: number | null
  name: string
  description: string
  source: AgentSource
  team_id: number | null
  model: string | null
  skill_ids: number[]
  path: string | null
  project: string | null
}

export const NEW_ITEM = 'novo'
export const CLAUDE_ITEM = 'claude'

export const catalogRoute = (kind: CatalogKind, row: Pick<CatalogRow, 'id' | 'name'>): string =>
  row.id === null
    ? `/catalog/${kind}/${CLAUDE_ITEM}?name=${encodeURIComponent(row.name)}`
    : `/catalog/${kind}/${row.id}`

export const CLAUDE_AGENT = 'claude:'

export const unstoredClaudeAgents = (
  agents: readonly Agent[],
  found: readonly ClaudeItem[]
): ClaudeItem[] =>
  found.filter((i) => !agents.some((a) => a.source === 'claude' && a.external_name === i.name))

export interface AgentOption {
  value: number | string
  label: string
}

export const claudeAgentOptions = (
  stored: readonly Agent[],
  pending: readonly ClaudeItem[]
): AgentOption[] =>
  [
    ...stored.map((a) => ({ value: a.id, label: a.name })),
    ...pending.map((c) => ({ value: `${CLAUDE_AGENT}${c.name}`, label: c.name }))
  ].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' }))

export const catalogTabRoute = (kind: CatalogKind): string => `/catalog?tab=${kind}`

type CatalogItem = Agent | AgentSkill

export function catalogRows(
  items: readonly CatalogItem[],
  found: readonly ClaudeItem[]
): CatalogRow[] {
  const foundBy = new Map(found.map((item) => [item.name, item]))
  const stored = new Set(items.flatMap((i) => (i.source === 'claude' ? [i.external_name] : [])))
  const rows: CatalogRow[] = items.map((i) => {
    const claude =
      i.source === 'claude' && i.external_name ? foundBy.get(i.external_name) : undefined
    return {
      key: `db-${i.id}`,
      id: i.id,
      name: i.name,
      description: i.description,
      source: i.source,
      team_id: i.team_id,
      model: 'model' in i ? i.model : null,
      skill_ids: 'skill_ids' in i ? i.skill_ids : [],
      path: claude?.path ?? null,
      project: claude?.project ?? null
    }
  })
  for (const item of found) {
    if (stored.has(item.name)) continue
    rows.push({
      key: `claude-${item.name}`,
      id: null,
      name: item.name,
      description: item.description,
      source: 'claude',
      team_id: null,
      model: item.model,
      skill_ids: [],
      path: item.path,
      project: item.project
    })
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base' }))
}

export interface CatalogFilter {
  team: TeamFilter
  source: SourceFilter
  search: string
}

export function filterCatalog(rows: readonly CatalogRow[], filter: CatalogFilter): CatalogRow[] {
  const needle = filter.search.trim().toLowerCase()
  return rows.filter(
    (r) =>
      (filter.team === 'all' ||
        (filter.team === 'global'
          ? r.team_id === null
          : r.team_id === filter.team || r.team_id === null)) &&
      (filter.source === 'all' || r.source === filter.source) &&
      (!needle || `${r.name} ${r.description}`.toLowerCase().includes(needle))
  )
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function usagePlaces(usage: AgentUsage | undefined): string[] {
  if (!usage) return []
  return [
    ...usage.workflows.map((w) => w.workflow_name),
    ...usage.members.map((m) => {
      const place = `${m.role} (${m.team_name})`
      return m.support ? 'apoio de ' + place : place
    })
  ]
}

export function usageSummary(usage: AgentUsage | undefined): string | null {
  if (!usage || (!usage.workflows.length && !usage.members.length)) return null
  const supports = usage.members.filter((m) => m.support).length
  const roles = usage.members.length - supports
  return [
    usage.workflows.length ? plural(usage.workflows.length, 'workflow', 'workflows') : null,
    roles ? plural(roles, 'cargo', 'cargos') : null,
    supports ? plural(supports, 'apoio', 'apoios') : null
  ]
    .filter(Boolean)
    .join(' · ')
}

export const skillUsers = (skillId: number, agents: readonly Agent[]): Agent[] =>
  agents.filter((a) => a.skill_ids.includes(skillId))
