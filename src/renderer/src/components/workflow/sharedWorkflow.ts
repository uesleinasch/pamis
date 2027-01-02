import type {
  AgentSkill,
  TeamMember,
  Workflow,
  WorkflowGraph,
  WorkflowMemberMap,
  WorkflowRunSummary,
  WorkflowShare
} from '@shared/types'
import { graphMemberIds } from '@shared/workflowGraph'

type Shared = Pick<Workflow, 'team_id' | 'shared_with'>
type Member = Pick<TeamMember, 'id' | 'team_id' | 'role'>

export const sharesOf = (wf: Shared): WorkflowShare[] =>
  wf.team_id === null ? [] : wf.shared_with.filter((s) => s.team_id !== wf.team_id)

export const usesTeam = (wf: Shared, teamId: number): boolean =>
  wf.team_id === teamId || sharesOf(wf).some((s) => s.team_id === teamId)

export interface RoleRow {
  member_id: number
  label: string
}

export function roleRows(graph: WorkflowGraph, members: readonly Member[]): RoleRow[] {
  return graphMemberIds(graph).map((id) => {
    const role = members.find((m) => m.id === id)?.role ?? 'Membro apagado'
    const titles = new Set(
      graph.nodes
        .filter((n) => n.type === 'membro' && n.member_id === id)
        .map((n) => n.title?.trim())
        .filter((title) => title && title !== role)
    )
    return { member_id: id, label: titles.size ? `${[...titles].join(', ')} · ${role}` : role }
  })
}

export const missingRoles = (
  rows: readonly RoleRow[],
  map: WorkflowMemberMap,
  teamMembers: readonly Pick<Member, 'id'>[]
): RoleRow[] => rows.filter((row) => !teamMembers.some((m) => m.id === map[row.member_id]))

export const missingText = (n: number): string =>
  n === 1 ? 'Falta escolher 1 membro' : `Falta escolher ${n} membros`

export function sharedMark(
  wf: Shared,
  teams: readonly { id: number; name: string }[]
): { text: string; hint: string } | null {
  const owner = teams.find((t) => t.id === wf.team_id)
  const shares = sharesOf(wf)
  if (!owner || !shares.length) return null
  const text = `Compartilhado · de ${owner.name}`
  return { text, hint: `${text}. Também usado por ${shares.map((s) => s.team_name).join(', ')}` }
}

export const MISSING_MEMBERS = 'falta escolher membros'

export function shareProblem(graph: WorkflowGraph, share: WorkflowShare): string | null {
  return graphMemberIds(graph).some((id) => share.member_map[id] === undefined)
    ? MISSING_MEMBERS
    : share.problem
}

/** Acoplado a teamRunProblem, em src/main/workflowQueries.ts: é ele que recusa ao gravar e ao rodar. */
export function teamWorkflowProblem(
  wf: Shared & Pick<Workflow, 'graph'>,
  teamId: number
): string | null {
  if (wf.team_id === null || wf.team_id === teamId) return null
  const share = sharesOf(wf).find((s) => s.team_id === teamId)
  if (share) return shareProblem(wf.graph, share)
  return graphMemberIds(wf.graph).length > 0 ? 'o time não está ligado a ele' : null
}

export interface TeamWorkflowOption {
  value: number
  label: string
  disabled: boolean
}

export const teamWorkflowOptions = (
  workflows: readonly Workflow[],
  teamId: number,
  chosen: readonly number[] = []
): TeamWorkflowOption[] =>
  workflows
    .filter((w) => w.team_id === null || usesTeam(w, teamId) || chosen.includes(w.id))
    .map((w) => {
      const problem = chosen.includes(w.id) ? null : teamWorkflowProblem(w, teamId)
      return {
        value: w.id,
        label: problem ? `${w.name} · ${problem}` : w.name,
        disabled: problem !== null
      }
    })

export function initialRunTeam(
  wf: Shared & Pick<Workflow, 'graph'>,
  preferred: number | null
): number | null {
  const share = sharesOf(wf).find((s) => s.team_id === preferred)
  return share && !shareProblem(wf.graph, share) ? share.team_id : wf.team_id
}

export const activeRunFor = (
  active: readonly WorkflowRunSummary[],
  wf: Shared,
  teamId: number | null
): WorkflowRunSummary | null =>
  (sharesOf(wf).length ? active.find((r) => r.team_id === teamId) : active[0]) ?? null

type CatalogItem = Pick<AgentSkill, 'id' | 'name' | 'team_id'>

const ofOtherTeam = (
  used: readonly (number | null | undefined)[],
  items: readonly CatalogItem[],
  teamId: number
): string[] =>
  items
    .filter((i) => used.includes(i.id) && i.team_id !== null && i.team_id !== teamId)
    .map((i) => i.name)

export const skillsLeftOut = (
  graph: WorkflowGraph,
  skills: readonly CatalogItem[],
  teamId: number
): string[] =>
  ofOtherTeam(
    graph.nodes.flatMap((n) => n.skill_ids ?? []),
    skills,
    teamId
  )

export const unseenAgents = (
  graph: WorkflowGraph,
  agents: readonly CatalogItem[],
  teamId: number
): string[] =>
  ofOtherTeam(
    graph.nodes.filter((n) => n.type === 'agente').map((n) => n.agent_id),
    agents,
    teamId
  )
