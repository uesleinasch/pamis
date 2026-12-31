import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { ProjectDelivery, ProjectDeliveryTarget } from '@shared/types'
import { getProject } from '../../database'
import { capList } from '../listCap'
import { fail, ok } from '../reply'
import type { ToolContext } from '../toolContext'
import { resolveProject, resolveTeam, resolveWorkflow } from './tasks'
import { confirmRisky, failFrom } from './workflows'

const LIST_DEFAULT_LIMIT = 20

const AUTO_MODE_CHANGE =
  'auto mode ligado: os pedidos de permissão são permitidos e as perguntas Confirmar são respondidas Sim sem esperar o usuário'

// Import dinâmico pelo mesmo ciclo de workflows.ts: o serviço chega a mcp/transport pelo runner.
const service = (): Promise<typeof import('../../projectDeliveryService')> =>
  import('../../projectDeliveryService')

const NOT_RUN = 'A tarefa não rodou: falta confirmar o acesso total. '

const NAME_OR_ID = z.union([z.string(), z.number()])

const route = (projectId: number): string => `/project/${projectId}`

const view = (delivery: ProjectDelivery): unknown => ({
  ...delivery,
  route: route(delivery.project_id)
})

function summary(delivery: ProjectDelivery): unknown {
  const { tasks, ...rest } = delivery
  return {
    ...rest,
    done: tasks.filter((task) => task.result !== 'andando').length,
    route: route(delivery.project_id)
  }
}

type Failure = ReturnType<typeof fail>

function resolveTarget(
  team: string | number | undefined,
  workflow: string | number | undefined
): { ok: true; target: ProjectDeliveryTarget } | { ok: false; response: Failure } {
  if ((team === undefined) === (workflow === undefined)) {
    return { ok: false, response: fail('validation', 'Informe team ou workflow, um dos dois.') }
  }
  const found = team !== undefined ? resolveTeam(team) : resolveWorkflow(workflow!)
  if (!found.ok) return found
  return { ok: true, target: { kind: team !== undefined ? 'team' : 'workflow', id: found.id } }
}

function confirmDirs(
  ctx: ToolContext,
  dirs: string[],
  payload: Record<string, unknown>,
  confirmToken: string | undefined,
  projectId: number,
  notice = ''
): Failure | null {
  if (dirs.length === 0) return null
  return confirmRisky(
    ctx,
    [...dirs.map((dir) => `permissão total na pasta ${dir}`), AUTO_MODE_CHANGE],
    { kind: 'project_delivery_dirs', payload: { ...payload, dirs } },
    confirmToken,
    `${notice}A entrega do projeto "${getProject(projectId)?.name ?? projectId}"`,
    { dirs }
  )
}

export function registerProjectDeliveryTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'project_delivery',
    {
      title: 'Entrega de projeto',
      description:
        'Entrega um projeto a um time, ou roda um workflow nele: a Pamis executa as tarefas do projeto sozinha, uma por vez, na ordem da sequência. Projeto, time e workflow aceitam nome ou id. action=preview (project e team ou workflow) mostra o que entra (tasks), o que espera (waiting), o que fica de fora (skipped), os workflows e as pastas com acesso total, ou a recusa (refusal). action=start começa a entrega: plan_first cria e roda antes a tarefa "Planejar o projeto" (sem informar, liga quando nenhuma tarefa pode entrar) e budget_usd é o teto de gasto. Com acesso total, start devolve needs_confirmation com as pastas: mostre ao usuário e repita com confirm_token. action=get lê a última entrega do projeto: status (ativa, aguardando, pausada, concluida, encerrada), pause_kind, reason, pending_dirs, gasto e o resultado de cada tarefa. action=list lista as entregas, mais novas primeiro, com os filtros team, workflow e open. action=pause pausa: a tarefa da vez termina e a próxima não começa. action=resume retoma: resume=continuar segue (com budget_usd novo quando parou no teto; null tira o teto), resume=repetir tenta de novo a tarefa que falhou (com budget_usd novo quando o gasto já chegou ao teto) e resume=pular a deixa para trás; pasta com acesso total ainda não confirmada (pending_dirs, em continuar e em repetir) devolve needs_confirmation, e nada roda antes do confirm_token. Projeto que deixa de ser ativo pausa a entrega (pause_kind projeto): continuar e repetir são recusados até ele voltar para ativo. action=stop encerra a entrega e cancela o que está na fila. Só uma entrega aberta por projeto.',
      inputSchema: {
        action: z.enum(['preview', 'start', 'get', 'list', 'pause', 'resume', 'stop']),
        project: NAME_OR_ID.optional().describe('Projeto (nome ou id). Só list dispensa.'),
        team: NAME_OR_ID.optional().describe(
          'preview/start: time que recebe o projeto (nome ou id). list: filtro.'
        ),
        workflow: NAME_OR_ID.optional().describe(
          'preview/start: workflow que roda em cada tarefa (nome ou id). list: filtro.'
        ),
        plan_first: z.boolean().optional(),
        budget_usd: z.number().positive().nullable().optional(),
        resume: z.enum(['continuar', 'repetir', 'pular']).optional(),
        open: z.boolean().optional().describe('list: true só as abertas, false só as encerradas.'),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      const { action, confirm_token } = args
      try {
        const svc = await service()

        if (action === 'list') {
          const filters: { team_id?: number; workflow_id?: number; open?: boolean } = {}
          if (args.team !== undefined) {
            const team = resolveTeam(args.team)
            if (!team.ok) return team.response
            filters.team_id = team.id
          }
          if (args.workflow !== undefined) {
            const workflow = resolveWorkflow(args.workflow)
            if (!workflow.ok) return workflow.response
            filters.workflow_id = workflow.id
          }
          if (args.open !== undefined) filters.open = args.open
          const offset = args.offset ?? 0
          const page = svc
            .listProjectDeliveries({ ...filters, limit: args.limit ?? LIST_DEFAULT_LIMIT, offset })
            .map(summary)
          const deliveries = capList(page, ctx.listMaxChars)
          const total = svc.countProjectDeliveries(filters)
          const next = offset + deliveries.length
          return ok({
            total,
            ...(deliveries.length > 0 && next < total && { next_offset: next }),
            ...(deliveries.length < page.length && {
              hint: `Vieram ${deliveries.length} das ${page.length} entregas desta página, pelo tamanho da resposta. Continue com offset=${next} ou filtre mais.`
            }),
            deliveries
          })
        }

        if (args.project === undefined) {
          return fail('validation', `action=${action} exige project.`)
        }
        const project = resolveProject(args.project)
        if (!project.ok) return project.response

        if (action === 'preview' || action === 'start') {
          const resolved = resolveTarget(args.team, args.workflow)
          if (!resolved.ok) return resolved.response
          const { target } = resolved
          const preview = svc.previewProjectDelivery(project.id, target)
          if (action === 'preview') return ok(preview)
          const input = {
            project_id: project.id,
            target,
            plan_first: args.plan_first ?? preview.tasks.length === 0,
            budget_usd: args.budget_usd ?? null
          }
          const dirs = preview.full_access_dirs
          const refusal = confirmDirs(ctx, dirs, input, confirm_token, project.id)
          if (refusal) return refusal
          return ok(view(svc.startProjectDelivery({ ...input, confirmed_dirs: dirs })))
        }

        const delivery = svc.getProjectDelivery(project.id)
        if (!delivery) return fail('not_found', 'Este projeto ainda não teve entrega.')
        if (action === 'get') return ok(view(delivery))
        if (action === 'pause') return ok(view(svc.pauseProjectDelivery(delivery.id)))
        if (action === 'stop') return ok(view(svc.stopProjectDelivery(delivery.id)))

        if (!args.resume) return fail('validation', 'action=resume exige resume.')
        const options = args.budget_usd !== undefined ? { budget_usd: args.budget_usd } : {}
        const resume = args.resume
        const confirm = (pending: string[], token: string | undefined): Failure | null =>
          confirmDirs(
            ctx,
            pending,
            { delivery_id: delivery.id, resume, ...options },
            token,
            project.id,
            resume === 'repetir' ? NOT_RUN : ''
          )
        const dirs = resume === 'pular' ? [] : delivery.pending_dirs
        const refusal = confirm(dirs, confirm_token)
        if (refusal) return refusal
        const resumed = svc.resumeProjectDelivery(delivery.id, resume, {
          ...options,
          ...(dirs.length > 0 && { confirmed_dirs: dirs })
        })
        const asked =
          resume === 'repetir' && resumed.status === 'pausada'
            ? confirm(resumed.pending_dirs, undefined)
            : null
        return asked ?? ok(view(resumed))
      } catch (error) {
        return failFrom(error)
      }
    }
  )
}
