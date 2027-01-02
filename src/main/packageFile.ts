import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { z } from 'zod'
import type { WorkflowGraph } from '@shared/types'
import {
  PACKAGE_FORMAT,
  PACKAGE_MAX_BYTES,
  PACKAGE_VERSION,
  type PackageContent,
  type PackageError,
  type PackageFailure,
  type PackageFile,
  type PackageRef,
  type PackageResult,
  type PackageWorkflow
} from '@shared/packageTypes'
import { checkOrg, checkSupportAgents } from '@shared/teamTree'
import {
  CREATE_AGENT,
  CREATE_SKILL,
  CREATE_TEAM,
  CREATE_WORKFLOW,
  edge,
  name,
  node,
  TEAM_ENTRY,
  TEAM_ORG,
  uniqueIds
} from './workflowSchemas'

const MAX_ITEMS = 500

export const PACKAGE_REF = z.string().regex(/^(team|member|workflow|agent|skill)-\d{1,6}$/)
const team = PACKAGE_REF.nullable()

const member = TEAM_ORG.element
  .omit({
    id: true,
    agent_id: true,
    reports_to_member_id: true,
    workflow_ids: true,
    support_agents: true
  })
  .extend({
    ref: PACKAGE_REF,
    role: name,
    agent: PACKAGE_REF.nullable(),
    reports_to: PACKAGE_REF.nullable(),
    workflows: z.array(PACKAGE_REF).max(200),
    support_agents: z.array(
      TEAM_ORG.element.shape.support_agents.element
        .omit({ agent_id: true })
        .extend({ agent: PACKAGE_REF })
    )
  })

const packageTeam = CREATE_TEAM.omit({ working_dir: true, max_step_turns: true })
  .required()
  .extend({
    ref: PACKAGE_REF,
    max_step_turns: CREATE_TEAM.shape.max_step_turns.unwrap().unwrap().optional(),
    members: z.array(member).max(200),
    entry: z
      .array(
        TEAM_ENTRY.element.omit({ workflow_id: true }).required().extend({ workflow: PACKAGE_REF })
      )
      .max(50)
  })

const packageNode = node.omit({ member_id: true, agent_id: true, skill_ids: true }).extend({
  member: PACKAGE_REF.optional(),
  agent: PACKAGE_REF.optional(),
  skills: z.array(PACKAGE_REF).optional()
})

const packageWorkflow = CREATE_WORKFLOW.omit({
  team_id: true,
  project_id: true,
  working_dir: true,
  graph: true,
  allowed_tools: true,
  lean_steps: true,
  helper_agents: true,
  step_toolset: true,
  short_output: true,
  member_session_mode: true
})
  .required()
  .extend({
    ref: PACKAGE_REF,
    team,
    lean_steps: z.boolean().optional(),
    helper_agents: z.boolean().optional(),
    step_toolset: z.boolean().optional(),
    short_output: z.boolean().optional(),
    member_session_mode: CREATE_WORKFLOW.shape.member_session_mode,
    graph: z.object({
      nodes: z.array(packageNode).max(500).superRefine(uniqueIds),
      edges: z.array(edge).max(2000).superRefine(uniqueIds)
    }),
    allowed_tools: CREATE_AGENT.shape.allowed_tools.unwrap(),
    shared_with: z
      .array(
        z.object({
          team: PACKAGE_REF,
          members: z.array(z.object({ owner: PACKAGE_REF, member: PACKAGE_REF })).max(200)
        })
      )
      .max(MAX_ITEMS)
      .optional()
  })

const packageAgent = CREATE_AGENT.omit({
  team_id: true,
  source: true,
  external_name: true,
  skill_ids: true
})
  .required()
  .extend({ ref: PACKAGE_REF, team, skills: z.array(PACKAGE_REF) })

const packageSkill = CREATE_SKILL.omit({ team_id: true, source: true, external_name: true })
  .required()
  .extend({ ref: PACKAGE_REF, team })

export const PACKAGE_SCHEMA = z.object({
  format: z.literal(PACKAGE_FORMAT),
  version: z.union([z.literal(1), z.literal(PACKAGE_VERSION)]),
  app_version: z.string().max(100),
  exported_at: z.string().max(100),
  root: PACKAGE_REF,
  teams: z.array(packageTeam).max(MAX_ITEMS),
  workflows: z.array(packageWorkflow).max(MAX_ITEMS),
  agents: z.array(packageAgent).max(MAX_ITEMS),
  skills: z.array(packageSkill).max(MAX_ITEMS)
})

const [ruleCondition, aiCondition] = node.shape.condition.unwrap().options

// Retrato do que a v4.10.0 lê: campo novo nunca entra aqui.
const VERSION_1 = z.object({
  teams: z.array(
    packageTeam.pick({
      ref: true,
      name: true,
      color: true,
      default_model: true,
      permission_mode: true,
      max_delegation_depth: true,
      max_delegations_per_run: true,
      run_budget_usd: true,
      members: true,
      entry: true
    })
  ),
  workflows: z.array(
    packageWorkflow
      .pick({
        ref: true,
        team: true,
        name: true,
        description: true,
        default_model: true,
        session_mode: true,
        permission_mode: true,
        step_timeout_seconds: true,
        step_budget_usd: true,
        schedule: true,
        schedule_enabled: true,
        by_task: true,
        allowed_tools: true
      })
      .extend({
        graph: z.object({
          nodes: z.array(
            packageNode
              .pick({
                id: true,
                position: true,
                title: true,
                prompt: true,
                model: true,
                session: true,
                member: true,
                agent: true,
                skills: true,
                can_delegate: true,
                result: true,
                ask: true,
                deadline_minutes: true
              })
              .extend({
                type: node.shape.type.exclude(['comando']),
                condition: z
                  .discriminatedUnion('type', [ruleCondition.omit({ field: true }), aiCondition])
                  .optional()
              })
          ),
          edges: z.array(edge)
        })
      })
  )
})

const HEADER = z.object({
  format: z.literal(PACKAGE_FORMAT),
  version: z.number().int().positive()
})

const OPEN_ERRORS = {
  invalid:
    'Ele não é um pacote da Pamis ou está incompleto. Baixe de novo, ou peça outro a quem publicou.',
  newer_version: 'Atualize a Pamis e importe o arquivo de novo.',
  too_large:
    'Um pacote da Pamis só tem texto e fica bem menor que isso. Confira se é o arquivo certo.',
  io: 'Ele pode ter sido movido ou estar sem permissão de leitura. Escolha o arquivo de novo.'
} satisfies Partial<Record<PackageError, string>>

export const openFailure = (reason: keyof typeof OPEN_ERRORS): PackageFailure => ({
  ok: false,
  reason,
  message: OPEN_ERRORS[reason]
})

// Os schemas reaproveitados descartam campo desconhecido em vez de recusar, em qualquer nível.
function droppedField(raw: unknown, parsed: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false
  const kept = parsed as Record<string, unknown>
  return Object.entries(raw).some(
    ([key, value]) => !Object.hasOwn(kept, key) || droppedField(value, kept[key])
  )
}

/** A menor versão que lê o conteúdo: a 1 só quando a v4.10.0 conhece todos os campos dele. */
export function packageVersion({ teams, workflows }: PackageContent): PackageFile['version'] {
  const content = { teams, workflows }
  const parsed = VERSION_1.safeParse(content)
  return parsed.success && !droppedField(content, parsed.data) ? 1 : PACKAGE_VERSION
}

const repeated = (refs: PackageRef[]): boolean => new Set(refs).size !== refs.length

const visibleTo = (
  item: { team: PackageRef | null } | undefined,
  team: PackageRef | null
): boolean => item !== undefined && (item.team === null || item.team === team)

const byRef = <T extends { ref: PackageRef }>(items: T[]): Map<PackageRef, T> =>
  new Map(items.map((i) => [i.ref, i]))

/** Toda referência existe, é do tipo certo e vale para o time de quem a usa. */
function hasBrokenReference(file: PackageFile): boolean {
  const teams = byRef(file.teams)
  const workflows = byRef(file.workflows)
  const agents = byRef(file.agents)
  const skills = byRef(file.skills)
  const items = [...file.teams, ...file.workflows, ...file.agents, ...file.skills]
  const refs = [...items, ...file.teams.flatMap((t) => t.members)].map((i) => i.ref)
  if (repeated(refs) || !items.some((i) => i.ref === file.root)) return true
  const number = new Map(refs.map((ref, i) => [ref, i + 1]))
  const idOf = (ref: PackageRef): number => number.get(ref) ?? 0

  const badTeam = ({ team }: { team: PackageRef | null }): boolean =>
    team !== null && !teams.has(team)
  if ([...file.workflows, ...file.agents, ...file.skills].some(badTeam)) return true

  const badAgent = file.agents.some(
    (a) => repeated(a.skills) || a.skills.some((s) => !visibleTo(skills.get(s), a.team))
  )
  const membersOf = (ref: PackageRef | null): Set<PackageRef> =>
    new Set(ref === null ? [] : teams.get(ref)?.members.map((m) => m.ref))
  const badNode = file.workflows.some((w) => {
    const members = membersOf(w.team)
    return w.graph.nodes.some(
      (n) =>
        (n.member !== undefined && (n.type !== 'membro' || !members.has(n.member))) ||
        (n.agent !== undefined &&
          (n.type === 'membro' || !visibleTo(agents.get(n.agent), w.team))) ||
        n.skills?.some((s) => !visibleTo(skills.get(s), w.team))
    )
  })
  const badShare = file.workflows.some((w) => {
    const shares = w.shared_with ?? []
    const owners = membersOf(w.team)
    return (
      repeated(shares.map((s) => s.team)) ||
      shares.some((s) => {
        const members = membersOf(s.team)
        return (
          !teams.has(s.team) ||
          s.team === w.team ||
          repeated(s.members.map((m) => m.owner)) ||
          s.members.some((m) => !owners.has(m.owner) || !members.has(m.member))
        )
      })
    )
  })
  const badTeamContent = file.teams.some((t) => {
    const visible = file.agents.filter((a) => visibleTo(a, t.ref)).map((a) => idOf(a.ref))
    const org = t.members.map((m) => ({
      id: idOf(m.ref),
      team_id: idOf(t.ref),
      reports_to_member_id: m.reports_to === null ? null : idOf(m.reports_to)
    }))
    const entry = t.entry.map((e) => e.workflow)
    return (
      checkOrg(org) !== null ||
      repeated(entry) ||
      entry.some((ref) => !workflows.has(ref)) ||
      t.members.some(
        (m) =>
          (m.agent !== null && !visibleTo(agents.get(m.agent), t.ref)) ||
          repeated(m.workflows) ||
          m.workflows.some((ref) => !workflows.has(ref)) ||
          checkSupportAgents(
            m.agent === null ? null : idOf(m.agent),
            m.support_agents.map((s) => ({
              agent_id: idOf(s.agent),
              when_to_use: s.when_to_use
            })),
            visible
          ) !== null
      )
    )
  })
  return badAgent || badNode || badShare || badTeamContent
}

/** O arquivo vem da internet: nada dele é usado antes de passar por aqui. */
export function parsePackage(bytes: Uint8Array): PackageResult<PackageFile> {
  let raw: unknown
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return openFailure('invalid')
  }
  const header = HEADER.safeParse(raw)
  if (!header.success) return openFailure('invalid')
  if (header.data.version > PACKAGE_VERSION) return openFailure('newer_version')
  const parsed = PACKAGE_SCHEMA.safeParse(raw)
  if (!parsed.success || droppedField(raw, parsed.data)) return openFailure('invalid')
  const file: PackageFile = parsed.data
  return hasBrokenReference(file) ? openFailure('invalid') : { ok: true, data: file }
}

async function readBytes(path: string): Promise<PackageResult<Uint8Array>> {
  // Sem O_NONBLOCK, abrir um FIFO espera para sempre por quem escreva nele.
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile()) return openFailure('invalid')
    if (info.size > PACKAGE_MAX_BYTES) return openFailure('too_large')
    // Um byte a mais denuncia o arquivo que cresceu depois do stat.
    const buffer = Buffer.alloc(PACKAGE_MAX_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > PACKAGE_MAX_BYTES) return openFailure('too_large')
    return { ok: true, data: buffer.subarray(0, length) }
  } finally {
    await handle.close()
  }
}

export async function readPackage(path: string): Promise<PackageResult<PackageFile>> {
  try {
    const bytes = await readBytes(path)
    return bytes.ok ? parsePackage(bytes.data) : bytes
  } catch (error) {
    console.error('[pacotes] falha ao ler o arquivo:', error)
    return openFailure('io')
  }
}

export function workflowGraph(
  { graph }: PackageWorkflow,
  idOf: (ref: PackageRef) => number
): WorkflowGraph {
  return {
    nodes: graph.nodes.map(({ member, agent, skills, ...rest }) => ({
      ...rest,
      ...(member && { member_id: idOf(member) }),
      ...(agent && { agent_id: idOf(agent) }),
      ...(skills && { skill_ids: skills.map(idOf) })
    })),
    edges: graph.edges
  }
}
