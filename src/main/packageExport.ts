import { dirname } from 'node:path'
import type {
  Agent,
  AgentSkill,
  ClaudeDiscovery,
  Team,
  Workflow,
  WorkflowNode
} from '@shared/types'
import {
  PACKAGE_EXTENSION,
  PACKAGE_FORMAT,
  PACKAGE_MAX_BYTES,
  PACKAGE_VERSION,
  type ExportPreview,
  type PackageAgent,
  type PackageContent,
  type PackageFailure,
  type PackageFile,
  type PackageItem,
  type PackageKind,
  type PackageMember,
  type PackageNode,
  type PackageNotice,
  type PackageRef,
  type PackageResult,
  type PackageSkill,
  type PackageTarget,
  type PackageTeam,
  type PackageWorkflow
} from '@shared/packageTypes'
import { stripFrontmatter } from '@shared/catalogMarkdown'
import { resolveModel } from '@shared/workflowGraph'
import { parseFrontmatter, parseToolList, type DiscoveryFs } from './claudeDiscovery'
import { PACKAGE_SCHEMA, parsePackage } from './packageFile'
import type { SqliteLike } from './tagQueries'
import { listEntryWorkflows, listMembers, listTeams } from './teamQueries'
import { listAgents, listSkills, listWorkflows } from './workflowQueries'
import { slug } from './workflowRunPlan'
import { TOOL_RULE } from './workflowSchemas'

export interface ClaudeSource {
  found: ClaudeDiscovery
  fs: DiscoveryFs
}

export interface BuiltPackage {
  content: PackageContent
  preview: ExportPreview
}

interface ClaudeCopy {
  description: string
  model: string | null
  tools: string[]
  text: string
  notices: string[]
}

const LOST_LINK =
  'Um passo usa agente, membro ou skill que não existe mais. Ele vai sem essa ligação.'

export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`

const byId = <T extends { id: number }>(items: T[]): Map<number, T> =>
  new Map(items.map((i) => [i.id, i]))

export const packageFileName = (name: string): string =>
  `${slug(name) || 'pacote'}${PACKAGE_EXTENSION}`

const notFound = (kind: PackageKind): PackageFailure => ({
  ok: false,
  reason: 'not_found',
  message: `${kind === 'skill' ? 'Ela pode ter sido excluída' : 'Ele pode ter sido excluído'} em outra janela. Feche e confira a lista.`
})

const claudeMissing = (kind: 'agent' | 'skill', name: string): PackageFailure => ({
  ok: false,
  reason: 'claude_missing',
  message:
    kind === 'agent'
      ? `O agente ${name} não está mais no Claude Code, então o texto dele não pode ir no pacote. Instale de novo ou troque o agente, e tente outra vez.`
      : `A skill ${name} não está mais no Claude Code, então o texto dela não pode ir no pacote. Instale de novo ou troque a skill, e tente outra vez.`
})

function readClaudeCopy(
  claude: ClaudeSource,
  kind: 'agent' | 'skill',
  stored: Agent | AgentSkill
): ClaudeCopy | null {
  const found = kind === 'agent' ? claude.found.agents : claude.found.skills
  const item = found.find((i) => i.name === stored.external_name?.trim())
  const file = item ? claude.fs.readFile(item.path) : null
  if (!item || file === null) return null
  const meta = parseFrontmatter(file)
  const tools =
    kind === 'agent'
      ? parseToolList(meta.tools ?? '').filter((t) => TOOL_RULE.safeParse(t).success)
      : []
  const notices: string[] = []
  if (kind === 'agent' && (tools.length > 0 || meta.disallowedTools)) {
    notices.push(
      'Copiado do Claude Code. Quem importar recebe um agente da Pamis, sem o limite de ferramentas do original.'
    )
  }
  if (kind === 'skill' && claude.fs.readDir(dirname(item.path)).length > 1) {
    notices.push('Copiada do Claude Code só com o texto. Os outros arquivos da skill não vão.')
  }
  if (item.plugin) {
    notices.push(
      `Texto de terceiros, do plugin ${item.plugin}. Confira a licença antes de publicar.`
    )
  }
  return {
    description: item.description,
    model: item.model,
    tools,
    text: stripFrontmatter(file).trim(),
    notices
  }
}

interface Catalog {
  team: Map<number, Team>
  workflow: Map<number, Workflow>
  agent: Map<number, Agent>
  skill: Map<number, AgentSkill>
}

/** O item e tudo o que ele usa. Time trazido por nó Membro ou por vínculo entra sem os workflows dele. */
function collectIds(
  db: SqliteLike,
  all: Catalog,
  target: PackageTarget
): Record<PackageKind, Set<number>> {
  const used = {
    team: new Set<number>(),
    workflow: new Set<number>(),
    agent: new Set<number>(),
    skill: new Set<number>()
  }
  const addSkill = (id: number): void => {
    if (all.skill.has(id)) used.skill.add(id)
  }
  const addAgent = (id: number | null | undefined): void => {
    const agent = id == null ? undefined : all.agent.get(id)
    if (!agent) return
    used.agent.add(agent.id)
    agent.skill_ids.forEach(addSkill)
  }
  const addOrg = (teamId: number): void => {
    if (used.team.has(teamId) || !all.team.has(teamId)) return
    used.team.add(teamId)
    for (const member of listMembers(db, teamId)) {
      addAgent(member.agent_id)
      for (const support of member.support_agents) addAgent(support.agent_id)
    }
  }
  const addWorkflow = (id: number): void => {
    const workflow = all.workflow.get(id)
    if (!workflow) return
    used.workflow.add(id)
    for (const node of workflow.graph.nodes) {
      if (node.type !== 'membro') addAgent(node.agent_id)
      node.skill_ids?.forEach(addSkill)
    }
    if (workflow.team_id !== null && workflow.graph.nodes.some((n) => n.type === 'membro')) {
      addOrg(workflow.team_id)
    }
  }
  const addTeam = (id: number): void => {
    addOrg(id)
    for (const w of all.workflow.values()) {
      if (w.team_id === id || w.shared_with.some((s) => s.team_id === id)) addWorkflow(w.id)
    }
    for (const entry of listEntryWorkflows(db, id)) addWorkflow(entry.workflow_id)
    for (const member of listMembers(db, id)) member.workflow_ids.forEach(addWorkflow)
  }
  const add = { team: addTeam, workflow: addWorkflow, agent: addAgent, skill: addSkill }
  add[target.kind](target.id)
  if (target.kind === 'workflow') {
    const { team_id, shared_with } = all.workflow.get(target.id)!
    if (team_id !== null && used.team.has(team_id)) shared_with.forEach((s) => addOrg(s.team_id))
  }
  return used
}

/**
 * As coleções e as referências seguem a ordem dos ids do banco: quem importa precisa gravar na
 * ordem do arquivo para exportar de novo o mesmo conteúdo.
 */
export function buildPackage(
  db: SqliteLike,
  claude: ClaudeSource,
  target: PackageTarget
): PackageResult<BuiltPackage> {
  const all: Catalog = {
    team: byId(listTeams(db)),
    workflow: byId(listWorkflows(db)),
    agent: byId(listAgents(db)),
    skill: byId(listSkills(db))
  }
  if (!all[target.kind].has(target.id)) return notFound(target.kind)
  const used = collectIds(db, all, target)

  const sorted = (ids: Iterable<number>): number[] => [...ids].sort((a, b) => a - b)
  const refsOf = (prefix: string, ids: number[]): Map<number, PackageRef> =>
    new Map(ids.map((id, i) => [id, `${prefix}-${i + 1}`]))
  const refs = {
    team: refsOf('team', sorted(used.team)),
    workflow: refsOf('workflow', sorted(used.workflow)),
    agent: refsOf('agent', sorted(used.agent)),
    skill: refsOf('skill', sorted(used.skill))
  }
  const orgs = new Map([...refs.team.keys()].map((id) => [id, listMembers(db, id)]))
  const memberRefs = refsOf(
    'member',
    [...orgs.values()].flat().map((m) => m.id)
  )
  const refIn = (map: Map<number, PackageRef>, id: number | null): PackageRef | null =>
    id === null ? null : (map.get(id) ?? null)
  const refsIn = (map: Map<number, PackageRef>, ids: number[]): PackageRef[] =>
    ids.flatMap((id) => map.get(id) ?? [])

  const notices: PackageNotice[] = []
  const copies = { agent: new Map<number, ClaudeCopy>(), skill: new Map<number, ClaudeCopy>() }
  for (const kind of ['agent', 'skill'] as const) {
    for (const [id, ref] of refs[kind]) {
      const stored = all[kind].get(id) as Agent | AgentSkill
      if (stored.source !== 'claude') continue
      const copy = readClaudeCopy(claude, kind, stored)
      if (!copy) return claudeMissing(kind, stored.name)
      copies[kind].set(id, copy)
      for (const message of copy.notices) notices.push({ ref, message })
    }
  }

  const toTeam = (id: number, ref: PackageRef): PackageTeam => {
    const team = all.team.get(id)!
    const left = sorted(new Set(orgs.get(id)!.flatMap((m) => m.workflow_ids))).filter(
      (workflowId) => !refs.workflow.has(workflowId)
    )
    if (left.length > 0) {
      const names = left.map((workflowId) => all.workflow.get(workflowId)!.name).join(', ')
      notices.push({
        ref: null,
        message: `O time ${team.name} não leva os disparos destes workflows, que ficaram fora do pacote: ${names}.`
      })
    }
    const members = orgs.get(id)!.map((m): PackageMember => {
      return {
        ref: memberRefs.get(m.id)!,
        role: m.role,
        responsibility: m.responsibility,
        agent: refIn(refs.agent, m.agent_id),
        reports_to: refIn(memberRefs, m.reports_to_member_id),
        can_delegate: m.can_delegate,
        iterative: m.iterative,
        pos_x: m.pos_x,
        pos_y: m.pos_y,
        workflows: refsIn(refs.workflow, m.workflow_ids),
        support_agents: m.support_agents.map((s) => ({
          agent: refs.agent.get(s.agent_id)!,
          when_to_use: s.when_to_use
        }))
      }
    })
    const isRoot = target.kind === 'team' && target.id === id
    return {
      ref,
      name: team.name,
      color: team.color,
      default_model: team.default_model,
      permission_mode: team.permission_mode,
      max_delegation_depth: team.max_delegation_depth,
      max_delegations_per_run: team.max_delegations_per_run,
      run_budget_usd: team.run_budget_usd,
      ...(team.max_step_turns != null && { max_step_turns: team.max_step_turns }),
      members,
      entry: (isRoot ? listEntryWorkflows(db, id) : []).map((e) => ({
        workflow: refs.workflow.get(e.workflow_id)!,
        mode: e.mode,
        enabled: e.enabled
      }))
    }
  }

  const toNode = (
    { member_id, agent_id, skill_ids, ...node }: WorkflowNode,
    workflow: Workflow
  ): PackageNode => {
    const isMember = node.type === 'membro'
    const ownMember = orgs.get(workflow.team_id ?? 0)?.some((m) => m.id === member_id)
    const member = isMember && ownMember ? memberRefs.get(member_id!) : undefined
    const agent = isMember || agent_id == null ? undefined : refs.agent.get(agent_id)
    const skills = skill_ids && refsIn(refs.skill, skill_ids)
    return {
      ...node,
      ...(member && { member }),
      ...(agent && { agent }),
      ...(skills && { skills })
    }
  }

  const lostLink = (before: WorkflowNode, after: PackageNode): boolean =>
    (before.type === 'membro'
      ? before.member_id != null && !after.member
      : before.agent_id != null && !after.agent) ||
    (before.skill_ids?.length ?? 0) > (after.skills?.length ?? 0)

  const toWorkflow = (id: number, ref: PackageRef): PackageWorkflow => {
    const w = all.workflow.get(id)!
    const nodes = w.graph.nodes.map((n) => toNode(n, w))
    if (w.graph.nodes.some((n, i) => lostLink(n, nodes[i]))) {
      notices.push({ ref, message: LOST_LINK })
    }
    const team = refIn(refs.team, w.team_id)
    const shared = team === null ? [] : w.shared_with.filter((s) => refs.team.has(s.team_id))
    const unshared = w.shared_with.filter((s) => !shared.includes(s)).map((s) => s.team_name)
    if (unshared.length > 0) {
      notices.push({
        ref,
        message: `O vínculo com outros times não vai, porque eles ficaram fora do pacote: ${unshared.join(', ')}.`
      })
    }
    const leftTeam = team === null && w.team_id !== null ? all.team.get(w.team_id) : undefined
    return {
      ref,
      team,
      name: w.name,
      description: w.description,
      graph: { nodes, edges: w.graph.edges },
      default_model: resolveModel({ workflow: w.default_model, team: leftTeam?.default_model }),
      session_mode: w.session_mode,
      permission_mode: w.permission_mode ?? leftTeam?.permission_mode ?? null,
      step_timeout_seconds: w.step_timeout_seconds,
      step_budget_usd: w.step_budget_usd,
      schedule: w.schedule,
      schedule_enabled: w.schedule_enabled,
      by_task: w.by_task,
      lean_steps: w.lean_steps,
      ...(!w.helper_agents && { helper_agents: false }),
      ...(!w.step_toolset && { step_toolset: false }),
      ...(!w.short_output && { short_output: false }),
      member_session_mode: w.member_session_mode,
      allowed_tools: w.allowed_tools.filter((t) => !t.origin).map((t) => t.rule),
      ...(shared.length > 0 && {
        shared_with: shared.map((s) => ({
          team: refs.team.get(s.team_id)!,
          members: Object.entries(s.member_map).flatMap(([owner, member]) => {
            const from = memberRefs.get(Number(owner))
            const to = memberRefs.get(member)
            return from && to ? [{ owner: from, member: to }] : []
          })
        }))
      })
    }
  }

  // Time de quem usa cada item no pacote; null é uso Global.
  const users = {
    agent: new Map<number, Set<number | null>>(),
    skill: new Map<number, Set<number | null>>()
  }
  const usedBy = (
    kind: 'agent' | 'skill',
    id: number | null | undefined,
    team: number | null
  ): void => {
    if (id == null) return
    users[kind].set(id, (users[kind].get(id) ?? new Set()).add(team))
  }
  const homeTeam = (kind: 'agent' | 'skill', id: number): number | null => {
    const team = all[kind].get(id)!.team_id
    const elsewhere = [...(users[kind].get(id) ?? [])].some((t) => t !== team)
    return team !== null && refs.team.has(team) && !elsewhere ? team : null
  }
  for (const [teamId, members] of orgs) {
    for (const m of members) {
      usedBy('agent', m.agent_id, teamId)
      for (const s of m.support_agents) usedBy('agent', s.agent_id, teamId)
    }
  }
  for (const id of refs.workflow.keys()) {
    const { team_id, graph } = all.workflow.get(id)!
    const team = team_id !== null && refs.team.has(team_id) ? team_id : null
    for (const node of graph.nodes) {
      if (node.type !== 'membro') usedBy('agent', node.agent_id, team)
      node.skill_ids?.forEach((skillId) => usedBy('skill', skillId, team))
    }
  }
  for (const id of refs.agent.keys()) {
    const team = homeTeam('agent', id)
    all.agent.get(id)!.skill_ids.forEach((skillId) => usedBy('skill', skillId, team))
  }

  const toAgent = (id: number, ref: PackageRef): PackageAgent => {
    const a = all.agent.get(id)!
    const copy = copies.agent.get(id)
    return {
      ref,
      team: refIn(refs.team, homeTeam('agent', id)),
      name: a.name,
      description: copy?.description ?? a.description,
      instructions: copy?.text ?? a.instructions,
      model: a.model ?? copy?.model ?? null,
      allowed_tools: [...new Set([...a.allowed_tools, ...(copy?.tools ?? [])])],
      skills: refsIn(refs.skill, a.skill_ids)
    }
  }

  const toSkill = (id: number, ref: PackageRef): PackageSkill => {
    const s = all.skill.get(id)!
    const copy = copies.skill.get(id)
    return {
      ref,
      team: refIn(refs.team, homeTeam('skill', id)),
      name: s.name,
      description: copy?.description ?? s.description,
      body: copy?.text ?? s.body
    }
  }

  const mapRefs = <T>(
    map: Map<number, PackageRef>,
    build: (id: number, ref: PackageRef) => T
  ): T[] => [...map].map(([id, ref]) => build(id, ref))
  const content: PackageContent = {
    root: refs[target.kind].get(target.id)!,
    teams: mapRefs(refs.team, toTeam),
    workflows: mapRefs(refs.workflow, toWorkflow),
    agents: mapRefs(refs.agent, toAgent),
    skills: mapRefs(refs.skill, toSkill)
  }
  for (const { ref, allowed_tools } of [...content.workflows, ...content.agents]) {
    const detailed = allowed_tools.filter((rule) => rule.includes('('))
    if (detailed.length > 0) {
      notices.push({
        ref,
        message: `Ferramentas com comando ou caminho: ${detailed.join(', ')}. Confira antes de publicar.`
      })
    }
  }
  const items = packageItems(content)
  const root = items.find((i) => i.ref === content.root)!
  return { ok: true, data: { content, preview: { root, items, notices } } }
}

const OWNERS = {
  teams: 'do time',
  workflows: 'do workflow',
  agents: 'do agente',
  skills: 'da skill'
}

function notImportable(file: PackageFile): PackageFailure {
  const issue = PACKAGE_SCHEMA.safeParse(file).error?.issues[0]
  const [list, index] = issue?.path ?? []
  const owner = OWNERS[list as keyof typeof OWNERS]
  const item = owner && file[list as keyof typeof OWNERS][index as number]
  if (!issue || !item) {
    return {
      ok: false,
      reason: 'invalid',
      message:
        'Um dos itens tem um erro que impede a importação. Confira os itens e tente outra vez.'
    }
  }
  if (issue.code === 'too_big' && issue.origin === 'string') {
    return {
      ok: false,
      reason: 'too_large',
      message: `Um texto ${owner} ${item.name} passa de ${issue.maximum.toLocaleString('pt-BR')} caracteres. Encurte o texto e tente outra vez.`
    }
  }
  return {
    ok: false,
    reason: 'invalid',
    message: `Um campo ${owner} ${item.name} impede a importação. Confira os campos e tente outra vez.`
  }
}

/** O arquivo pronto para gravar, já aprovado pela mesma leitura da importação. */
export function packageBytes(
  content: PackageContent,
  app_version: string
): PackageResult<Uint8Array> {
  const file: PackageFile = {
    format: PACKAGE_FORMAT,
    version:
      content.teams.some((t) => t.max_step_turns) ||
      content.workflows.some(
        (w) =>
          w.shared_with ||
          w.helper_agents === false ||
          w.step_toolset === false ||
          w.short_output === false
      )
        ? PACKAGE_VERSION
        : 1,
    app_version,
    exported_at: new Date().toISOString(),
    ...content
  }
  const bytes = Buffer.from(`${JSON.stringify(file, null, 2)}\n`)
  if (!parsePackage(bytes).ok) return notImportable(file)
  if (bytes.length > PACKAGE_MAX_BYTES) {
    return {
      ok: false,
      reason: 'too_large',
      message: 'Com tudo o que vai junto, o arquivo passa de 10 MB. Exporte um item menor.'
    }
  }
  return { ok: true, data: bytes }
}

/** Time não tem descrição no banco: o resumo faz o papel dela. */
function teamSummary({ members, entry }: PackageTeam): string {
  const count = plural(members.length, 'membro', 'membros')
  if (entry.length === 0) return count
  return `${count} e ${plural(entry.length, 'workflow de entrada', 'workflows de entrada')}`
}

export function packageItems(content: PackageContent): PackageItem[] {
  const item = (
    kind: PackageKind,
    { ref, name, description }: Omit<PackageItem, 'kind'>
  ): PackageItem => ({ ref, kind, name, description })
  return [
    ...content.teams.map((t) => item('team', { ...t, description: teamSummary(t) })),
    ...content.workflows.map((w) => item('workflow', w)),
    ...content.agents.map((a) => item('agent', a)),
    ...content.skills.map((s) => item('skill', s))
  ]
}
