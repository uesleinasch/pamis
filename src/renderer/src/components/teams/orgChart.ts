import type {
  Agent,
  ClaudeItem,
  TeamMember,
  TeamOrgMemberInput,
  WorkflowGraph
} from '@shared/types'
import { projectAgentNotice } from '@shared/claudeAgents'
import {
  checkMemberRemoval,
  checkOrg,
  checkReportsTo,
  checkSupportAgents,
  memberDepth,
  teamLeaders
} from '@shared/teamTree'
import { layoutPositions } from '@renderer/components/workflow/canvasLayout'
import { GRID } from '@renderer/components/workflow/workflowEditor'

export type OrgDraft = Omit<TeamMember, 'created_at' | 'updated_at'>

export interface OrgIssue {
  level: 'erro' | 'aviso'
  message: string
  node_id?: string
}

export type OrgChange = { members: OrgDraft[]; message: string } | { error: string }

export const ORG_NODE = { width: 232, height: 152 }
const ORG_ROW = 22

export const orgNodeSize = (m: OrgDraft): { width: number; height: number } => ({
  width: ORG_NODE.width,
  height: ORG_NODE.height + (m.support_agents.length ? ORG_ROW : 0) + (m.iterative ? ORG_ROW : 0)
})

export const toDraft = (m: TeamMember): OrgDraft => ({
  id: m.id,
  team_id: m.team_id,
  role: m.role,
  responsibility: m.responsibility,
  agent_id: m.agent_id,
  reports_to_member_id: m.reports_to_member_id,
  can_delegate: m.can_delegate,
  iterative: m.iterative,
  pos_x: m.pos_x,
  pos_y: m.pos_y,
  workflow_ids: m.workflow_ids,
  support_agents: m.support_agents
})

export const roleOf = (m: Pick<OrgDraft, 'role'> | undefined): string =>
  m?.role.trim() || 'membro sem cargo'

export const leaderOf = (members: OrgDraft[]): OrgDraft | undefined =>
  members.find((m) => m.reports_to_member_id === null)

export const reportsOf = (members: OrgDraft[], id: number): OrgDraft[] =>
  members.filter((m) => m.reports_to_member_id === id)

export const memberOfNode = (members: OrgDraft[], nodeId: string): OrgDraft | undefined =>
  members.find((m) => String(m.id) === nodeId)

export const memberOfEdge = (members: OrgDraft[], edgeId: string): OrgDraft | undefined =>
  members.find((m) => `r${m.id}` === edgeId)

export function orgGraph(members: OrgDraft[]): WorkflowGraph {
  return {
    nodes: members.map((m) => ({
      id: String(m.id),
      type: 'membro',
      position: { x: m.pos_x, y: m.pos_y },
      title: m.role,
      member_id: m.id
    })),
    edges: members.flatMap((m) =>
      m.reports_to_member_id === null
        ? []
        : [{ id: `r${m.id}`, source: String(m.reports_to_member_id), target: String(m.id) }]
    )
  }
}

export function withPositions(members: OrgDraft[], graph: WorkflowGraph): OrgDraft[] {
  const at = new Map(graph.nodes.map((n) => [n.id, n.position]))
  return members.map((m) => {
    const p = at.get(String(m.id))
    return p && (p.x !== m.pos_x || p.y !== m.pos_y) ? { ...m, pos_x: p.x, pos_y: p.y } : m
  })
}

export function arrangeIfStacked(members: OrgDraft[]): OrgDraft[] {
  const spots = new Set(members.map((m) => `${m.pos_x},${m.pos_y}`))
  if (members.length < 2 || spots.size > 1) return members
  const positions = layoutPositions(
    members.map((m) => ({ id: String(m.id), ...orgNodeSize(m) })),
    orgGraph(members).edges,
    'vertical',
    GRID
  )
  return members.map((m) => {
    const p = positions.get(String(m.id))
    return p ? { ...m, pos_x: p.x, pos_y: p.y } : m
  })
}

export function orgIssues(
  members: OrgDraft[],
  agents: Agent[] | null,
  found: readonly ClaudeItem[] = [],
  maxDepth?: number
): OrgIssue[] {
  if (members.length === 0) return []
  const issues: OrgIssue[] = []
  const leaders = teamLeaders(members)
  if (!leaders.length)
    issues.push({ level: 'erro', message: 'O time não tem líder: use Tornar líder em um membro.' })
  if (leaders.length > 1)
    issues.push({
      level: 'aviso',
      message: `O time tem ${leaders.length} líderes: a delegação de um não chega ao ramo do outro. Tornar líder junta os ramos.`
    })
  for (const m of members) {
    const node_id = String(m.id)
    if (!m.role.trim()) issues.push({ level: 'erro', node_id, message: 'O cargo está vazio.' })
    const agent = agents?.find((a) => a.id === m.agent_id)
    if (agents && !agent)
      issues.push({ level: 'erro', node_id, message: 'Escolha o agente deste cargo.' })
    const notice = projectAgentNotice(agent, found)
    if (notice) issues.push({ level: 'aviso', node_id, message: notice })
    for (const s of m.support_agents) {
      const support = agents?.find((a) => a.id === s.agent_id)
      if (!support) continue
      if (!s.when_to_use.trim())
        issues.push({
          level: 'aviso',
          node_id,
          message: `Diga quando usar ${support.name}: é o que o membro lê para escolher o agente de apoio.`
        })
      const supportNotice = projectAgentNotice(support, found, ' (apoio)')
      if (supportNotice) issues.push({ level: 'aviso', node_id, message: supportNotice })
    }
    const visible = agents
      ?.filter((a) => a.team_id === null || a.team_id === m.team_id)
      .map((a) => a.id)
    const supportError = visible && checkSupportAgents(m.agent_id, m.support_agents, visible)
    if (supportError) issues.push({ level: 'erro', node_id, message: supportError })
    if (m.can_delegate && reportsOf(members, m.id).length === 0)
      issues.push({ level: 'aviso', node_id, message: 'Pode delegar, mas ninguém responde a ele.' })
  }
  const structure = leaders.length ? checkOrg(members) : null
  if (structure) issues.push({ level: 'erro', message: structure })
  const levels = orgLevels(members)
  if (maxDepth !== undefined && levels > maxDepth)
    issues.push({
      level: 'aviso',
      message: `O organograma tem ${levels} níveis abaixo do líder, mas a delegação vai até ${maxDepth}: quem está abaixo do nível ${maxDepth} nunca recebe tarefa. Ligue esses membros a um chefe mais acima ou aumente o limite na Configuração.`
    })
  return issues
}

/** Membro novo ainda sem cargo fica de fora da gravação; o resto do organograma não espera por ele. */
export const savableDraft = (members: OrgDraft[]): OrgDraft[] =>
  members.filter(
    (m) => m.id > 0 || m.role.trim() || members.some((x) => x.reports_to_member_id === m.id)
  )

export const canSave = (members: OrgDraft[]): boolean =>
  members.every((m) => m.role.trim()) && checkOrg(members) === null

export const orgLevels = (members: OrgDraft[]): number =>
  Math.max(0, ...members.map((m) => memberDepth(members, m.id)))

export function addMember(
  members: OrgDraft[],
  teamId: number,
  fields: { role: string; agent_id: number | null; x: number; y: number }
): { members: OrgDraft[]; member: OrgDraft } {
  const snap = (v: number): number => Math.round(v / GRID) * GRID
  const member: OrgDraft = {
    id: Math.min(0, ...members.map((m) => m.id)) - 1,
    team_id: teamId,
    role: fields.role,
    responsibility: '',
    agent_id: fields.agent_id,
    reports_to_member_id: leaderOf(members)?.id ?? null,
    can_delegate: false,
    iterative: false,
    pos_x: snap(fields.x),
    pos_y: snap(fields.y),
    workflow_ids: [],
    support_agents: []
  }
  return { members: [...members, member], member }
}

export type Patch = Partial<Omit<OrgDraft, 'id' | 'team_id'>>

export function updateMember(
  members: OrgDraft[],
  id: number,
  patch: Patch | ((member: OrgDraft) => Patch)
): OrgDraft[] {
  return members.map((m) =>
    m.id === id ? { ...m, ...(typeof patch === 'function' ? patch(m) : patch) } : m
  )
}

export const withMainAgent = (member: OrgDraft, agentId: number): Patch => ({
  agent_id: agentId,
  support_agents: member.support_agents.filter((s) => s.agent_id !== agentId)
})

export function linkMember(
  members: OrgDraft[],
  bossId: number,
  memberId: number
): OrgChange | null {
  const member = members.find((m) => m.id === memberId)
  const boss = members.find((m) => m.id === bossId)
  if (!member || !boss || bossId === memberId || member.reports_to_member_id === bossId) return null
  if (member.reports_to_member_id === null && teamLeaders(members).length === 1)
    return {
      error:
        'O líder fica no topo e não responde a ninguém. Para trocar o líder, use Tornar líder no outro membro.'
    }
  const refused = checkReportsTo(members, member, bossId)
  if (refused)
    return {
      error: /ciclo/.test(refused)
        ? `Esta ligação fecha um ciclo: ${roleOf(boss)} já está abaixo de ${roleOf(member)}. Cada membro tem um chefe só, acima dele.`
        : refused
    }
  const old = members.find((m) => m.id === member.reports_to_member_id)
  return {
    members: updateMember(members, memberId, { reports_to_member_id: bossId }),
    message: old
      ? `${roleOf(member)} agora responde a ${roleOf(boss)} (antes: ${roleOf(old)}).`
      : `${roleOf(member)} responde a ${roleOf(boss)}.`
  }
}

export function makeLeader(members: OrgDraft[], id: number): OrgChange | null {
  const member = members.find((m) => m.id === id)
  const old = teamLeaders(members).filter((m) => m.id !== id)
  if (!member || (member.reports_to_member_id === null && !old.length)) return null
  const moved = old.map(roleOf).join(', ')
  return {
    members: members.map((m) =>
      m.id === id
        ? { ...m, reports_to_member_id: null }
        : old.includes(m)
          ? { ...m, reports_to_member_id: id }
          : m
    ),
    message: `${roleOf(member)} é o novo líder.${old.length ? ` ${moved} ${old.length === 1 ? 'passa' : 'passam'} a responder a ele.` : ''}`
  }
}

export function unlinkMember(members: OrgDraft[], id: number): OrgChange | null {
  const member = members.find((m) => m.id === id)
  const boss = members.find((m) => m.id === member?.reports_to_member_id)
  if (!member || !boss) return null
  const below = reportsOf(members, id).length
  return {
    members: updateMember(members, id, { reports_to_member_id: null }),
    message: `${roleOf(member)} saiu de baixo de ${roleOf(boss)} e agora lidera o próprio ramo${below ? `, com ${below === 1 ? '1 membro' : `${below} membros`} abaixo dele` : ''}.`
  }
}

export function removeMember(members: OrgDraft[], id: number): OrgChange {
  const refused = checkMemberRemoval(members, id)
  if (refused) return { error: refused }
  const member = members.find((m) => m.id === id) as OrgDraft
  const boss = members.find((m) => m.id === member.reports_to_member_id)
  const moved = reportsOf(members, id)
  return {
    members: members
      .filter((m) => m.id !== id)
      .map((m) =>
        m.reports_to_member_id === id
          ? { ...m, reports_to_member_id: member.reports_to_member_id }
          : m
      ),
    message:
      moved.length && boss
        ? `${moved.length === 1 ? '1 membro responde' : `${moved.length} membros respondem`} a ele e ${moved.length === 1 ? 'passa' : 'passam'} a responder a ${roleOf(boss)}.`
        : ''
  }
}

export const realId = (id: number, saved: ReadonlyMap<number, number>): number =>
  id < 0 ? (saved.get(id) ?? id) : id

export function orgPayload(
  members: OrgDraft[],
  saved: ReadonlyMap<number, number>
): TeamOrgMemberInput[] {
  return members.map((m) => ({
    id: realId(m.id, saved),
    role: m.role,
    responsibility: m.responsibility,
    agent_id: m.agent_id,
    reports_to_member_id:
      m.reports_to_member_id === null ? null : realId(m.reports_to_member_id, saved),
    can_delegate: m.can_delegate,
    iterative: m.iterative,
    pos_x: m.pos_x,
    pos_y: m.pos_y,
    workflow_ids: m.workflow_ids,
    support_agents: m.support_agents
  }))
}
