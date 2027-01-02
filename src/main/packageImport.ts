import type { Agent, AgentSkill } from '@shared/types'
import type {
  ImportInput,
  ImportPreview,
  ImportResult,
  PackageAgent,
  PackageFailure,
  PackageFile,
  PackageKind,
  PackageNotice,
  PackageRef,
  PackageResult,
  PackageSkill,
  PackageTeam
} from '@shared/packageTypes'
import { normalizeAllowedTools } from '@shared/allowedTools'
import { TEAM_DEFAULT_LIMITS } from '@shared/teamTree'
import {
  effectiveRunSettings,
  FULL_ACCESS,
  hasBlockingIssues,
  turns,
  validateWorkflowGraph
} from '@shared/workflowGraph'
import { packageItems, plural } from './packageExport'
import { workflowGraph } from './packageFile'
import type { SqliteLike } from './tagQueries'
import {
  createTeam,
  listMembers,
  listTeams,
  saveOrg,
  setEntryWorkflows,
  updateMember
} from './teamQueries'
import {
  createAgent,
  createSkill,
  createWorkflow,
  listAgents,
  listSkills,
  listWorkflows,
  writeTeamLink
} from './workflowQueries'

const MAX_NAME = 200

const IMPORT_ERRORS = {
  expired: 'Nada foi gravado. Escolha o arquivo de novo para importar.',
  not_found: 'Nada foi gravado. Escolha o arquivo de novo para atualizar a prévia.',
  io: 'Nada foi gravado. Tente de novo.'
}

export const importFailure = (reason: keyof typeof IMPORT_ERRORS): PackageFailure => ({
  ok: false,
  reason,
  message: IMPORT_ERRORS[reason]
})

const GRAPH_NOTICE = 'O desenho tem erro: o workflow só roda depois de corrigir no editor.'
// O Claude Code roda o comando ao carregar a skill; o guarda de comando destrutivo (claudeArgs.ts)
// bloqueia só o destrutivo: https://code.claude.com/docs/en/skills#inject-dynamic-context
const COMMAND_NOTICE =
  'Tem comando no texto que roda sozinho quando um agente usa a skill. Leia o texto antes de usar.'
const INJECTED_COMMAND = /(^|\s)!`|```!/
const commandNodeNotice = (commands: string[]): string =>
  `Tem nó Comando, que roda no seu computador sem perguntar: ${commands.join('; ')}. Leia antes de rodar.`

// ===================== NOMES REPETIDOS =====================

interface Match {
  id: number
  same: boolean
}

type Matches = Map<PackageRef, Match>

const skillContent = (s: Pick<AgentSkill, 'name' | 'description' | 'body'>): string =>
  JSON.stringify([s.name, s.description, s.body])

const agentContent = (
  a: Pick<Agent, 'description' | 'instructions' | 'model' | 'allowed_tools'>,
  skills: string[]
): string =>
  JSON.stringify([
    a.description,
    a.instructions,
    a.model,
    [...new Set(a.allowed_tools)].sort(),
    [...skills].sort()
  ])

/** Só item da Pamis e Global conta; com mais de um do mesmo nome, vale o igual. */
function findMatches(db: SqliteLike, file: PackageFile): Matches {
  const allSkills = new Map(listSkills(db).map((s) => [s.id, s]))
  const packed = new Map(file.skills.map((s) => [s.ref, s]))
  const matches: Matches = new Map()
  const match = <T extends PackageAgent | PackageSkill, S extends Agent | AgentSkill>(
    items: T[],
    stored: S[],
    same: (item: T, candidate: S) => boolean
  ): void => {
    const byName = Map.groupBy(
      stored.filter((s) => s.source === 'local' && s.team_id === null),
      (s) => s.name
    )
    for (const item of items) {
      const found = byName.get(item.name)
      if (!found) continue
      const equal = found.find((s) => same(item, s))
      matches.set(item.ref, { id: (equal ?? found[0]).id, same: equal !== undefined })
    }
  }
  match(file.skills, [...allSkills.values()], (item, s) => skillContent(item) === skillContent(s))
  match(
    file.agents,
    listAgents(db),
    (item, a) =>
      agentContent(
        item,
        item.skills.map((ref) => skillContent(packed.get(ref)!))
      ) ===
      agentContent(
        a,
        a.skill_ids.map((id) => {
          const skill = allSkills.get(id)!
          return skill.source === 'local' ? skillContent(skill) : `claude:${id}`
        })
      )
  )
  return matches
}

// ===================== PRÉVIA =====================

const usd = (value: number): string => `US$ ${value.toFixed(2).replace('.', ',')}`

const limitsNotice = (limits: string): string =>
  `Limites diferentes do padrão da Pamis: ${limits}. Confira antes de rodar.`

function teamLimits(team: PackageTeam): string {
  const changed = (key: keyof typeof TEAM_DEFAULT_LIMITS): boolean =>
    (team[key] ?? null) !== TEAM_DEFAULT_LIMITS[key]
  return [
    changed('run_budget_usd') &&
      (team.run_budget_usd > 0 ? `${usd(team.run_budget_usd)} por execução` : 'sem teto de gasto'),
    changed('max_delegations_per_run') &&
      `${plural(team.max_delegations_per_run, 'delegação', 'delegações')} por execução`,
    changed('max_delegation_depth') &&
      `${plural(team.max_delegation_depth, 'nível', 'níveis')} de delegação`,
    team.max_step_turns && `${turns(team.max_step_turns)} por passo`
  ]
    .filter(Boolean)
    .join(', ')
}

function importNotices(file: PackageFile): PackageNotice[] {
  const ids = new Map(
    [...file.teams.flatMap((t) => t.members), ...file.agents, ...file.skills].map((item, i) => [
      item.ref,
      i + 1
    ])
  )
  const idOf = (ref: PackageRef): number => ids.get(ref)!
  const teams = new Map(file.teams.map((t) => [t.ref, t]))
  const broken = file.workflows.filter((w) =>
    hasBlockingIssues(
      validateWorkflowGraph(workflowGraph(w, idOf), {
        teamId: w.team === null ? null : 1,
        agentIds: file.agents.map((a) => idOf(a.ref)),
        memberIds: w.team === null ? [] : teams.get(w.team)!.members.map((m) => idOf(m.ref))
      })
    )
  )
  return [
    ...broken.map(({ ref }) => ({ ref, message: GRAPH_NOTICE })),
    ...file.workflows.flatMap(({ ref, graph }) => {
      const commands = graph.nodes.flatMap((n) =>
        n.type === 'comando' && n.command ? [n.command] : []
      )
      return commands.length ? [{ ref, message: commandNodeNotice(commands) }] : []
    }),
    ...file.skills
      .filter((s) => INJECTED_COMMAND.test(s.body))
      .map(({ ref }) => ({ ref, message: COMMAND_NOTICE })),
    ...file.teams.flatMap((t) => {
      const limits = teamLimits(t)
      return limits ? [{ ref: t.ref, message: limitsNotice(limits) }] : []
    }),
    ...file.workflows.flatMap(({ ref, step_budget_usd }) =>
      step_budget_usd === null
        ? []
        : [{ ref, message: limitsNotice(`${usd(step_budget_usd)} por passo`) }]
    )
  ]
}

/** O que o pacote pede, antes de qualquer escolha da pessoa. */
export function previewImport(db: SqliteLike, file: PackageFile): Omit<ImportPreview, 'token'> {
  const matches = findMatches(db, file)
  const teams = new Map(file.teams.map((t) => [t.ref, t]))
  const items = packageItems(file)
  return {
    root: items.find((i) => i.ref === file.root)!,
    items: items.map((i) => ({ ...i, match: matches.get(i.ref) ?? null })),
    full_access: [
      ...file.teams.filter((t) => t.permission_mode === FULL_ACCESS),
      ...file.workflows.filter(
        (w) => effectiveRunSettings(w, w.team === null ? null : teams.get(w.team)).fullAccess
      )
    ].map((i) => i.ref),
    tools: [...file.workflows, ...file.agents]
      .filter((i) => i.allowed_tools.length > 0)
      .map((i) => ({ ref: i.ref, rules: i.allowed_tools })),
    schedules: file.workflows.filter((w) => w.schedule !== null).map((w) => w.ref),
    notices: importNotices(file)
  }
}

// ===================== GRAVAÇÃO =====================

type SameKind = (n: number) => string
const dash: SameKind = (n) => `-${n}`
const parentheses: SameKind = (n) => ` (${n})`

function freshName(taken: Set<string>, name: string, suffixOf: SameKind): string {
  let fresh = name
  for (let n = 2; taken.has(fresh); n++) {
    const suffix = suffixOf(n)
    const base = name.slice(0, MAX_NAME - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
    fresh = `${base}${suffix}`
  }
  taken.add(fresh)
  return fresh
}

const namesOf = (items: { name: string }[]): Set<string> => new Set(items.map((i) => i.name))

const ROUTES: Record<PackageKind, string> = {
  team: '/teams',
  workflow: '/workflows',
  agent: '/catalog/agents',
  skill: '/catalog/skills'
}

/** Qual item existente cada ref reaproveita; null se um dos escolhidos sumiu desde a prévia. */
function resolveReuse(
  db: SqliteLike,
  file: PackageFile,
  previewed: ReadonlyMap<PackageRef, number>,
  choices: ImportInput['choices']
): Map<PackageRef, number> | null {
  const now = findMatches(db, file)
  const usable = {
    agent: new Map(listAgents(db).map((a) => [a.id, a])),
    skill: new Map(listSkills(db).map((s) => [s.id, s]))
  }
  const reuse = new Map<PackageRef, number>()
  for (const [kind, items] of [
    ['agent', file.agents],
    ['skill', file.skills]
  ] as const) {
    for (const { ref, name } of items) {
      if (choices[ref] === 'usar') {
        const id = previewed.get(ref)!
        const item = usable[kind].get(id)
        if (item?.name !== name || item.source !== 'local' || item.team_id !== null) return null
        reuse.set(ref, id)
      } else if (choices[ref] === undefined) {
        const match = now.get(ref)
        if (match?.same) reuse.set(ref, match.id)
      }
    }
  }
  return reuse
}

/** Skill que só servia a agente reaproveitado fica de fora. */
function skillsInUse(file: PackageFile, reuse: Map<PackageRef, number>): PackageSkill[] {
  const needed = new Set([
    file.root,
    ...file.workflows.flatMap((w) => w.graph.nodes.flatMap((n) => n.skills ?? [])),
    ...file.agents.filter((a) => !reuse.has(a.ref)).flatMap((a) => a.skills)
  ])
  const ofReused = new Set(file.agents.filter((a) => reuse.has(a.ref)).flatMap((a) => a.skills))
  return file.skills.filter((s) => needed.has(s.ref) || !ofReused.has(s.ref))
}

/** Grava na ordem do arquivo: é o que faz exportar de novo dar o mesmo conteúdo. */
function write(
  db: SqliteLike,
  file: PackageFile,
  reuse: Map<PackageRef, number>,
  keepPermissions: boolean
): ImportResult {
  const ids = new Map<PackageRef, number>()
  const idOf = (ref: PackageRef): number => {
    const id = ids.get(ref)
    if (id === undefined) throw new Error(`Referência sem item gravado: ${ref}.`)
    return id
  }
  const maybeId = (ref: PackageRef | null): number | null => (ref === null ? null : idOf(ref))
  const created: Record<PackageKind, number> = { team: 0, workflow: 0, agent: 0, skill: 0 }
  let reused = 0
  const add = (kind: PackageKind, ref: PackageRef, create: () => { id: number }): void => {
    const existing = reuse.get(ref)
    if (existing === undefined) created[kind]++
    else reused++
    ids.set(ref, existing ?? create().id)
  }
  const permission = (mode: string | null): string | null =>
    !keepPermissions && mode === FULL_ACCESS ? 'restrito' : mode
  const tools = (rules: string[]): string[] => (keepPermissions ? rules : [])
  const taken = {
    team: namesOf(listTeams(db)),
    workflow: namesOf(listWorkflows(db)),
    agent: namesOf(listAgents(db)),
    skill: namesOf(listSkills(db))
  }

  for (const t of file.teams) {
    add('team', t.ref, () =>
      createTeam(db, {
        name: freshName(taken.team, t.name, parentheses),
        color: t.color,
        default_model: t.default_model,
        permission_mode: permission(t.permission_mode),
        max_delegation_depth: t.max_delegation_depth,
        max_delegations_per_run: t.max_delegations_per_run,
        run_budget_usd: t.run_budget_usd,
        max_step_turns: t.max_step_turns
      })
    )
  }
  for (const s of skillsInUse(file, reuse)) {
    add('skill', s.ref, () =>
      createSkill(db, {
        name: freshName(taken.skill, s.name, dash),
        team_id: maybeId(s.team),
        description: s.description,
        body: s.body
      })
    )
  }
  for (const a of file.agents) {
    add('agent', a.ref, () =>
      createAgent(db, {
        name: freshName(taken.agent, a.name, dash),
        team_id: maybeId(a.team),
        description: a.description,
        instructions: a.instructions,
        model: a.model,
        allowed_tools: tools(a.allowed_tools),
        skill_ids: a.skills.map(idOf)
      })
    )
  }
  for (const t of file.teams) {
    const draftId = new Map(t.members.map((m, i) => [m.ref, -(i + 1)]))
    saveOrg(
      db,
      idOf(t.ref),
      t.members.map((m) => {
        const agentId = maybeId(m.agent)
        const support = new Map<number, string>()
        for (const s of m.support_agents) {
          const id = idOf(s.agent)
          if (id !== agentId && !support.has(id)) support.set(id, s.when_to_use)
        }
        return {
          id: draftId.get(m.ref)!,
          role: m.role,
          responsibility: m.responsibility,
          agent_id: agentId,
          reports_to_member_id: m.reports_to === null ? null : draftId.get(m.reports_to)!,
          can_delegate: m.can_delegate,
          iterative: m.iterative,
          pos_x: m.pos_x,
          pos_y: m.pos_y,
          workflow_ids: [],
          support_agents: [...support].map(([agent_id, when_to_use]) => ({ agent_id, when_to_use }))
        }
      })
    )
    listMembers(db, idOf(t.ref)).forEach((m, i) => ids.set(t.members[i].ref, m.id))
  }
  for (const w of file.workflows) {
    add('workflow', w.ref, () =>
      createWorkflow(db, {
        name: freshName(taken.workflow, w.name, parentheses),
        team_id: maybeId(w.team),
        description: w.description,
        graph: workflowGraph(w, idOf),
        default_model: w.default_model,
        session_mode: w.session_mode,
        permission_mode: permission(w.permission_mode),
        step_timeout_seconds: w.step_timeout_seconds,
        step_budget_usd: w.step_budget_usd,
        schedule: w.schedule,
        schedule_enabled: false,
        by_task: w.by_task,
        lean_steps: w.lean_steps,
        helper_agents: w.helper_agents,
        step_toolset: w.step_toolset,
        short_output: w.short_output,
        member_session_mode: w.member_session_mode,
        allowed_tools: normalizeAllowedTools(tools(w.allowed_tools))
      })
    )
  }
  for (const w of file.workflows) {
    for (const s of w.shared_with ?? []) {
      const pairs = s.members.map((m) => [idOf(m.owner), idOf(m.member)])
      writeTeamLink(db, idOf(w.ref), idOf(s.team), Object.fromEntries(pairs))
    }
  }
  for (const t of file.teams) {
    for (const m of t.members) {
      if (m.workflows.length > 0) {
        updateMember(db, idOf(m.ref), { workflow_ids: m.workflows.map(idOf) })
      }
    }
    setEntryWorkflows(
      db,
      idOf(t.ref),
      t.entry.map((e) => ({ workflow_id: idOf(e.workflow), mode: e.mode, enabled: e.enabled }))
    )
  }

  const kind = packageItems(file).find((i) => i.ref === file.root)!.kind
  const id = idOf(file.root)
  return { root: { kind, id, route: `${ROUTES[kind]}/${id}` }, created, reused }
}

/** `previewed` é o item existente que a prévia mostrou para cada ref. */
export function importPackage(
  db: SqliteLike,
  file: PackageFile,
  previewed: ReadonlyMap<PackageRef, number>,
  { choices, keep_permissions }: Pick<ImportInput, 'choices' | 'keep_permissions'>
): PackageResult<ImportResult> {
  const choosable = new Set([...file.agents, ...file.skills].map((i) => i.ref))
  for (const [ref, choice] of Object.entries(choices)) {
    if (!choosable.has(ref)) throw new Error(`Entrada inválida em choices.${ref}.`)
    if (choice === 'usar' && !previewed.has(ref))
      throw new Error(`Entrada inválida em choices.${ref}: não há item seu com esse nome.`)
  }
  let result: PackageResult<ImportResult> = importFailure('io')
  try {
    db.transaction(() => {
      const reuse = resolveReuse(db, file, previewed, choices)
      result = reuse
        ? { ok: true, data: write(db, file, reuse, keep_permissions) }
        : importFailure('not_found')
    })()
  } catch (error) {
    console.error('[pacotes] falha ao importar:', error)
    return importFailure('io')
  }
  return result
}
