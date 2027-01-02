import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type {
  Agent,
  AgentSkill,
  ClaudeDiscovery,
  ClaudeItem,
  TeamMember,
  Workflow,
  WorkflowGraph,
  WorkflowMemberMap,
  WorkflowSharePlan
} from '@shared/types'
import { projectAgentIssues, projectAgentNotice } from '@shared/claudeAgents'
import { checkSupportAgents, MAX_SUPPORT_AGENTS, MAX_WHEN_TO_USE } from '@shared/teamTree'
import {
  hasBlockingIssues,
  validateWorkflowGraph,
  visibleAgentIds,
  type WorkflowIssue
} from '@shared/workflowGraph'
import { FULL_ACCESS } from '../../claudeArgs'
import { emptyWorkflowGraph } from '../../workflowQueries'
import { CREATE_WORKFLOW, MEMBER_MAP } from '../../workflowSchemas'
import { fail, ok } from '../reply'
import type { ToolContext } from '../toolContext'
import { WORKFLOW_GUIDE } from '../workflowGuide'
import { confirmRisky, failFrom, service } from './workflows'
import { protectedDirError } from '../../protectedPaths'

type Service = Awaited<ReturnType<typeof service>>

const id = z.number().int().positive()
const fields = z.record(z.string(), z.unknown())

function memberView(m: TeamMember, agents: Agent[], found: ClaudeItem[]): unknown {
  const agent = agents.find((a) => a.id === m.agent_id)
  return {
    id: m.id,
    role: m.role,
    responsibility: m.responsibility,
    agent_id: m.agent_id,
    agent_name: agent?.name ?? null,
    reports_to_member_id: m.reports_to_member_id,
    is_leader: m.reports_to_member_id === null,
    can_delegate: m.can_delegate,
    iterative: m.iterative,
    workflow_ids: m.workflow_ids,
    support_agents: m.support_agents.map((s) => {
      const support = agents.find((a) => a.id === s.agent_id)
      return {
        agent_id: s.agent_id,
        name: support?.name ?? null,
        source: support?.source ?? null,
        when_to_use: s.when_to_use
      }
    }),
    notice: projectAgentNotice(agent, found) ?? undefined
  }
}

function teamView(svc: Service, teamId: number, found: ClaudeItem[]): unknown {
  const agents = svc.listAgents()
  return {
    ...svc.getTeam(teamId),
    route: `/teams/${teamId}`,
    members: svc.listMembers(teamId).map((m) => memberView(m, agents, found)),
    entry: svc.listEntryWorkflows(teamId),
    workflow_problems: svc.teamWorkflowProblems(teamId)
  }
}

function graphIssues(
  svc: Service,
  graph: WorkflowGraph,
  teamId: number | null,
  found: ClaudeDiscovery
): WorkflowIssue[] {
  const agents = svc.listAgents()
  return [
    ...validateWorkflowGraph(graph, {
      teamId,
      agentIds: visibleAgentIds(agents, teamId),
      memberIds: teamId == null ? [] : svc.listMembers(teamId).map((m) => m.id)
    }),
    ...projectAgentIssues(graph, agents, found.agents)
  ]
}

function workflowSummary(w: Workflow, issues: WorkflowIssue[]): unknown {
  const { graph, ...rest } = w
  return {
    ...rest,
    route: `/workflows/${w.id}`,
    graph: {
      nodes: graph.nodes.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        agent_id: n.agent_id ?? undefined,
        member_id: n.member_id ?? undefined
      })),
      edges: graph.edges.map(({ source, target, output, max_loops }) => ({
        source,
        target,
        output,
        max_loops
      }))
    },
    errors: issues.filter((i) => i.level === 'erro').map((i) => i.message)
  }
}

const itemView = ({ name, description, source, plugin, project }: ClaudeItem): unknown => ({
  name,
  description,
  source,
  plugin,
  project
})

const agentView = (agent: Agent): unknown => ({ ...agent, instructions: undefined })

const skillView = (skill: AgentSkill): unknown => ({ ...skill, body: undefined })

function claudeItem(found: ClaudeDiscovery, kind: 'agent' | 'skill', name: string): ClaudeItem {
  const list = kind === 'agent' ? found.agents : found.skills
  const item = list.find((i) => i.name === name.trim())
  if (item) return item
  throw new Error(
    `${kind === 'agent' ? 'Agente' : 'Skill'} ${name} não encontrado no Claude Code: veja claude_code em list_workflows.`
  )
}

interface RunSettings {
  permission_mode?: string | null
  working_dir?: string | null
  run_dir?: string
}

function protectedDirRefusal(
  next: unknown,
  current: string | null | undefined
): ReturnType<typeof fail> | null {
  const reason = typeof next === 'string' && next !== current ? protectedDirError(next) : null
  return reason ? fail('validation', reason) : null
}

function riskyChanges(current: RunSettings | null, next: RunSettings): string[] {
  const changes: string[] = []
  if (next.permission_mode === FULL_ACCESS && current?.permission_mode !== FULL_ACCESS) {
    changes.push('permissão total: o Claude Code roda sem pedir permissão')
  }
  if (next.working_dir !== undefined && next.working_dir !== (current?.working_dir ?? null)) {
    changes.push(`pasta de trabalho: ${next.working_dir ?? 'nenhuma'}`)
  } else if (
    next.permission_mode === FULL_ACCESS &&
    next.run_dir !== undefined &&
    next.run_dir !== current?.run_dir
  ) {
    changes.push(`pasta efetiva: ${next.run_dir}`)
  }
  return changes
}

function teamId(svc: Service, team: number | string): number {
  if (typeof team === 'number') return svc.getTeam(team).id
  const found = svc.listTeams().find((t) => t.name === team)
  if (!found) throw new Error(`Time ${team} não encontrado.`)
  return found.id
}

const shareView = ({ risks, ...share }: WorkflowSharePlan): unknown => ({
  ...share,
  needs_confirmation: risks.length > 0 ? risks : undefined
})

function mergeWorkflows(
  svc: Service,
  ctx: ToolContext,
  merge: { duplicate_id: number; kept_id: number; member_map?: WorkflowMemberMap },
  confirmToken: string | undefined
): ReturnType<typeof ok> {
  const { refusal, share, ...preview } = svc.previewWorkflowMerge(merge)
  const shared = share && shareView(share)
  if (refusal) return fail('app_state', refusal, { share: shared })
  const input = { ...merge, member_map: share?.member_map }
  const operation = { kind: 'workflow_merge', payload: input }
  if (!confirmToken) {
    return fail(
      'needs_confirmation',
      `Juntar "${preview.duplicate.name}" em "${preview.kept.name}" apaga a duplicata; as execuções e o que aponta para ela passam ao mantido. Confirme com o usuário.`,
      {
        confirm_token: ctx.confirmStore.issue(operation),
        preview: { ...preview, share: shared }
      }
    )
  }
  const consumed = ctx.confirmStore.consume(confirmToken, operation)
  if (!consumed.ok) return fail(consumed.code, consumed.message)
  return ok({
    ...preview,
    share: shared,
    workflow: svc.mergeWorkflow({ ...input, confirmed: true })
  })
}

export function registerWorkflowCatalogTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'list_workflows',
    {
      title: 'Times, agentes e workflows',
      description:
        'Catálogo da área de Workflows: times (membros com cargo, agente principal, agentes de apoio com o "quando usar" em support_agents, chefe e líder; workflows de entrada; workflow_problems = os que um membro ou a entrada usa e o time não roda), agentes e skills da Pamis (sem o texto), workflows com o grafo resumido, os erros de validação e os times que o compartilham (shared_with: team_id, team_name, member_map = id do membro do dono → id do membro daquele time, problem = o que falta para ele rodar, notice), e os agentes e skills instalados no Claude Code (claude_code; agent_id quando já há referência). Com workflow_id, devolve só aquele workflow com o grafo inteiro e os problemas (erros e avisos).',
      inputSchema: { workflow_id: id.optional() }
    },
    async ({ workflow_id }) => {
      try {
        const svc = await service()
        const found = svc.discoverClaudeItems()
        if (workflow_id !== undefined) {
          const w = svc.getWorkflow(workflow_id)
          return ok({
            workflow: { ...w, route: `/workflows/${w.id}` },
            issues: graphIssues(svc, w.graph, w.team_id, found)
          })
        }
        const agents = svc.listAgents()
        return ok({
          teams: svc.listTeams().map((t) => ({
            ...t,
            route: `/teams/${t.id}`,
            members: svc.listMembers(t.id).map((m) => memberView(m, agents, found.agents)),
            workflow_problems: svc.teamWorkflowProblems(t.id)
          })),
          agents: agents.map(agentView),
          skills: svc.listSkills().map(skillView),
          workflows: svc
            .listWorkflows()
            .map((w) => workflowSummary(w, graphIssues(svc, w.graph, w.team_id, found))),
          claude_code: {
            agents: found.agents.map((i) => ({
              ...(itemView(i) as object),
              agent_id:
                agents.find((a) => a.source === 'claude' && a.external_name === i.name)?.id ?? null
            })),
            skills: found.skills.map(itemView)
          }
        })
      } catch (error) {
        return failFrom(error)
      }
    }
  )

  server.registerTool(
    'workflow_guide',
    {
      title: 'Guia de workflow',
      description:
        'Devolve o guia do grafo de write_workflow: tipos de nó (com o nó Membro), ligações, condição, laço, variáveis, sessão, agenda e um exemplo. Leia antes do primeiro workflow da sessão.'
    },
    async () => ok({ guide: WORKFLOW_GUIDE })
  )

  if (ctx.caller.kind === 'step') return

  server.registerTool(
    'manage_agents',
    {
      title: 'Agentes e skills',
      description:
        'Agentes e skills da área de Workflows. kind=agent|skill. action=get (com o texto), create, update, delete (sempre exige confirm_token; recusa o que está em uso; o preview do agente traz o uso, com support=true nos membros que o têm como agente de apoio). fields do agente: name, description, instructions (Markdown, vira o system prompt), model, allowed_tools, skill_ids, team_id; da skill: name, description, body, team_id. claude_name no create referencia um agente ou skill já instalado no Claude Code (veja claude_code em list_workflows): não copia o arquivo e reaproveita a referência que já existe. Os do Claude Code são só leitura aqui. Modelo sempre com a versão ("Opus 5.6" ou "claude-opus-5-6"): apelido (opus) é recusado, e o já gravado continua valendo.',
      inputSchema: {
        kind: z.enum(['agent', 'skill']),
        action: z.enum(['get', 'create', 'update', 'delete']),
        id: id.optional(),
        claude_name: z.string().trim().min(1).max(200).optional(),
        fields: fields.optional(),
        confirm_token: z.string().optional()
      }
    },
    async ({ kind, action, id: itemId, claude_name, fields: input = {}, confirm_token }) => {
      try {
        const svc = await service()
        const isAgent = kind === 'agent'
        if (action === 'create') {
          if (!claude_name) {
            const local = { ...input, source: 'local', external_name: null }
            return ok(isAgent ? svc.createAgent(local) : svc.createSkill(local))
          }
          const item = claudeItem(svc.discoverClaudeItems(), kind, claude_name)
          const reference = {
            description: item.description,
            ...input,
            name: typeof input.name === 'string' ? input.name : item.name,
            source: 'claude',
            external_name: item.name
          }
          if (isAgent) return ok(svc.createAgent(reference))
          const stored = svc
            .listSkills()
            .find((s) => s.source === 'claude' && s.external_name === item.name)
          return ok(stored ?? svc.createSkill(reference))
        }

        if (itemId === undefined) return fail('validation', `action=${action} exige id.`)
        const current = isAgent ? svc.getAgent(itemId) : svc.getSkill(itemId)
        if (action === 'get') {
          const item =
            current.source === 'claude' && current.external_name
              ? (isAgent
                  ? svc.discoverClaudeItems().agents
                  : svc.discoverClaudeItems().skills
                ).find((i) => i.name === current.external_name)
              : undefined
          return ok({ ...current, claude_code: item ?? undefined })
        }
        if (action === 'update') {
          if (current.source === 'claude') {
            return fail(
              'app_state',
              `${current.name} vem do Claude Code e é só leitura aqui: edite o arquivo dele.`
            )
          }
          const patch = { ...input, source: undefined, external_name: undefined }
          return ok(isAgent ? svc.updateAgent(itemId, patch) : svc.updateSkill(itemId, patch))
        }

        const operation = { kind: 'delete_structure', payload: { entity: kind, id: itemId } }
        if (!confirm_token) {
          const usage = isAgent
            ? svc.listAgentUsage().find((u) => u.agent_id === itemId)
            : undefined
          return fail(
            'needs_confirmation',
            `Excluir ${isAgent ? 'o agente' : 'a skill'} "${current.name}" é permanente. Confirme com o usuário.`,
            {
              confirm_token: ctx.confirmStore.issue(operation),
              preview: { id: itemId, name: current.name, source: current.source, usage }
            }
          )
        }
        const consumed = ctx.confirmStore.consume(confirm_token, operation)
        if (!consumed.ok) return fail(consumed.code, consumed.message)
        if (isAgent) svc.deleteAgent(itemId)
        else svc.deleteSkill(itemId)
        return ok({ deleted: itemId, kind })
      } catch (error) {
        return failFrom(error)
      }
    }
  )

  server.registerTool(
    'manage_teams',
    {
      title: 'Times e organograma',
      description:
        'Times da área de Workflows. entity=team: get, create, update, delete (id; fields name, color, working_dir, default_model, permission_mode restrito|total, max_delegation_depth, max_delegations_per_run, run_budget_usd, 0 = sem teto, max_step_turns = limite de turnos de cada passo de membro e delegação, null = sem limite; o max_turns do nó vem antes). Passar a permission_mode total ou mudar working_dir exige confirm_token. entity=member: create (team_id; fields role, responsibility, agent_id, reports_to_member_id, can_delegate, iterative, workflow_ids), update, delete, make_leader (id do membro). iterative=true (modo iterativo, desligado por padrão) libera ao membro a tool ask_user: ele pergunta ao usuário pelo Feed quando faltar uma decisão e o passo espera a resposta. Sem reports_to_member_id, o membro novo responde ao primeiro líder; reports_to_member_id=null desliga do chefe e o membro vira líder do próprio ramo; make_leader põe o membro no topo com os líderes atuais abaixo. claude_agent (nome de um agente do Claude Code) no lugar de agent_id cria ou reaproveita a referência. support_agents (create e update do membro) troca a lista inteira de agentes de apoio, em ordem: [{ agent: id ou nome, when_to_use }]; o nome vale para agente do catálogo ou do Claude Code (cria a referência); lista vazia limpa. O membro chama os apoios sozinho, no mesmo passo, sem contar no limite de delegações; o agente principal não entra como apoio. entity=entry: action=set troca a lista de workflows de entrada do time (team_id; entries em ordem, mode cadeia|isolado, enabled). delete sempre exige confirm_token. default_model sempre com a versão ("Opus 5.6" ou "claude-opus-5-6"): apelido (opus) é recusado, e o já gravado continua valendo. Todo time precisa de default_model: create sem ele é recusado, e time sem modelo não começa execução.',
      inputSchema: {
        entity: z.enum(['team', 'member', 'entry']),
        action: z.enum(['get', 'create', 'update', 'delete', 'make_leader', 'set']),
        id: id.optional(),
        team_id: id.optional(),
        fields: fields.optional(),
        claude_agent: z.string().trim().min(1).max(200).optional(),
        support_agents: z
          .array(
            z.object({
              agent: z.union([id, z.string().trim().min(1).max(200)]),
              when_to_use: z.string().max(MAX_WHEN_TO_USE).optional()
            })
          )
          .max(MAX_SUPPORT_AGENTS)
          .optional(),
        entries: z
          .array(
            z.object({
              workflow_id: id,
              mode: z.enum(['cadeia', 'isolado']).optional(),
              enabled: z.boolean().optional()
            })
          )
          .max(50)
          .optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      const { entity, action, id: targetId, team_id, fields: input = {}, confirm_token } = args
      const allowed = {
        team: ['get', 'create', 'update', 'delete'],
        member: ['create', 'update', 'delete', 'make_leader'],
        entry: ['set']
      }[entity]
      if (!allowed.includes(action)) {
        return fail('validation', `entity=${entity} aceita action ${allowed.join(', ')}.`)
      }
      try {
        const svc = await service()
        const found = svc.discoverClaudeItems()

        if (entity === 'entry') {
          if (team_id === undefined) return fail('validation', 'entity=entry exige team_id.')
          return ok({ team_id, entry: svc.setEntryWorkflows(team_id, args.entries ?? []) })
        }

        if (entity === 'team') {
          if (action === 'create' || action === 'update') {
            if (action === 'update' && targetId === undefined) {
              return fail('validation', 'action=update exige id.')
            }
            const current = action === 'update' ? svc.getTeam(targetId) : null
            const dirError = protectedDirRefusal(input.working_dir, current?.working_dir)
            if (dirError) return dirError
            const refusal = confirmRisky(
              ctx,
              riskyChanges(current, input as RunSettings),
              { kind: 'team_permission', payload: { id: targetId ?? null, input } },
              confirm_token,
              `O time "${current?.name ?? input.name}"`
            )
            if (refusal) return refusal
          }
          if (action === 'create') return ok(teamView(svc, svc.createTeam(input).id, found.agents))
          if (targetId === undefined) return fail('validation', `action=${action} exige id.`)
          if (action === 'get') return ok(teamView(svc, svc.getTeam(targetId).id, found.agents))
          if (action === 'update') {
            svc.updateTeam(targetId, input)
            return ok(teamView(svc, targetId, found.agents))
          }
          const team = svc.getTeam(targetId)
          const operation = { kind: 'delete_structure', payload: { entity: 'team', id: team.id } }
          if (!confirm_token) {
            return fail(
              'needs_confirmation',
              `Excluir o time "${team.name}" apaga os membros, o organograma e a lista de entrada. Confirme com o usuário.`,
              {
                confirm_token: ctx.confirmStore.issue(operation),
                preview: { id: team.id, name: team.name, members: svc.listMembers(team.id).length }
              }
            )
          }
          const consumed = ctx.confirmStore.consume(confirm_token, operation)
          if (!consumed.ok) return fail(consumed.code, consumed.message)
          svc.deleteTeam(team.id)
          return ok({ deleted: team.id, entity })
        }

        if (action === 'create' && team_id === undefined) {
          return fail('validation', 'entity=member exige team_id.')
        }
        if (action !== 'create' && targetId === undefined) {
          return fail('validation', `action=${action} exige id.`)
        }
        const claudeRef = (name: string): number => {
          const claude = claudeItem(found, 'agent', name)
          return svc.createAgent({
            name: claude.name,
            description: claude.description,
            source: 'claude',
            external_name: claude.name
          }).id
        }
        const agentRef = args.claude_agent ? { agent_id: claudeRef(args.claude_agent) } : {}
        let supportRef = {}
        if (args.support_agents && (action === 'create' || action === 'update')) {
          const current = action === 'update' ? svc.getMember(targetId) : null
          const teamId = current?.team_id ?? team_id ?? null
          const agents = svc.listAgents()
          const visible = visibleAgentIds(agents, teamId)
          const support = args.support_agents.map(({ agent, when_to_use }) => ({
            agent_id:
              typeof agent === 'number'
                ? svc.getAgent(agent).id
                : (agents.find((a) => a.name === agent && visible.includes(a.id))?.id ??
                  claudeRef(agent)),
            when_to_use: when_to_use ?? ''
          }))
          const main =
            'agent_id' in agentRef
              ? agentRef.agent_id
              : input.agent_id !== undefined
                ? input.agent_id
                : (current?.agent_id ?? null)
          const error = checkSupportAgents(
            typeof main === 'number' ? main : null,
            support,
            visibleAgentIds(svc.listAgents(), teamId)
          )
          if (error) return fail('validation', error)
          supportRef = { support_agents: support }
        }
        const memberReply = (member: TeamMember): ReturnType<typeof ok> => {
          const agents = svc.listAgents()
          return ok({
            member: memberView(member, agents, found.agents),
            members: svc.listMembers(member.team_id).map((m) => memberView(m, agents, found.agents))
          })
        }
        if (action === 'create') {
          return memberReply(svc.createMember({ ...input, ...agentRef, ...supportRef, team_id }))
        }
        if (action === 'update')
          return memberReply(svc.updateMember(targetId, { ...input, ...agentRef, ...supportRef }))
        if (action === 'make_leader') return memberReply(svc.makeTeamLeader(targetId))

        const member = svc.getMember(targetId)
        const operation = { kind: 'delete_structure', payload: { entity: 'member', id: member.id } }
        if (!confirm_token) {
          return fail(
            'needs_confirmation',
            `Excluir o membro "${member.role}" é permanente; os subordinados diretos passam ao chefe dele. Confirme com o usuário.`,
            {
              confirm_token: ctx.confirmStore.issue(operation),
              preview: { id: member.id, role: member.role, usage: svc.memberUsage(member.id) }
            }
          )
        }
        const consumed = ctx.confirmStore.consume(confirm_token, operation)
        if (!consumed.ok) return fail(consumed.code, consumed.message)
        svc.deleteMember(member.id)
        return ok({ deleted: member.id, entity })
      } catch (error) {
        return failFrom(error)
      }
    }
  )

  server.registerTool(
    'write_workflow',
    {
      title: 'Gravar workflow',
      description:
        'Cria (sem workflow_id) ou altera um workflow: dados, grafo e agenda. Só os campos enviados mudam; graph troca o grafo inteiro. Leia workflow_guide antes. O grafo é validado antes de gravar: com erro, nada é gravado e issues diz onde. A resposta traz o workflow resumido e os avisos. Passar a permissão total (própria ou herdada do time), mudar working_dir ou, com permissão total, mudar a pasta efetiva (project_id, team_id) exige confirm_token. default_model e o model de cada nó sempre com a versão ("Opus 5.6" ou "claude-opus-5-6"): apelido (opus) é recusado, e o já gravado continua valendo. shared_with troca a lista inteira de outros times que usam o workflow: [{ team: id ou nome, member_map: { "<id do membro do dono>": <id do membro daquele time> } }]; sem member_map, a Pamis sugere os pares (mesmo agente, depois mesmo cargo) e devolve o mapa gravado; par faltando recusa e diz qual; lista vazia desfaz os vínculos. merge_from (com workflow_id = o que fica, e member_map se a sugestão não servir) junta uma duplicata neste workflow: execuções, tarefas, membros, entradas e regras dela passam para cá e ela é apagada; sempre exige confirm_token. Para rodar, use run_workflow.',
      inputSchema: {
        workflow_id: id.optional(),
        ...CREATE_WORKFLOW.partial().shape,
        shared_with: z
          .array(
            z.object({
              team: z.union([id, z.string().trim().min(1).max(200)]),
              member_map: MEMBER_MAP.optional()
            })
          )
          .max(50)
          .optional(),
        merge_from: id.optional(),
        member_map: MEMBER_MAP.optional(),
        confirm_token: z.string().optional()
      }
    },
    async ({ workflow_id, confirm_token, shared_with, merge_from, member_map, ...input }) => {
      try {
        const svc = await service()
        if (merge_from !== undefined) {
          const extra = [
            ...(shared_with ? ['shared_with'] : []),
            ...Object.keys(input).filter((key) => input[key as keyof typeof input] !== undefined)
          ]
          if (workflow_id === undefined || extra.length > 0) {
            return fail(
              'validation',
              'merge_from vai só com workflow_id (o que fica), member_map e confirm_token.'
            )
          }
          return mergeWorkflows(
            svc,
            ctx,
            { duplicate_id: merge_from, kept_id: workflow_id, member_map },
            confirm_token
          )
        }
        if (member_map) {
          return fail('validation', 'member_map vai com merge_from ou dentro de shared_with.')
        }
        const current = workflow_id === undefined ? null : svc.getWorkflow(workflow_id)
        const graph = input.graph ?? current?.graph ?? emptyWorkflowGraph()
        const ownerId = input.team_id !== undefined ? input.team_id : (current?.team_id ?? null)
        if (ownerId != null) svc.getTeam(ownerId)
        const issues = graphIssues(svc, graph, ownerId, svc.discoverClaudeItems())
        if (hasBlockingIssues(issues)) {
          const first = issues.find((i) => i.level === 'erro')
          return fail('validation', `O grafo tem erro e não foi gravado: ${first?.message}`, {
            issues
          })
        }
        const teamMode = (team: number | null): string | null =>
          team == null ? null : (svc.getTeam(team).permission_mode ?? null)
        const dirError = protectedDirRefusal(input.working_dir, current?.working_dir)
        if (dirError) return dirError
        const ownMode =
          input.permission_mode !== undefined
            ? input.permission_mode
            : (current?.permission_mode ?? null)
        const draft = {
          graph,
          team_id: ownerId,
          permission_mode: ownMode,
          working_dir:
            input.working_dir !== undefined ? input.working_dir : (current?.working_dir ?? null),
          project_id:
            input.project_id !== undefined ? input.project_id : (current?.project_id ?? null)
        }
        const before = current?.shared_with ?? []
        const shares = shared_with
          ? shared_with.map((s) => svc.planShare(draft, teamId(svc, s.team), s.member_map))
          : before
              .filter((s) => s.team_id !== ownerId)
              .map((s) => svc.planShare(draft, s.team_id, s.member_map))
        if (shared_with) {
          const incomplete = shares.find((s) => s.problem)
          if (incomplete) {
            return fail(
              'validation',
              `O time ${incomplete.team_name} não pode usar o workflow: ${incomplete.problem}. Nada foi gravado.`,
              { shared_with: shares.map(shareView) }
            )
          }
          if (new Set(shares.map((s) => s.team_id)).size !== shares.length) {
            return fail('validation', 'Cada time entra uma vez só em shared_with.')
          }
        }
        const knownRisks = current
          ? before.flatMap((s) => svc.planShare(current, s.team_id, s.member_map).risks)
          : []
        const newRisks = shares.flatMap((s) => s.risks).filter((r) => !knownRisks.includes(r))
        const links = shares.map(({ team_id, member_map }) => ({ team_id, member_map }))
        const refusal = confirmRisky(
          ctx,
          riskyChanges(
            current && {
              permission_mode: current.permission_mode ?? teamMode(current.team_id),
              working_dir: current.working_dir,
              run_dir: svc.workflowRunDir(current)
            },
            {
              permission_mode: ownMode ?? teamMode(ownerId),
              working_dir: input.working_dir,
              run_dir: svc.workflowRunDir(draft)
            }
          ).concat(newRisks),
          {
            kind: 'workflow_permission',
            payload: { workflow_id: workflow_id ?? null, input, links: shared_with && links }
          },
          confirm_token,
          `O workflow "${current?.name ?? input.name}"`
        )
        if (refusal) return refusal
        const saved = shared_with
          ? svc.saveSharedWorkflow(current?.id ?? null, input, links)
          : current
            ? svc.updateWorkflow(current.id, input)
            : svc.createWorkflow(input)
        return ok({ workflow: workflowSummary(saved, issues), warnings: issues })
      } catch (error) {
        return failFrom(error)
      }
    }
  )
}
