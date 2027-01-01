import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { normalizeWaitingFor } from '@shared/waitingFor'
import type {
  CreateTaskInput,
  Task,
  TaskDirPatch,
  TaskListFilters,
  UpdateTaskInput
} from '@shared/types'
import { mergeWorkMode } from '@shared/workMode'
import { WORK_MODE_ARG, workModeSummary, workModeView, type WorkModeView } from '../workModeGuide'
import {
  TASK_TOOLS_ARG,
  TASK_TOOLS_TEXT,
  recommendedToolsView,
  type RecommendedToolsView
} from '../recommendedToolsGuide'
import { z } from 'zod'
import {
  addTaskDependency,
  archiveTask,
  atomically,
  countTasks,
  countTimeBlocksForTask,
  createTaskWithSubtasks,
  getActiveTimeEntry,
  getDescendantTaskIds,
  dependencyRefusal,
  getGtdMetrics,
  getReviewHealthIndicators,
  getSubtasks,
  getTask,
  getTaskDependencies,
  getTaskDependents,
  getTimeEntries,
  listContexts,
  listProjectMilestones,
  listProjects,
  listTasks,
  moveTasksToProject,
  removeTaskDependency,
  setTaskGitLink,
  setTaskWorkspace,
  taskParentRefusal,
  unarchiveTask,
  updateTask,
  workflowDb
} from '../../database'
import { taskTeamState } from '../../teamIntake'
import { BLOCKED_PARENT_MESSAGE } from '../../taskStatusService'
import { NESTED_SUBTASK_MESSAGE } from '../../taskTreeQueries'
import { listTeams } from '../../teamQueries'
import { activeTaskRuns, getWorkflow, listWorkflows } from '../../workflowQueries'
import { taskDirChangeTexts } from '../../workflowRunPlan'
import { currentTime, localDateString } from '@shared/dueState'
import { mergeTaskTimes, taskTimeError } from '@shared/taskTime'
import { isSafeHttpUrl } from '@shared/externalUrl'
import { needsConfirmation } from '../confirmGuard'
import {
  afterTaskWrite,
  deleteTasksWithEffects,
  changeTaskStatus,
  recordOperation
} from '../effects'
import {
  dependencySummary,
  fieldsChangedSummary,
  subtaskDeletedSummary,
  subtaskMoves,
  subtasksCreatedSummary
} from '../operationSummary'
import { capList } from '../listCap'
import { fail, ok } from '../reply'
import { resolveByName } from '../resolve'
import { GIT_BRANCH } from '../gitLinkSchema'
import { MAX_SUBTASKS, planSubtasks, type SubtaskDraft } from '../subtaskPlan'
import { compactTask, fullTask, viewTask, type CompactTask } from '../taskView'
import type { ToolContext } from '../toolContext'
import { taskReading, type ReadingTask, type TaskReading } from '../taskReading'
import { describeElements } from './drawing'
import { notesToMarkdown } from './notes'
import { confirmRisky } from './workflows'
import { protectedDirError } from '../../protectedPaths'
import { startCommandError } from '@shared/dangerousCommand'

const STATUS = z.enum(['inbox', 'aguardando', 'proximas', 'executando', 'finalizada', 'someday'])
const CATEGORY = z.enum(['urgente', 'prioridade', 'normal', 'time_leak'])
const ENERGY = z.enum(['alto', 'medio', 'baixo'])
const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD.')
const TIME = z.string().regex(/^\d{2}:\d{2}$/, 'Use o formato HH:MM.')
const EXTERNAL_URL = z.string().refine(isSafeHttpUrl, 'Use um link http:// ou https://.')
const WAITING_FOR = z.string().transform(normalizeWaitingFor)
const DETAIL = z
  .enum(['compact', 'full'])
  .describe(
    'compact (padrão): só os campos com valor. full: todos os campos com valor, sem o corpo das notas.'
  )

const STARTED_WITHOUT_TIMER_HINT =
  'A task foi para executando sem timer. Para trabalhar nela, use work_session start: liga o timer e devolve o último checkpoint.'
const TIME_LIMIT = z.number().int().positive().describe('Limite de tempo da task, em minutos.')
const RECURRENCE = z
  .object({
    type: z.enum(['daily', 'weekly', 'monthly']),
    day_of_week: z.number().int().min(0).max(6).optional().describe('weekly: 0 = domingo.'),
    day_of_month: z.number().int().min(1).max(31).optional().describe('monthly.')
  })
  .describe('Repetição: ao finalizar, a próxima ocorrência é criada.')
const WORKING_DIR = z
  .string()
  .refine((value) => value.startsWith('/'), 'Use um caminho absoluto.')
  .superRefine((value, ctx) => {
    const reason = protectedDirError(value)
    if (reason) ctx.addIssue({ code: 'custom', message: reason })
  })
  .describe('Pasta de trabalho do terminal da task.')
const START_COMMAND = z
  .string()
  .superRefine((value, ctx) => {
    const reason = startCommandError(value)
    if (reason) ctx.addIssue({ code: 'custom', message: reason })
  })
  .describe(
    'Comando que o terminal da task roda ao abrir. Comando git ou rm destrutivo é recusado: o usuário configura pela tela.'
  )
const PR_URL = z
  .string()
  .refine(isSafeHttpUrl, 'Use um link http:// ou https://.')
  .describe('Link do pull request da task.')

function recurrenceRule(value: z.infer<typeof RECURRENCE>): string {
  return JSON.stringify({
    type: value.type,
    dayOfWeek: value.day_of_week,
    dayOfMonth: value.day_of_month
  })
}

type Resolution = { ok: true; id: number } | { ok: false; response: ReturnType<typeof fail> }

export function resolveProject(input: string | number): Resolution {
  const resolved = resolveByName(listProjects(), input)
  if (resolved.ok) return { ok: true, id: resolved.id }
  return {
    ok: false,
    response: fail(resolved.code, 'Projeto não encontrado ou ambíguo.', {
      candidates: resolved.candidates
    })
  }
}

function resolveIn(
  rows: { id: number; name: string }[],
  input: string | number,
  what: string
): Resolution {
  const resolved = resolveByName(rows, input)
  if (resolved.ok) return { ok: true, id: resolved.id }
  return {
    ok: false,
    response: fail(resolved.code, `${what} não encontrado ou ambíguo.`, {
      candidates: resolved.candidates
    })
  }
}

export const resolveTeam = (input: string | number): Resolution =>
  resolveIn(listTeams(workflowDb()), input, 'Time')

export const resolveWorkflow = (input: string | number): Resolution =>
  resolveIn(listWorkflows(workflowDb()), input, 'Workflow')

const teamService = (): Promise<typeof import('../../workflowService')> =>
  import('../../workflowService')

const TEAM_ARG = z
  .union([z.string(), z.number()])
  .describe(
    'Time que recebe a task (nome ou id): os workflows de entrada dele entram na fila do time. Task bloqueada por dependência é recusada.'
  )
async function confirmTeamIntake(
  ctx: ToolContext,
  teamId: number,
  prepare: () => number,
  payload: Record<string, unknown>,
  confirmToken: string | undefined,
  taskDirTexts: string[] = []
): Promise<ReturnType<typeof fail> | null> {
  const svc = await teamService()
  const changes = [...new Set([...taskDirTexts, ...svc.teamIntakeDirChanges(teamId, prepare)])]
  return confirmRisky(
    ctx,
    changes,
    { kind: 'team_run_dir', payload: { ...payload, team: teamId, changes } },
    confirmToken,
    `O time "${svc.getTeam(teamId).name}"`
  )
}

const TEAM_CONFIRM =
  ' Se um workflow de entrada com permissão total rodar numa pasta diferente da dele, exige confirm_token.'

const WORKFLOW_ARG = z
  .union([z.string(), z.number()])
  .describe('Workflow da tarefa (nome ou id), o que "Rodar workflow" usa.')

function resolveMilestone(
  projectId: number | null | undefined,
  input: string | number
): Resolution {
  if (!projectId) {
    return {
      ok: false,
      response: fail('validation', 'A task precisa estar num projeto para ter marco.')
    }
  }
  const resolved = resolveByName(listProjectMilestones(projectId), input)
  if (resolved.ok) return { ok: true, id: resolved.id }
  return {
    ok: false,
    response: fail(resolved.code, 'Marco não encontrado ou ambíguo neste projeto.', {
      candidates: resolved.candidates
    })
  }
}

const MILESTONE_ARG = z
  .union([z.string(), z.number()])
  .describe('Marco do projeto da task (nome ou id). Veja os marcos com project_milestones.')

function resolveContextIds(
  inputs: Array<string | number>
): { ok: true; ids: number[] } | { ok: false; response: ReturnType<typeof fail> } {
  const rows = listContexts()
  const ids: number[] = []
  for (const input of inputs) {
    const resolved = resolveByName(rows, input)
    if (!resolved.ok) {
      return {
        ok: false,
        response: fail(resolved.code, `Contexto "${input}" não encontrado ou ambíguo.`, {
          candidates: resolved.candidates
        })
      }
    }
    ids.push(resolved.id)
  }
  return { ok: true, ids }
}

function readingTask(task: Task): ReadingTask {
  return {
    id: task.id,
    name: task.name,
    status: task.status,
    notes_markdown: task.notes ? notesToMarkdown(task.notes) : '',
    has_drawing: describeElements(task.drawing).count > 0
  }
}

const isOpen = (task: Task): boolean => task.status !== 'finalizada'

export function taskReadingFor(task: Task): TaskReading & {
  work_mode_summary?: string
  work_mode?: WorkModeView
  recommended_tools: RecommendedToolsView
} {
  const subtasks = getSubtasks(task.id).map((subtask) => getTask(subtask.id) ?? subtask)
  const siblings = task.parent_task_id ? getSubtasks(task.parent_task_id) : []
  const open = subtasks.filter(isOpen)
  const mode = workModeView(task, open, siblings.filter(isOpen))
  return {
    ...(mode && { work_mode_summary: workModeSummary(task, open) }),
    ...taskReading(readingTask(task), subtasks.map(readingTask)),
    ...(mode && { work_mode: mode }),
    recommended_tools: recommendedToolsView(task)
  }
}

export function registerTaskTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'search_tasks',
    {
      title: 'Buscar tasks',
      description:
        'Lista tasks com filtros, em formato compacto (detail=full devolve todos os campos). next_offset na resposta diz que há mais: repita com offset=next_offset. Não inclui subtarefas nem o corpo das notas. Use get_task para o detalhe completo de uma task.',
      inputSchema: {
        status: STATUS.optional(),
        category: CATEGORY.optional(),
        energy: ENERGY.optional(),
        project: z.union([z.string(), z.number()]).optional(),
        context: z.union([z.string(), z.number()]).optional(),
        search: z.string().optional(),
        withoutProject: z.boolean().optional(),
        blockedOnly: z.boolean().optional(),
        dueBefore: z.string().optional(),
        dueAfter: z.string().optional(),
        archived: z.boolean().optional(),
        sort: z
          .enum(['updated', 'due_date', 'sequence'])
          .optional()
          .describe('sequence: ordem de execução do projeto; fora dela, no fim.'),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
        detail: DETAIL.optional()
      }
    },
    async (args) => {
      const filters: TaskListFilters = {
        archived: args.archived ?? false,
        sort: args.sort ?? 'updated',
        limit: args.limit ?? 50,
        offset: args.offset ?? 0
      }

      if (args.status) filters.status = args.status
      if (args.category) filters.category = args.category
      if (args.energy) filters.energy = args.energy
      if (args.search) filters.search = args.search
      if (args.blockedOnly) filters.blockedOnly = args.blockedOnly
      if (args.dueBefore) filters.dueBefore = args.dueBefore
      if (args.dueAfter) filters.dueAfter = args.dueAfter

      if (args.withoutProject && args.project !== undefined) {
        return fail(
          'validation',
          'Use "project" para filtrar por um projeto específico ou "withoutProject" para tasks sem projeto, não os dois juntos.'
        )
      }

      if (args.withoutProject) {
        filters.projectId = 'none'
      } else if (args.project !== undefined) {
        const project = resolveProject(args.project)
        if (!project.ok) return project.response
        filters.projectId = project.id
      }

      if (args.context !== undefined) {
        const contexts = resolveContextIds([args.context])
        if (!contexts.ok) return contexts.response
        filters.contextId = contexts.ids[0]
      }

      const total = countTasks(filters)
      const page = listTasks(filters).map((task) => viewTask(task, args.detail))
      const tasks = capList(page, ctx.listMaxChars)
      const next = (args.offset ?? 0) + tasks.length
      return ok({
        total,
        ...(tasks.length > 0 && next < total && { next_offset: next }),
        ...(tasks.length < page.length && {
          hint: `Vieram ${tasks.length} das ${page.length} tasks desta página, pelo tamanho da resposta. Continue com offset=${next} ou filtre mais.`
        }),
        tasks
      })
    }
  )

  server.registerTool(
    'get_task',
    {
      title: 'Detalhe de uma task',
      description:
        'Traz uma task completa: campos, notas em Markdown, subtarefas, dependências, registros de tempo, o workflow da tarefa e o time com o estado da fila do recebimento. Para trabalhar nela, reading traz as notas das subtarefas abertas, as tasks e páginas citadas, o que ainda precisa ser lido (must_read), as regras de trabalho e, quando definido, o modo de trabalho (work_mode: subagentes, trabalho paralelo, método e modelo), resumido no topo em work_mode_summary.',
      inputSchema: { id: z.number().int().positive() }
    },
    async ({ id }) => {
      const task = getTask(id)
      if (!task) return fail('not_found', `Task ${id} não existe.`)

      const notesMarkdown = task.notes ? notesToMarkdown(task.notes) : null

      const workflow = task.workflow_id ? getWorkflow(workflowDb(), task.workflow_id) : undefined
      const { work_mode_summary, ...reading } = taskReadingFor(task)
      return ok({
        ...(work_mode_summary && { work_mode_summary }),
        task: fullTask(task),
        team: taskTeamState(workflowDb(), id),
        workflow: workflow ? { id: workflow.id, name: workflow.name } : null,
        notes_markdown: notesMarkdown,
        subtasks: getSubtasks(id).map((subtask, index) => ({
          step: index + 1,
          ...compactTask(subtask)
        })),
        depends_on: getTaskDependencies(id),
        blocked_task_ids: getTaskDependents(id),
        time_entries: getTimeEntries(id),
        reading
      })
    }
  )

  server.registerTool(
    'create_task',
    {
      title: 'Criar task',
      description:
        'Cria uma task. Projeto e contextos aceitam nome ou id e falham com candidatos se não forem encontrados; tags são criadas se não existirem. Use parent_task_id para criar subtarefa (herda projeto e contextos da task pai quando não informados), ou subtasks para criar a task e as subtarefas dela numa chamada só (tudo ou nada).',
      inputSchema: {
        name: z.string().min(1),
        description: z.string().optional(),
        status: STATUS.optional(),
        category: CATEGORY.optional(),
        energy: ENERGY.optional(),
        project: z.union([z.string(), z.number()]).optional(),
        milestone: MILESTONE_ARG.optional(),
        contexts: z.array(z.union([z.string(), z.number()])).optional(),
        tags: z.array(z.string()).optional(),
        due_date: DATE.optional(),
        due_time: TIME.optional().describe('Hora limite do prazo (exige due_date).'),
        scheduled_date: DATE.optional(),
        scheduled_time: TIME.optional().describe('Início do agendamento (exige scheduled_date).'),
        scheduled_end_time: TIME.optional().describe(
          'Fim do agendamento (exige scheduled_time). Sem fim, o Google Calendar usa o limite de tempo da task ou 1h.'
        ),
        parent_task_id: z.number().int().positive().optional(),
        subtasks: z
          .array(
            z.object({
              name: z.string().min(1),
              description: z.string().optional(),
              status: STATUS.optional(),
              category: CATEGORY.optional(),
              energy: ENERGY.optional(),
              due_date: DATE.optional(),
              project: z.union([z.string(), z.number()]).optional(),
              tags: z.array(z.string()).optional(),
              work_mode: WORK_MODE_ARG.optional(),
              recommended_tools: TASK_TOOLS_ARG.optional()
            })
          )
          .max(MAX_SUBTASKS)
          .optional()
          .describe(
            `Subtarefas criadas junto (até ${MAX_SUBTASKS}). Herdam projeto, contextos e tags da task quando não informados. Não combina com parent_task_id.`
          ),
        external_url: EXTERNAL_URL.optional(),
        time_limit_minutes: TIME_LIMIT.optional(),
        recurrence: RECURRENCE.optional(),
        working_dir: WORKING_DIR.optional(),
        start_command: START_COMMAND.optional(),
        git_branch: GIT_BRANCH.optional(),
        pr_url: PR_URL.optional(),
        waiting_for: WAITING_FOR.optional().describe(
          'Quem ou o quê a task aguarda (ex.: "Revisor externo"), até 120 caracteres. Aparece na lista de tarefas.'
        ),
        team: TEAM_ARG.optional().describe(`${TEAM_ARG.description}${TEAM_CONFIRM}`),
        workflow: WORKFLOW_ARG.optional(),
        work_mode: WORK_MODE_ARG.optional().describe(
          'Modo de trabalho desta task. O que não vier é herdado da task pai ou do projeto.'
        ),
        recommended_tools: TASK_TOOLS_ARG.optional().describe(TASK_TOOLS_TEXT),
        detail: DETAIL.optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      let inheritedProject: number | undefined
      if (args.parent_task_id !== undefined) {
        const parent = getTask(args.parent_task_id)
        if (!parent) return fail('not_found', `Task pai ${args.parent_task_id} não existe.`)
        if (parent.parent_task_id) return fail('validation', NESTED_SUBTASK_MESSAGE)
        if (args.status === 'finalizada' && parent.is_blocked) {
          return fail('app_state', BLOCKED_PARENT_MESSAGE)
        }
        inheritedProject = parent.project_id ?? undefined
      }
      if (args.parent_task_id !== undefined && args.subtasks?.length) {
        return fail(
          'validation',
          'subtasks não combina com parent_task_id: não existe subtarefa de subtarefa.'
        )
      }
      const timeError = taskTimeError(args)
      if (timeError) return fail('validation', timeError)

      const input: CreateTaskInput = {
        name: args.name,
        description: args.description,
        category: args.category,
        energy_level: args.energy,
        due_date: args.due_date,
        due_time: args.due_time,
        scheduled_date: args.scheduled_date,
        scheduled_time: args.scheduled_time,
        scheduled_end_time: args.scheduled_end_time,
        parent_task_id: args.parent_task_id,
        project_id: inheritedProject,
        external_url: args.external_url,
        waiting_for: args.waiting_for,
        time_limit_seconds: args.time_limit_minutes ? args.time_limit_minutes * 60 : undefined,
        recurrence_rule: args.recurrence ? recurrenceRule(args.recurrence) : undefined
      }

      if (args.project !== undefined) {
        const project = resolveProject(args.project)
        if (!project.ok) return project.response
        input.project_id = project.id
      }

      let teamId: number | undefined
      if (args.team !== undefined) {
        const team = resolveTeam(args.team)
        if (!team.ok) return team.response
        teamId = team.id
      }
      if (args.workflow !== undefined) {
        const workflow = resolveWorkflow(args.workflow)
        if (!workflow.ok) return workflow.response
        input.workflow_id = workflow.id
      }

      let milestoneId: number | undefined
      if (args.milestone !== undefined) {
        const milestone = resolveMilestone(input.project_id, args.milestone)
        if (!milestone.ok) return milestone.response
        milestoneId = milestone.id
      }

      if (args.contexts?.length) {
        const contexts = resolveContextIds(args.contexts)
        if (!contexts.ok) return contexts.response
        input.contextIds = contexts.ids
      }

      if (args.tags?.length) {
        input.tagNames = args.tags
      }

      const drafts: SubtaskDraft[] = []
      for (const subtask of args.subtasks ?? []) {
        const draft: SubtaskDraft = {
          name: subtask.name,
          description: subtask.description,
          category: subtask.category,
          energy: subtask.energy,
          due_date: subtask.due_date,
          tags: subtask.tags
        }
        if (subtask.project !== undefined) {
          const project = resolveProject(subtask.project)
          if (!project.ok) return project.response
          draft.project_id = project.id
        }
        drafts.push(draft)
      }

      if (teamId !== undefined) {
        const refusal = await confirmTeamIntake(
          ctx,
          teamId,
          () => {
            const { parent } = createTaskWithSubtasks(
              { name: input.name, project_id: input.project_id },
              []
            )
            if (args.working_dir !== undefined) {
              setTaskWorkspace(parent.id, { working_dir: args.working_dir })
            }
            return parent.id
          },
          { project: input.project_id, working_dir: args.working_dir },
          args.confirm_token
        )
        if (refusal) return refusal
      }

      const { parent: task, subtasks } = createTaskWithSubtasks(input, planSubtasks(input, drafts))

      // afterTaskWrite precisa rodar mesmo se o backfill de status falhar — a task já foi
      // persistida e não pode ficar sem sync no Notion nem tasks:refresh.
      try {
        if (args.working_dir !== undefined || args.start_command !== undefined) {
          setTaskWorkspace(task.id, {
            working_dir: args.working_dir,
            start_command: args.start_command
          })
        }
        if (args.git_branch !== undefined || args.pr_url !== undefined) {
          setTaskGitLink(task.id, { git_branch: args.git_branch, pr_url: args.pr_url })
        }
        if (milestoneId !== undefined) updateTask(task.id, { milestone_id: milestoneId })
        if (args.work_mode) {
          updateTask(task.id, { work_mode: mergeWorkMode(null, args.work_mode) })
        }
        if (args.recommended_tools) {
          updateTask(task.id, { recommended_tools: args.recommended_tools })
        }
        subtasks.forEach((subtask, index) => {
          const mode = args.subtasks?.[index].work_mode
          if (mode) updateTask(subtask.id, { work_mode: mergeWorkMode(null, mode) })
          const tools = args.subtasks?.[index].recommended_tools
          if (tools) updateTask(subtask.id, { recommended_tools: tools })
        })
        if (args.status !== undefined && args.status !== task.status) {
          changeTaskStatus(task.id, args.status)
        }
        if (teamId !== undefined) (await teamService()).assignTaskToTeam(task.id, teamId, 'mcp')
      } finally {
        if (task.parent_task_id) {
          recordOperation(task.parent_task_id, subtasksCreatedSummary([task]))
          afterTaskWrite(task.parent_task_id)
        }
        if (subtasks.length > 0) recordOperation(task.id, subtasksCreatedSummary(subtasks))
        afterTaskWrite(task.id)
      }

      const hint = args.status === 'executando' && { hint: STARTED_WITHOUT_TIMER_HINT }
      if (subtasks.length === 0) {
        return ok({ created: task.id, task: viewTask(getTask(task.id)!, args.detail), ...hint })
      }

      const refused: { id: number; reason: string }[] = []
      subtasks.forEach((subtask, index) => {
        const status = args.subtasks![index].status
        if (status !== undefined && status !== subtask.status) {
          try {
            changeTaskStatus(subtask.id, status)
          } catch (error) {
            refused.push({
              id: subtask.id,
              reason: error instanceof Error ? error.message : String(error)
            })
          }
        }
        afterTaskWrite(subtask.id)
      })

      return ok({
        created: task.id,
        task: viewTask(getTask(task.id)!, args.detail),
        subtasks: getSubtasks(task.id).map(({ id, name, status }) => ({ id, name, status })),
        ...(refused.length > 0 && { status_refused: refused }),
        ...hint
      })
    }
  )

  server.registerTool(
    'update_task',
    {
      title: 'Atualizar uma task',
      description:
        'Altera campos de UMA task. Para mexer em várias de uma vez use bulk_update_tasks. Passar tags ou contexts substitui a lista inteira, não acrescenta. Tag inexistente é criada; projeto ou contexto inexistente falha com candidatos. Se trocar working_dir ou project mudar a pasta de uma execução com permissão total que está na fila desta task, exige confirm_token.',
      inputSchema: {
        id: z.number().int().positive(),
        name: z.string().min(1).optional(),
        description: z.string().optional(),
        status: STATUS.optional(),
        category: CATEGORY.optional(),
        energy: ENERGY.optional(),
        project: z.union([z.string(), z.number(), z.null()]).optional(),
        parent_task_id: z
          .union([z.number().int().positive(), z.null()])
          .optional()
          .describe(
            'Nova task pai: move a subtarefa, que entra no fim da ordem da nova pai; null a torna uma task comum. Recusa pai que é subtarefa, task que tem subtarefas e dependência entre as duas. Projeto e contextos vazios são herdados da nova pai; os já preenchidos e as tags não mudam.'
          ),
        milestone: z
          .union([z.string(), z.number(), z.null()])
          .optional()
          .describe(
            'Marco do projeto da task (nome ou id); null tira do marco. Trocar de projeto tira do marco antigo.'
          ),
        contexts: z.array(z.union([z.string(), z.number()])).optional(),
        tags: z.array(z.string()).optional(),
        due_date: z.union([DATE, z.null()]).optional(),
        due_time: z
          .union([TIME, z.null()])
          .optional()
          .describe('Hora limite do prazo; null remove. Limpar due_date também remove a hora.'),
        scheduled_date: z.union([DATE, z.null()]).optional(),
        scheduled_time: z
          .union([TIME, z.null()])
          .optional()
          .describe('Início do agendamento; null remove (e remove o fim).'),
        scheduled_end_time: z.union([TIME, z.null()]).optional().describe('Fim do agendamento.'),
        external_url: z
          .union([EXTERNAL_URL, z.null()])
          .optional()
          .describe('Link externo; null remove.'),
        waiting_for: z
          .union([WAITING_FOR, z.null()])
          .optional()
          .describe('Quem ou o quê a task aguarda; null remove.'),
        time_limit_minutes: TIME_LIMIT.optional(),
        recurrence: z.union([RECURRENCE, z.null()]).optional().describe('null remove a repetição.'),
        working_dir: z.union([WORKING_DIR, z.null()]).optional(),
        start_command: z.union([START_COMMAND, z.null()]).optional(),
        git_branch: z.union([GIT_BRANCH, z.null()]).optional().describe('null remove.'),
        worktree_dir: z
          .union([WORKING_DIR.describe('Caminho absoluto.'), z.null()])
          .optional()
          .describe('Worktree do git em que a task é feita; null depois de remover a pasta.'),
        pr_url: z.union([PR_URL, z.null()]).optional().describe('null remove.'),
        team: z
          .union([TEAM_ARG, z.null()])
          .optional()
          .describe(
            `Time que recebe a task (nome ou id); trocar ou null cancela o que ela ainda tem na fila do time antigo (a execução em curso termina). O mesmo time não dispara de novo. Task bloqueada por dependência é recusada.${TEAM_CONFIRM}`
          ),
        workflow: z.union([WORKFLOW_ARG, z.null()]).optional().describe('null remove.'),
        work_mode: z
          .union([WORK_MODE_ARG, z.null()])
          .optional()
          .describe(
            'Modo de trabalho: muda só as opções enviadas; null numa opção, ou no lugar de tudo, volta a herdar da task pai ou do projeto.'
          ),
        recommended_tools: z
          .union([TASK_TOOLS_ARG, z.null()])
          .optional()
          .describe(
            `${TASK_TOOLS_TEXT} Troca a lista inteira; null ou lista vazia volta a herdar.`
          ),
        detail: DETAIL.optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      const current = getTask(args.id)
      if (!current) return fail('not_found', `Task ${args.id} não existe.`)
      const timeError = taskTimeError(mergeTaskTimes(current, args))
      if (timeError) return fail('validation', timeError)

      const patch: UpdateTaskInput = {}
      if (args.name !== undefined) patch.name = args.name
      if (args.description !== undefined) patch.description = args.description
      if (args.category !== undefined) patch.category = args.category
      if (args.energy !== undefined) patch.energy_level = args.energy
      if (args.due_date !== undefined) patch.due_date = args.due_date
      if (args.scheduled_date !== undefined) patch.scheduled_date = args.scheduled_date
      if (args.due_time !== undefined) patch.due_time = args.due_time
      if (args.scheduled_time !== undefined) patch.scheduled_time = args.scheduled_time
      if (args.scheduled_end_time !== undefined) patch.scheduled_end_time = args.scheduled_end_time
      if (args.external_url !== undefined) patch.external_url = args.external_url
      if (args.waiting_for !== undefined) patch.waiting_for = args.waiting_for
      if (args.time_limit_minutes !== undefined) {
        patch.time_limit_seconds = args.time_limit_minutes * 60
      }
      if (args.recurrence !== undefined) {
        patch.recurrence_rule = args.recurrence ? recurrenceRule(args.recurrence) : null
      }

      if (args.project !== undefined) {
        if (args.project === null) {
          patch.project_id = null
        } else {
          const project = resolveProject(args.project)
          if (!project.ok) return project.response
          patch.project_id = project.id
        }
      }

      if (args.parent_task_id !== undefined) {
        if (args.parent_task_id !== null && !getTask(args.parent_task_id)) {
          return fail('not_found', `Task pai ${args.parent_task_id} não existe.`)
        }
        const refusal = taskParentRefusal(args.id, args.parent_task_id)
        if (refusal) return fail('validation', refusal)
        patch.parent_task_id = args.parent_task_id
      }

      if (args.milestone !== undefined) {
        if (args.milestone === null) {
          patch.milestone_id = null
        } else {
          const projectId = patch.project_id !== undefined ? patch.project_id : current.project_id
          const milestone = resolveMilestone(projectId, args.milestone)
          if (!milestone.ok) return milestone.response
          patch.milestone_id = milestone.id
        }
      }

      if (args.contexts !== undefined) {
        const contexts = resolveContextIds(args.contexts)
        if (!contexts.ok) return contexts.response
        patch.contextIds = contexts.ids
      }

      if (args.tags !== undefined) {
        patch.tagNames = args.tags
      }

      if (args.work_mode !== undefined) {
        patch.work_mode = mergeWorkMode(current.work_mode, args.work_mode)
      }
      if (args.recommended_tools !== undefined) patch.recommended_tools = args.recommended_tools

      if (args.workflow !== undefined) {
        if (args.workflow === null) {
          patch.workflow_id = null
        } else {
          const workflow = resolveWorkflow(args.workflow)
          if (!workflow.ok) return workflow.response
          patch.workflow_id = workflow.id
        }
      }

      const dirPatch: TaskDirPatch = {}
      if (patch.project_id !== undefined) dirPatch.project_id = patch.project_id
      if (args.working_dir !== undefined) dirPatch.working_dir = args.working_dir
      const taskDirTexts =
        Object.keys(dirPatch).length > 0
          ? taskDirChangeTexts((await teamService()).taskDirChanges(args.id, dirPatch))
          : []
      if (args.team === undefined || args.team === null) {
        const refusal = confirmRisky(
          ctx,
          taskDirTexts,
          {
            kind: 'task_run_dir',
            payload: { task: args.id, ...dirPatch, changes: taskDirTexts }
          },
          args.confirm_token,
          `A task #${args.id}`
        )
        if (refusal) return refusal
      }

      let teamChange:
        | {
            teamId: number | null
            assign: Awaited<ReturnType<typeof teamService>>['assignTaskToTeam']
          }
        | undefined
      if (args.team !== undefined) {
        let teamId: number | null = null
        if (args.team !== null) {
          const team = resolveTeam(args.team)
          if (!team.ok) return team.response
          teamId = team.id
          const refusal = await confirmTeamIntake(
            ctx,
            teamId,
            () => {
              if (patch.project_id !== undefined) {
                updateTask(args.id, { project_id: patch.project_id })
              }
              if (args.working_dir !== undefined) {
                setTaskWorkspace(args.id, { working_dir: args.working_dir })
              }
              return args.id
            },
            { task: args.id, project: patch.project_id, working_dir: args.working_dir },
            args.confirm_token,
            taskDirTexts
          )
          if (refusal) return refusal
        }
        teamChange = { teamId, assign: (await teamService()).assignTaskToTeam }
      }

      try {
        atomically(() => {
          teamChange?.assign(args.id, teamChange.teamId, 'mcp')
          if (args.status !== undefined && args.status !== current.status) {
            changeTaskStatus(args.id, args.status)
          }
          if (Object.keys(patch).length > 0) updateTask(args.id, patch)
          if (args.working_dir !== undefined || args.start_command !== undefined) {
            setTaskWorkspace(args.id, {
              working_dir: args.working_dir,
              start_command: args.start_command
            })
          }
          const { git_branch, pr_url, worktree_dir } = args
          if ([git_branch, pr_url, worktree_dir].some((value) => value !== undefined)) {
            setTaskGitLink(args.id, { git_branch, pr_url, worktree_dir })
          }
        })
      } catch (error) {
        return fail('app_state', error instanceof Error ? error.message : String(error))
      }

      recordOperation(args.id, fieldsChangedSummary(args))
      for (const move of subtaskMoves(current, args.parent_task_id)) {
        recordOperation(move.task_id, move.summary)
      }
      afterTaskWrite(args.id)
      const startedWithoutTimer =
        args.status === 'executando' &&
        current.status !== 'executando' &&
        !getActiveTimeEntry(args.id)
      return ok({
        updated: args.id,
        task: viewTask(getTask(args.id)!, args.detail),
        ...(startedWithoutTimer && { hint: STARTED_WITHOUT_TIMER_HINT })
      })
    }
  )

  server.registerTool(
    'bulk_update_tasks',
    {
      title: 'Alterar várias tasks',
      description: `Altera status, projeto ou arquivamento de várias tasks. A mudança de status segue as mesmas regras de update_task; as tasks recusadas (ex.: bloqueadas) voltam em status_refused. Mudar o projeto de uma task cuja execução com permissão total na fila trocaria de pasta é recusado: use update_task, que pede confirmação. Acima de ${ctx.bulkThreshold} itens devolve um preview e um confirm_token: mostre o preview ao usuário e só então repita a chamada com o token.`,
      inputSchema: {
        ids: z.array(z.number().int().positive()).min(1),
        status: STATUS.optional(),
        project: z.union([z.string(), z.number(), z.null()]).optional(),
        archive: z.boolean().optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      const ids = [...new Set(args.ids)]

      const changes: Record<string, unknown> = {}
      if (args.status !== undefined) changes.status = args.status
      if (args.archive !== undefined) changes.archive = args.archive

      let projectId: number | null | undefined
      if (args.project !== undefined) {
        if (args.project === null) {
          projectId = null
        } else {
          const project = resolveProject(args.project)
          if (!project.ok) return project.response
          projectId = project.id
        }
        changes.project_id = projectId
      }

      if (Object.keys(changes).length === 0) {
        return fail('validation', 'Informe ao menos um campo para alterar.')
      }

      const found = ids.map((id) => getTask(id)).filter((task) => task !== undefined)
      const missing = ids.filter((id) => !found.some((task) => task!.id === id))
      if (missing.length > 0) {
        return fail('not_found', `Tasks inexistentes: ${missing.join(', ')}.`)
      }

      if (projectId !== undefined) {
        const svc = await teamService()
        const risky = ids.filter(
          (id) => svc.taskDirChanges(id, { project_id: projectId }).length > 0
        )
        if (risky.length > 0) {
          return fail(
            'app_state',
            `Mudar o projeto muda a pasta de uma execução com permissão total na fila de ${risky.map((id) => `#${id}`).join(', ')}. Mova essas tasks uma a uma com update_task, que pede confirm_token.`
          )
        }
      }

      const sortedIds = [...ids].sort((a, b) => a - b)
      const operation = { kind: 'bulk_update_tasks', payload: { ids: sortedIds, changes } }

      if (needsConfirmation('bulk_update_tasks', ids.length, ctx.bulkThreshold)) {
        if (!args.confirm_token) {
          return fail(
            'needs_confirmation',
            `Esta operação altera ${ids.length} tasks. Mostre o preview ao usuário e repita a chamada com o confirm_token.`,
            {
              confirm_token: ctx.confirmStore.issue(operation),
              changes,
              preview: found.map((task) => ({
                id: task!.id,
                name: task!.name,
                status: task!.status
              }))
            }
          )
        }
        const consumed = ctx.confirmStore.consume(args.confirm_token, operation)
        if (!consumed.ok) return fail(consumed.code, consumed.message)
      }

      const refused: { id: number; reason: string }[] = []
      if (args.status !== undefined) {
        for (const task of found) {
          if (task!.status === args.status) continue
          try {
            changeTaskStatus(task!.id, args.status)
          } catch (error) {
            refused.push({
              id: task!.id,
              reason: error instanceof Error ? error.message : String(error)
            })
          }
        }
      }
      if (projectId !== undefined) moveTasksToProject(ids, projectId)
      if (args.archive === true) ids.forEach((id) => archiveTask(id))
      if (args.archive === false) ids.forEach((id) => unarchiveTask(id))

      ids.forEach((id) => afterTaskWrite(id))
      return ok(refused.length > 0 ? { updated: ids, status_refused: refused } : { updated: ids })
    }
  )

  server.registerTool(
    'delete_tasks',
    {
      title: 'Deletar tasks',
      description:
        'Deleta tasks permanentemente. SEMPRE devolve um preview e um confirm_token na primeira chamada, mesmo para uma única task. Considere arquivar em vez de deletar.',
      inputSchema: {
        ids: z.array(z.number().int().positive()).min(1),
        confirm_token: z.string().optional()
      }
    },
    async (args) => {
      const ids = [...new Set(args.ids)]

      const found = ids.map((id) => getTask(id)).filter((task) => task !== undefined)
      const missing = ids.filter((id) => !found.some((task) => task!.id === id))
      if (missing.length > 0) {
        return fail('not_found', `Tasks inexistentes: ${missing.join(', ')}.`)
      }

      const sortedIds = [...ids].sort((a, b) => a - b)
      const operation = { kind: 'delete_tasks', payload: { ids: sortedIds } }

      if (!args.confirm_token) {
        return fail(
          'needs_confirmation',
          `Deleção permanente de ${ids.length} task(s), incluindo subtarefas, registros de tempo e blocos agendados. As execuções de workflow ainda não encerradas (workflow_runs) são canceladas. Mostre a lista ao usuário e repita a chamada com o confirm_token.`,
          {
            confirm_token: ctx.confirmStore.issue(operation),
            preview: found.map((task) => ({
              id: task!.id,
              name: task!.name,
              status: task!.status,
              subtasks: getDescendantTaskIds(task!.id).length,
              total_seconds: task!.total_seconds,
              time_blocks: countTimeBlocksForTask(task!.id),
              workflow_runs: activeTaskRuns(workflowDb(), [
                task!.id,
                ...getDescendantTaskIds(task!.id)
              ]).length
            }))
          }
        )
      }

      const consumed = ctx.confirmStore.consume(args.confirm_token, operation)
      if (!consumed.ok) return fail(consumed.code, consumed.message)

      for (const task of found) {
        if (task!.parent_task_id && !ids.includes(task!.parent_task_id)) {
          recordOperation(task!.parent_task_id, subtaskDeletedSummary(task!))
        }
      }
      await deleteTasksWithEffects(ids)
      return ok({ deleted: ids })
    }
  )

  server.registerTool(
    'organize_overview',
    {
      title: 'Retrato GTD',
      description:
        'Diagnóstico do sistema: inbox, tasks sem projeto, atrasadas, bloqueadas, someday antigas e métricas GTD. Use antes de propor uma reorganização.',
      inputSchema: {
        today: z.string().describe('Data de referência no formato AAAA-MM-DD'),
        sample_size: z.number().int().min(0).max(50).optional()
      }
    },
    async ({ today, sample_size }) => {
      const limit = sample_size ?? 10
      const sample = (filters: TaskListFilters): CompactTask[] =>
        limit === 0 ? [] : listTasks({ ...filters, limit }).map(compactTask)

      const inboxFilters: TaskListFilters = { status: 'inbox' }
      const withoutProjectFilters: TaskListFilters = { projectId: 'none' }
      const now = new Date()
      const overdueFilters: TaskListFilters = {
        overdueAt: {
          date: today,
          time: today === localDateString(now) ? currentTime(now) : '00:00'
        },
        excludeStatus: ['finalizada']
      }
      const blockedFilters: TaskListFilters = { blockedOnly: true, excludeStatus: ['finalizada'] }
      const somedayFilters: TaskListFilters = { status: 'someday' }

      return ok({
        metrics: getGtdMetrics(),
        health: getReviewHealthIndicators(),
        inbox: { total: countTasks(inboxFilters), sample: sample(inboxFilters) },
        without_project: {
          total: countTasks(withoutProjectFilters),
          sample: sample(withoutProjectFilters)
        },
        overdue: {
          total: countTasks(overdueFilters),
          sample: sample({ ...overdueFilters, sort: 'due_date' })
        },
        blocked: { total: countTasks(blockedFilters), sample: sample(blockedFilters) },
        someday: { total: countTasks(somedayFilters), sample: sample(somedayFilters) }
      })
    }
  )

  server.registerTool(
    'task_dependencies',
    {
      title: 'Dependências entre tasks',
      description:
        'action=add faz task_id depender de depends_on_id: a task fica bloqueada (não entra em executando) até a outra ser finalizada. action=remove desfaz. get_task mostra depends_on e blocked_task_ids.',
      inputSchema: {
        action: z.enum(['add', 'remove']),
        task_id: z.number().int().positive(),
        depends_on_id: z.number().int().positive()
      }
    },
    async ({ action, task_id, depends_on_id }) => {
      for (const id of [task_id, depends_on_id]) {
        if (!getTask(id)) return fail('not_found', `Task ${id} não existe.`)
      }

      if (action === 'add') {
        const refusal = dependencyRefusal(task_id, depends_on_id)
        if (refusal) return fail('validation', refusal)
        addTaskDependency(task_id, depends_on_id)
      } else {
        removeTaskDependency(task_id, depends_on_id)
      }

      recordOperation(task_id, dependencySummary(action, depends_on_id))
      afterTaskWrite(task_id)
      const task = getTask(task_id)!
      return ok({
        task_id,
        is_blocked: task.is_blocked,
        depends_on: getTaskDependencies(task_id).map((dependency) => ({
          id: dependency.depends_on_task_id,
          name: dependency.depends_on_task_name
        }))
      })
    }
  )
}
