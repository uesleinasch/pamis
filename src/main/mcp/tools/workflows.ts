import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { sumTime, type StepTime, type TimeParts } from '@shared/stepTime'
import type { Team, WorkflowRunDetail, WorkflowRunStepNode, WorkflowRunTimes } from '@shared/types'
import { effectiveRunSettings, MAX_LOOPS_LIMIT } from '@shared/workflowGraph'
import { workflowDb } from '../../database'
import { listMembers } from '../../teamQueries'
import { runTreeIds, stepTelemetryReport } from '../../workflowQueries'
import { RUN_STATUS } from '../../workflowSchemas'
import { fail, ok } from '../reply'
import { OUTSIDE_RUN_TREE } from '../stepPolicy'
import type { ToolContext } from '../toolContext'
import { childCallOptions, errorText, runner } from './teams'

const LIST_DEFAULT_LIMIT = 20
const LOG_DEFAULT_CHARS = 10_000
const LOG_MAX_CHARS = 100_000
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use AAAA-MM-DD.')

/** O fim do log em linhas inteiras; uma linha maior que o limite vem cortada no começo. */
export function logTail(raw: string, max: number): { log: string; truncated: boolean } {
  const text = raw.trimEnd()
  if (text.length <= max) return { log: text, truncated: false }
  const cut = text.slice(-max)
  const line = cut.indexOf('\n')
  return { log: line === -1 ? cut : cut.slice(line + 1), truncated: true }
}

// Import dinâmico: workflowService chega a mcp/transport pelo runner, e o import estático fecharia
// o ciclo server → tools → transport → server.
export const service = (): Promise<typeof import('../../workflowService')> =>
  import('../../workflowService')

export function failFrom(error: unknown): ReturnType<typeof fail> {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('Entrada inválida')) return fail('validation', message)
  if (/não (encontrad|existe)/.test(message)) return fail('not_found', message)
  return fail('app_state', message)
}

export function confirmRisky(
  ctx: ToolContext,
  changes: string[],
  operation: { kind: string; payload: unknown },
  confirmToken: string | undefined,
  target: string,
  preview: Record<string, unknown> = {}
): ReturnType<typeof fail> | null {
  if (changes.length === 0) return null
  if (!confirmToken) {
    return fail(
      'needs_confirmation',
      `${target} passa a rodar o Claude Code com ${changes.join('; ')}. Confirme com o usuário.`,
      { confirm_token: ctx.confirmStore.issue(operation), preview: { changes, ...preview } }
    )
  }
  const consumed = ctx.confirmStore.consume(confirmToken, operation)
  return consumed.ok ? null : fail(consumed.code, consumed.message)
}

const secondsOf = (parts: TimeParts): TimeParts => ({
  model: Math.round(parts.model / 1000),
  tools: Math.round(parts.tools / 1000),
  team: Math.round(parts.team / 1000),
  user: Math.round(parts.user / 1000)
})

const timeView = ({ parts, now }: StepTime): unknown => ({
  ...secondsOf(parts),
  now: now && {
    kind: now.kind,
    tool: now.tool,
    command: now.command,
    seconds: Math.max(0, Math.round((Date.now() - now.since) / 1000))
  }
})

function runView(
  detail: WorkflowRunDetail,
  runRoute: (id: number) => string,
  times?: WorkflowRunTimes
): unknown {
  const { graph_snapshot, steps, ...rest } = detail
  const run = { ...rest, team_snapshot: undefined }
  const titles = new Map(graph_snapshot.nodes.map((n) => [n.id, n.title ?? null]))
  const members =
    detail.team_snapshot?.members ??
    (detail.team_id != null ? listMembers(workflowDb(), detail.team_id) : [])
  const roles = new Map(members.map((m) => [m.id, m.role]))
  const view = (step: WorkflowRunStepNode): unknown => ({
    ...(times ? { time: times[step.id] ? timeView(times[step.id]) : null } : {}),
    id: step.id,
    node_id: step.node_id,
    node_title: step.node_id ? (titles.get(step.node_id) ?? null) : null,
    node_type: step.node_type,
    member_id: step.member_id,
    member_role: step.member_id != null ? (roles.get(step.member_id) ?? null) : null,
    iteration: step.iteration,
    status: step.status,
    model: step.model,
    instruction:
      step.node_type === 'delegacao' || step.node_type === 'comando' ? step.instruction : undefined,
    output: step.output,
    error: step.error,
    ...(step.node_type === 'comando' ? { exit_code: step.exit_code } : {}),
    max_turns: step.max_turns,
    stop_reason: step.stop_reason,
    cost_usd: step.cost_usd,
    telemetry:
      step.num_turns === null
        ? null
        : {
            input_tokens: step.input_tokens,
            output_tokens: step.output_tokens,
            cache_read_tokens: step.cache_read_tokens,
            cache_creation_tokens: step.cache_creation_tokens,
            num_turns: step.num_turns,
            tool_calls: step.tool_calls,
            bash_seconds: step.bash_seconds,
            other_tool_seconds: step.other_tool_seconds,
            actual_model: step.actual_model
          },
    started_at: step.started_at,
    ended_at: step.ended_at,
    children: step.children.map(view)
  })
  const own = steps.flatMap((s) => times?.[s.id]?.parts ?? [])
  return {
    ...run,
    ...(times ? { time: secondsOf(sumTime(own)) } : {}),
    route: runRoute(run.id),
    steps: steps.map(view)
  }
}

export function registerWorkflowTools(server: McpServer, ctx: ToolContext): void {
  const caller = ctx.caller
  const fromStep = caller.kind === 'step'

  server.registerTool(
    'run_workflow',
    {
      title: 'Rodar um workflow',
      description: fromStep
        ? 'Roda um workflow da sua lista (veja my_team) como sub-execução e espera terminar: devolve a saída final, o estado e o custo. input é o texto da variável {{entrada}}. Conta na profundidade e no teto de gasto da execução.'
        : 'Põe um workflow da Pamis na fila de execução e devolve o run_id na hora, sem esperar terminar. Sem team_id, roda com o time dono; com team_id de outro time, cada nó Membro vira o membro equivalente dele (o time precisa estar em shared_with, salvo workflow sem nó Membro); permissão total que o time ainda não tem ali exige confirm_token. Com task_id, a execução usa a task como contexto e grava no histórico dela o link da execução; se o workflow tem permissão total e a pasta da task não é a dele, exige confirm_token. input é o texto da variável {{entrada}}. Acompanhe com workflow_runs.',
      inputSchema: {
        workflow_id: z.number().int().positive(),
        task_id: z.number().int().positive().optional(),
        input: z.string().max(100_000).optional(),
        ...(fromStep
          ? {}
          : {
              team_id: z.number().int().positive().optional(),
              confirm_token: z.string().optional()
            })
      }
    },
    async ({ workflow_id, team_id, task_id, input, confirm_token }, extra) => {
      if (caller.kind === 'step') {
        try {
          const { runMemberWorkflow } = await runner()
          const result = await runMemberWorkflow(
            caller,
            workflow_id,
            input ?? null,
            childCallOptions(extra)
          )
          return result.status === 'ok'
            ? ok(result)
            : fail(
                'app_state',
                `O workflow terminou como ${result.status}: ${result.error ?? 'sem detalhe'}.`,
                {
                  ...result
                }
              )
        } catch (error) {
          return fail('app_state', errorText(error))
        }
      }
      try {
        const svc = await service()
        const { runWorkflow, runRoute } = svc
        if (task_id !== undefined || team_id !== undefined) {
          const workflow = svc.getWorkflow(workflow_id)
          const teamOf = (id: number | null): Team | null => (id == null ? null : svc.getTeam(id))
          const running = { ...workflow, team_id: team_id ?? workflow.team_id }
          const dir = svc.workflowRunDir(running, task_id)
          // O vínculo já confirmou a permissão e a pasta do outro time; sem ele, vale o que o dono tem.
          const known = workflow.shared_with.some((s) => s.team_id === team_id) ? running : workflow
          const grants =
            dir !== svc.workflowRunDir(known) ||
            !effectiveRunSettings(workflow, teamOf(known.team_id)).fullAccess
          const refusal =
            effectiveRunSettings(workflow, teamOf(running.team_id)).fullAccess && grants
              ? confirmRisky(
                  ctx,
                  [`permissão total na pasta ${dir}`],
                  {
                    kind: 'workflow_run_dir',
                    payload: { workflow_id, team_id, task_id, input, dir }
                  },
                  confirm_token,
                  `O workflow "${workflow.name}"`
                )
              : null
          if (refusal) return refusal
        }
        const run = runWorkflow({ workflow_id, team_id, task_id, input }, 'mcp', 'mcp')
        return ok({
          run_id: run.id,
          workflow_name: run.workflow_name,
          status: run.status,
          task_id: run.task_id,
          route: runRoute(run.id)
        })
      } catch (error) {
        return failFrom(error)
      }
    }
  )

  server.registerTool(
    'workflow_runs',
    {
      title: 'Execuções de workflows',
      description: `Execuções (runs) de workflows. action=list lista as mais recentes primeiro, com filtros opcionais. action=get lê uma execução: estado, saída, erro, custo e a árvore de passos (nó, membro, volta do laço, saída de cada um). Com times=true, get traz também onde foi o tempo, em segundos: time em cada passo (model, tools, team = esperando delegação ou sub-execução, user = esperando o usuário; now = o que o passo vivo faz agora, com ferramenta e comando) e time da execução, que soma só os passos do grafo; null em passo sem log (os logs somem em 7 dias). action=log lê o fim do log de um passo (run_id e step_id, do get): o stream-json do Claude Code, uma linha por evento, até max_chars (padrão ${LOG_DEFAULT_CHARS}, máximo ${LOG_MAX_CHARS}); truncated diz se faltou o começo. action=telemetry soma a telemetria guardada de cada passo terminado do Claude Code e do nó Comando, que não some na poda de 7 dias: workflows (uma linha por workflow) e steps (por nó, cargo do membro e modelo real), com runs, steps, cost_usd (custo próprio do passo), tokens, num_turns, bash_seconds, other_tool_seconds, agent_calls (chamadas de Agent, os agentes de apoio), seconds (do início ao fim do passo, com as esperas; quem delega conta também o tempo da delegação) e toolset_calls (Bash que começa por pamis-check ou pamis-diff); filtros run_id, workflow_id, team_id, from e to (AAAA-MM-DD em UTC, inclusive). Com run_id vem também rows, uma linha por passo na ordem do step_id, com parent_step_id (quem delegou), status, exit_code (nó Comando) e first_turn_tokens (contexto do 1º turno). Para comparar antes e depois, chame uma vez por período ou por execução. action=cancel cancela uma execução na fila, rodando, pausada ou aguardando (as perguntas dela no Feed expiram). Status aguardando: a execução espera a resposta do usuário a uma Pergunta no Feed (tool feed, state aguardando) e segue sozinha quando ele responde. action=resume responde à pausa do laço (status pausada, pause_reason): resume=continuar dá mais "loops" voltas (1 a ${MAX_LOOPS_LIMIT}), resume=sair segue pela saída do laço, resume=encerrar cancela. Numa execução que falhou porque o passo parou no limite de turnos (stop_reason turns no último passo), resume=continuar retoma o mesmo passo na mesma sessão, com mais max_turns turnos. action=auto_mode com on=true liga o auto mode da execução (vale para ela e as sub-execuções): os pedidos de permissão são permitidos e as perguntas Confirmar respondidas Sim sozinhos, os abertos na hora; comando destrutivo ou edição de arquivo fora da pasta da execução, git push forçado e pergunta de texto continuam esperando o usuário. on=false desliga.`,
      inputSchema: {
        action: z.enum(['list', 'get', 'log', 'telemetry', 'cancel', 'resume', 'auto_mode']),
        run_id: z.number().int().positive().optional(),
        workflow_id: z.number().int().positive().optional(),
        team_id: z.number().int().positive().optional(),
        task_id: z.number().int().positive().optional(),
        status: z.array(RUN_STATUS).optional(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
        resume: z.enum(['continuar', 'sair', 'encerrar']).optional(),
        loops: z.number().int().min(1).max(MAX_LOOPS_LIMIT).optional(),
        on: z.boolean().optional(),
        times: z.boolean().optional(),
        step_id: z.number().int().positive().optional(),
        max_chars: z.number().int().min(1000).max(LOG_MAX_CHARS).optional(),
        from: DAY.optional(),
        to: DAY.optional()
      }
    },
    async ({
      action,
      run_id,
      resume,
      loops,
      on,
      times,
      step_id,
      max_chars,
      from,
      to,
      ...filters
    }) => {
      try {
        const {
          cancelWorkflowRun,
          getRunDetail,
          getRunTimes,
          listRuns,
          readStepLog,
          resumeWorkflowRun,
          retryStoppedStep,
          runRoute,
          setRunAutoMode
        } = await service()
        const tree = caller.kind === 'step' ? runTreeIds(workflowDb(), caller.runId) : null
        if (action === 'list') {
          const limit = filters.limit ?? LIST_DEFAULT_LIMIT
          const runs = listRuns({ ...filters, limit, ...(tree ? { ids: tree } : {}) })
          return ok({ runs, limit, offset: filters.offset ?? 0 })
        }
        if (action === 'telemetry') {
          if (tree) return fail('forbidden', OUTSIDE_RUN_TREE)
          const { workflow_id, team_id } = filters
          return ok({
            from: from ?? null,
            to: to ?? null,
            ...stepTelemetryReport(workflowDb(), { run_id, workflow_id, team_id, from, to })
          })
        }
        if (run_id === undefined) return fail('validation', `action=${action} exige run_id.`)
        if (action === 'get') {
          if (tree && !tree.includes(run_id)) return fail('forbidden', OUTSIDE_RUN_TREE)
          return ok(
            runView(getRunDetail(run_id), runRoute, times ? await getRunTimes(run_id) : undefined)
          )
        }
        if (action === 'log') {
          if (tree && !tree.includes(run_id)) return fail('forbidden', OUTSIDE_RUN_TREE)
          if (step_id === undefined) return fail('validation', 'action=log exige step_id.')
          const raw = await readStepLog(run_id, step_id)
          if (raw === null)
            return fail('not_found', 'O log deste passo não existe ou já foi podado.')
          return ok({ run_id, step_id, ...logTail(raw, max_chars ?? LOG_DEFAULT_CHARS) })
        }
        if (fromStep) {
          return fail('app_state', 'Um passo de workflow não cancela nem retoma execuções.')
        }
        if (action === 'auto_mode') {
          if (on === undefined) return fail('validation', 'action=auto_mode exige on.')
          setRunAutoMode(run_id, on)
          const run = getRunDetail(run_id)
          return ok({ run_id, auto_mode: run.auto_mode, status: run.status })
        }
        if (action === 'cancel') {
          cancelWorkflowRun(run_id)
        } else {
          if (!resume) return fail('validation', 'action=resume exige resume.')
          if (resume === 'continuar' && getRunDetail(run_id).status === 'falhou') {
            retryStoppedStep(run_id)
          } else {
            resumeWorkflowRun(
              run_id,
              resume === 'continuar' ? { type: resume, loops: loops ?? 1 } : { type: resume }
            )
          }
        }
        const run = getRunDetail(run_id)
        return ok({ run_id, status: run.status, pause_reason: run.pause_reason })
      } catch (error) {
        return failFrom(error)
      }
    }
  )
}
