import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { MEMORY_TEXT_MAX } from '@shared/memory'
import type { HistoryFile, Task, TaskStatus } from '@shared/types'
import { normalizeWaitingFor } from '@shared/waitingFor'
import { homedir } from 'node:os'
import { z } from 'zod'
import {
  addTaskHistory,
  atomically,
  getActiveTimeEntry,
  getSessionOpenings,
  getSubtasks,
  getTask,
  getTaskDependencies,
  getTaskHistory,
  getTaskLastCheckpoint,
  getTaskLastSession,
  listOpenTasksWithWorkingDir,
  listProjects,
  listRunningTasks,
  setTaskGitLink,
  listTasksInProgress,
  stopTask,
  updateTask
} from '../../database'
import { listHeadings, sectionsTitled } from '../../notesSection'
import { SESSION_OPENED_SUMMARY, TASK_HISTORY_TEXT_LIMIT } from '../../taskHistoryQueries'
import type { DeliverableFact } from '../../memoryFactQueries'
import { countDelivery, countMemorySuggestions, memoryWithoutWords } from '../../memoryService'
import { suggestFromTask } from '../../memorySuggestionService'
import { fileMark, filesToSave, workFolder } from '../../workFiles'
import {
  buildCapsule,
  buildSubagentCapsule,
  CAPSULE_MEMORY_LIMIT,
  citedFiles,
  readFirst,
  type CapsuleInput,
  type CapsuleNotes
} from '../capsule'
import { agentNotices } from '../agentNotices'
import { CHECKPOINT_CORRECTIONS, CHECKPOINT_DECISIONS, CHECKPOINT_FILES } from '../checkpointSchema'
import { afterTaskWrite, changeTaskStatus, startTaskTimer } from '../effects'
import { resumeHint } from '../gitLink'
import { GIT_BRANCH, SESSION_ID } from '../gitLinkSchema'
import { idsIn, memoryBlock, memoryOn, neighborsOf } from '../memoryDelivery'
import { PARALLEL_GUIDE } from '../parallelGuide'
import { fail, ok, refusalOf } from '../reply'
import { compactTask } from '../taskView'
import { currentIn, openFindings } from './findings'
import { nodesToMarkdown, notesToMarkdown, parseNotes } from './notes'
import { cut } from './graph'
import { factFolder, memoryFor, projectOf } from './projectMemory'
import { nextInSequence } from './sequence'
import { recommendedToolsLine } from '../recommendedToolsGuide'
import { taskReadingFor } from './tasks'
import { repoNeighbors } from '../../repoNeighbors'
import { chooseDirectoryStart, matchByDirectory } from '../workDirMatch'

const RESUME_ENTRIES = 15
const text = z.string().max(TASK_HISTORY_TEXT_LIMIT)
const CANDIDATE_LIMIT = 20
const PARENT_LEFT_OPEN_HINT =
  'Todas as subtarefas estão concluídas, mas a task pai continua aberta. Se o trabalho dela acabou, conclua com work_session finish; se virão novas subtarefas, crie-as ou pause a pai com work_session pause.'

const WITHOUT_WORDS_HINT =
  'Estes fatos não têm sinônimos, e a busca quase não os acha. Preencha com project_memory (action=words, id ou suggestion_id, words): outras palavras que alguém usaria para procurar aquilo.'

const SAME_REPO_HINT =
  'Outra task está em andamento neste repositório. Avise o usuário antes de escrever e pergunte se quer trabalhar em paralelo: ligue com update_task (work_mode: { parallel: true }) e chame work_session start de novo, que traz a orientação do worktree. same_dir=false: a outra já está em outro worktree.'

const PARENT_FINISHED_HINT =
  'A task pai está finalizada e continua assim. Se o trabalho dela voltou, reabra com update_task (status).'

export function tasksOfDirectory(
  directory: string
): ReturnType<
  typeof matchByDirectory<Task, { id: number; name: string; working_dir?: string | null }>
> {
  return matchByDirectory(directory, listOpenTasksWithWorkingDir(), listProjects(), homedir())
}

function brief(task: Task): { id: number; name: string; status: TaskStatus } {
  return { id: task.id, name: task.name, status: task.status }
}

function notesSections(task: Task, title: RegExp): Array<{ title: string; markdown: string }> {
  const parsed = parseNotes(task.notes)
  if (parsed.kind !== 'doc') return []
  return sectionsTitled(parsed.doc, title).map((section) => ({
    title: section.title,
    markdown: nodesToMarkdown(section.content)
  }))
}

function capsuleNotes(task: Task): CapsuleNotes {
  const parsed = parseNotes(task.notes)
  const doc = parsed.kind === 'doc' ? parsed.doc : null
  return {
    markdown: task.notes ? notesToMarkdown(task.notes) : '',
    headings: doc ? listHeadings(doc).map((heading) => heading.text) : [],
    decisions: notesSections(task, /decis/i)
  }
}

function savedFiles(taskId: number): CapsuleInput['files'] {
  const saved = getTaskLastCheckpoint(taskId, true, 'files')
  const owner = saved && getTask(saved.task_id)
  if (!owner) return null
  const root = workFolder(owner)
  return {
    task_id: owner.id,
    items: (saved.files ?? []).map((file) => ({ ...file, mark: fileMark(root, file) }))
  }
}

function objectiveOf(task: Task): string {
  const objective = notesSections(task, /objetivo/i)
    .map(({ markdown }) => markdown.trim())
    .filter(Boolean)
    .join('\n\n')
  return objective || (task.description ?? '')
}

export interface TaskContext {
  input: CapsuleInput
  objective: string
  facts: DeliverableFact[]
}

export function taskContext(task: Task, sessionId?: string): TaskContext {
  const parent = (task.parent_task_id && getTask(task.parent_task_id)) || null
  const openSubtasks = getSubtasks(task.id).filter((item) => item.status !== 'finalizada')
  const notes = capsuleNotes(task)
  const checkpoint = getTaskLastCheckpoint(task.id, true)
  const files = savedFiles(task.id)
  const findings = openFindings(task)
  const taskFiles = [
    ...(files?.items ?? []).map((file) => file.path),
    ...findings.flatMap((finding) => finding.files.map((file) => file.path)),
    ...citedFiles([checkpoint?.remaining ?? '', checkpoint?.summary ?? '', notes.markdown])
  ]
  const objective = objectiveOf(task)
  const reading = taskReadingFor(task)
  const input: CapsuleInput = {
    task,
    workMode: reading.work_mode_summary ?? '',
    tools: recommendedToolsLine(task),
    parent,
    notes,
    parentNotes: parent && capsuleNotes(parent),
    checkpoint,
    decisions: getTaskLastCheckpoint(task.id, true, 'decisions'),
    corrections: getTaskLastCheckpoint(task.id, true, 'corrections'),
    files,
    findings,
    memory: '',
    blockers: getTaskDependencies(task.id)
      .filter((item) => task.blocked_by?.includes(item.depends_on_task_id))
      .map((item) => ({ id: item.depends_on_task_id, name: item.depends_on_task_name ?? '' })),
    openSubtasks,
    mustRead: reading.must_read,
    readFirst: readFirst(
      task,
      parent,
      openSubtasks,
      sessionId ? getSessionOpenings(task.id, sessionId) : [],
      sessionId
    )
  }
  return { input, objective, facts: memoryFor(task, taskFiles, `${task.name} ${objective}`) }
}

export function taskCapsule(
  task: Task,
  sessionId: string | undefined,
  wants: (factId: number) => boolean,
  folder = factFolder(task)
): { capsule: string; read_first: string[]; facts: number[]; neighbors: number[] } {
  const { input, facts } = taskContext(task, sessionId)
  const block = memoryBlock(memoryOn('capsula') ? facts.filter(({ id }) => wants(id)) : [], {
    title: 'Fatos',
    max: CAPSULE_MEMORY_LIMIT,
    session: sessionId,
    isCurrent: currentIn(folder)
  })
  const capsule = buildCapsule({ ...input, memory: block.text })
  return {
    capsule,
    read_first: input.readFirst,
    facts: idsIn(block, capsule),
    neighbors: neighborsOf(facts)
  }
}

export const subagentCapsule = ({ input, objective }: TaskContext, limit: number): string =>
  buildSubagentCapsule(input, objective, limit)

function moveTo(id: number, status: TaskStatus): string | null {
  return refusalOf(() => changeTaskStatus(id, status))
}

function stopTimerIfRunning(id: number): void {
  if (getActiveTimeEntry(id)) stopTask(id)
}

export function registerWorkSessionTools(server: McpServer): void {
  server.registerTool(
    'parallel_guide',
    {
      title: 'Guia de trabalho paralelo',
      description:
        'Devolve o guia para trabalhar em paralelo no mesmo repositório: o que pode andar junto, worktree, orquestração com subagentes, integração, conflito e limpeza. Leia quando o modo de trabalho tiver parallel ou subagents ligado, antes da primeira mudança.'
    },
    async () => ok({ guide: PARALLEL_GUIDE })
  )

  server.registerTool(
    'task_capsule',
    {
      title: 'Cápsula de contexto da task',
      description:
        'Resumo de até 6.000 caracteres para retomar uma task já lida, depois de compactar a conversa ou num subagente: modo de trabalho, status, task pai, branch, worktree, PR, último checkpoint, decisões, bloqueios, subtarefas abertas, arquivos (com aviso do que sumiu ou mudou) e o que dá para abrir depois. Não muda status, timer nem histórico. Passe session_id (o id da sua sessão): read_first lista o que ler antes de agir, a leitura completa (work_session start) se a sessão ainda não abriu a task, ou read_notes das notas que mudaram desde a abertura. Vazio com session_id: a cápsula basta. Sem session_id, não há como saber: confira no texto quando as notas mudaram.',
      inputSchema: {
        task_id: z.number().int().positive(),
        session_id: SESSION_ID.optional()
      }
    },
    async ({ task_id, session_id }) => {
      const task = getTask(task_id)
      if (!task) return fail('not_found', `Task ${task_id} não existe.`)
      // Sem hook nesta sessão, compactar passa despercebido: aí a cápsula leva sempre todos os fatos.
      const known = session_id !== undefined && agentNotices.knows({ session: session_id })
      const agent = { session: session_id ?? '' }
      const { facts, neighbors, ...reply } = taskCapsule(
        task,
        session_id,
        (id) => !known || agentNotices.wantsFact(agent, id)
      )
      if (known) agentNotices.receivedFacts(agent, facts)
      countDelivery(facts, { via: 'capsula', session_id, task_id, neighbors })
      return ok({ task_id, ...reply })
    }
  )

  server.registerTool(
    'work_session',
    {
      title: 'Sessão de trabalho numa task',
      description:
        'Mantém a Pamis igual ao que está sendo feito de verdade. action=start ao começar ou retomar: põe a task (e a task pai) em executando, liga o timer e devolve o último checkpoint, o histórico recente, as subtarefas, as notas da task e das subtarefas abertas, as tasks e páginas citadas, o que ainda precisa ser lido (must_read), as regras de trabalho (rules) e, quando definido, o modo de trabalho (work_mode, resumido no topo em work_mode_summary). action=pause ao parar sem concluir: para o timer, grava um checkpoint (summary obrigatório) e move para aguardando se waiting_for for informado, senão para proximas. action=finish ao concluir: para o timer, grava o checkpoint final e move para finalizada, junto com as subtarefas abertas; suggestions_to_review diz quantas sugestões de memória esperam o usuário, e without_words traz fatos à espera de sinônimos. action=status lista o que está em executando e os timers ligados. Sem saber o id, passe directory (a pasta em que você está trabalhando) no lugar de task_id: start abre a task em executando daquela pasta, ou devolve as candidatas; status lista só o que é daquela pasta. Passe session_id (o id da sua sessão) e git_branch (a branch atual) em start, pause e finish: a branch fica na task e a sessão no histórico, e start devolve previous_session com o comando para retomar a conversa anterior. Numa task com subtarefas, abra a sessão na subtarefa em andamento.',
      inputSchema: {
        action: z.enum(['start', 'pause', 'finish', 'status']),
        task_id: z.number().int().positive().optional(),
        directory: z
          .string()
          .refine(
            (value) => value.startsWith('/') || value.startsWith('~'),
            'Use um caminho absoluto.'
          )
          .optional()
          .describe(
            'start/status: pasta de trabalho atual. Acha a task pelo working_dir dela ou do projeto.'
          ),
        session_id: SESSION_ID.optional(),
        git_branch: GIT_BRANCH.optional(),
        timer: z.boolean().optional().describe('start: false não liga o timer.'),
        summary: text.optional().describe('pause/finish: estado atual da task.'),
        done: text.optional().describe('pause/finish: o que foi feito.'),
        remaining: text.optional().describe('pause: o que falta.'),
        files: CHECKPOINT_FILES.optional(),
        decisions: CHECKPOINT_DECISIONS.optional(),
        corrections: CHECKPOINT_CORRECTIONS.optional(),
        waiting_for: z
          .string()
          .transform(normalizeWaitingFor)
          .optional()
          .describe('pause: quem ou o quê a task aguarda; move para aguardando.')
      }
    },
    async ({
      action,
      task_id: givenTaskId,
      directory,
      session_id,
      git_branch,
      timer,
      summary,
      done,
      remaining,
      files,
      decisions,
      corrections,
      waiting_for
    }) => {
      let task_id = givenTaskId
      if (action === 'status' && directory) {
        const match = tasksOfDirectory(directory)
        const here = new Set(match.tasks.map((item) => item.id))
        return ok({
          directory,
          project: match.project ? { id: match.project.id, name: match.project.name } : null,
          executando: match.tasks.filter((item) => item.status === 'executando').map(compactTask),
          timers: listRunningTasks()
            .filter((item) => here.has(item.id))
            .map(compactTask)
        })
      }
      if (action === 'status') {
        return ok({
          executando: listTasksInProgress().map(compactTask),
          timers: listRunningTasks().map(compactTask)
        })
      }

      if (task_id === undefined && action === 'start' && directory) {
        const match = tasksOfDirectory(directory)
        const project = match.project ? { id: match.project.id, name: match.project.name } : null
        const choice = chooseDirectoryStart(match.tasks)
        if (choice.kind === 'none') {
          return fail(
            'not_found',
            project
              ? `Nenhuma task aberta no projeto "${project.name}". Crie uma com create_task (project) e abra a sessão nela.`
              : 'Nenhuma task nem projeto usa esta pasta. Crie a task com create_task (working_dir = esta pasta) ou informe task_id.',
            { directory, project }
          )
        }
        if (choice.kind === 'ambiguous') {
          return fail(
            'ambiguous',
            'Mais de uma task usa esta pasta. Escolha uma e repita com task_id.',
            {
              directory,
              project,
              total: choice.candidates.length,
              candidates: choice.candidates.slice(0, CANDIDATE_LIMIT).map(brief)
            }
          )
        }
        task_id = choice.task.id
      }

      if (task_id === undefined) {
        return fail('validation', 'Informe task_id (ou directory, em start e status).')
      }
      const task = getTask(task_id)
      if (!task) return fail('not_found', `Task ${task_id} não existe.`)

      if (action === 'start') {
        const refusal =
          timer === false
            ? task.status === 'executando'
              ? null
              : moveTo(task_id, 'executando')
            : refusalOf(() => startTaskTimer(task_id))
        if (refusal) return fail('app_state', refusal)
        const previousSession = getTaskLastSession(task_id, true)
        if (git_branch !== undefined) setTaskGitLink(task_id, { git_branch })
        if (session_id !== undefined) {
          addTaskHistory(
            { task_id, kind: 'operation', summary: SESSION_OPENED_SUMMARY, session_id },
            'mcp'
          )
        }

        const parent = task.parent_task_id ? getTask(task.parent_task_id) : undefined
        let parentNotMoved: string | null = null
        if (parent?.status === 'finalizada') {
          parentNotMoved = PARENT_FINISHED_HINT
        } else if (parent && parent.status !== 'executando') {
          parentNotMoved = moveTo(parent.id, 'executando')
          afterTaskWrite(parent.id)
        }
        afterTaskWrite(task_id)
        const current = getTask(task_id)!
        const neighbors = await repoNeighbors(task_id).catch((error) => {
          console.error('[mcp] tasks no mesmo repositório:', error)
          return []
        })

        const { work_mode_summary, ...reading } = taskReadingFor(current)
        return ok({
          ...(work_mode_summary && { work_mode_summary }),
          task: brief(getTask(task_id)!),
          ...(givenTaskId === undefined && { matched_by: 'directory' }),
          parent: parent ? brief(getTask(parent.id)!) : null,
          ...(parentNotMoved && { parent_not_moved: parentNotMoved }),
          timer_running: Boolean(getActiveTimeEntry(task_id)),
          git_branch: getTask(task_id)!.git_branch ?? null,
          ...(current.worktree_dir && { worktree_dir: current.worktree_dir }),
          pr_url: getTask(task_id)!.pr_url ?? null,
          previous_session: previousSession
            ? {
                session_id: previousSession.session_id,
                task_id: previousSession.task_id,
                at: previousSession.created_at,
                resume: resumeHint(previousSession.session_id)
              }
            : null,
          last_checkpoint: getTaskLastCheckpoint(task_id, true),
          history: getTaskHistory({
            taskId: task_id,
            includeSubtasks: true,
            limit: RESUME_ENTRIES
          }),
          subtasks: getSubtasks(task_id).map((subtask, index) => ({
            step: index + 1,
            ...brief(subtask)
          })),
          notes_markdown: current.notes ? notesToMarkdown(current.notes) : null,
          ...reading,
          ...(neighbors.length > 0 && {
            same_repo_tasks: { tasks: neighbors, hint: SAME_REPO_HINT }
          }),
          other_timers: listRunningTasks()
            .filter((running) => running.id !== task_id)
            .map(brief)
        })
      }

      if (!summary?.trim()) return fail('validation', `action=${action} exige summary.`)
      let saved: HistoryFile[] = []
      const badPath = refusalOf(() => (saved = filesToSave(task, files)))
      if (badPath) return fail('validation', badPath)
      if (git_branch !== undefined) setTaskGitLink(task_id, { git_branch })

      if (action === 'finish') {
        const again = task.status === 'finalizada'
        // A sugestão de memória sai no commit do status: o checkpoint precisa estar na mesma transação.
        const refusal = refusalOf(() =>
          atomically(() => {
            if (!again) changeTaskStatus(task_id, 'finalizada')
            stopTimerIfRunning(task_id)
            addTaskHistory(
              { task_id, summary, done, files: saved, decisions, corrections, session_id },
              'mcp'
            )
          })
        )
        if (refusal) return fail('app_state', refusal)
        if (again) suggestFromTask(task_id)
        afterTaskWrite(task_id)
        const parent = task.parent_task_id ? getTask(task.parent_task_id) : undefined
        const nextSubtasks = parent
          ? getSubtasks(parent.id).filter((subtask) => subtask.status !== 'finalizada')
          : []
        const nextTask = !parent && task.project_id ? nextInSequence(task.project_id) : null
        const toReview = countMemorySuggestions()
        const project = projectOf(task)
        const wordless = project ? memoryWithoutWords(task_id, project.id) : []
        const parentLeftOpen = parent && parent.status !== 'finalizada' && nextSubtasks.length === 0
        return ok({
          task: brief(getTask(task_id)!),
          parent: parent ? brief(parent) : null,
          next_subtasks: nextSubtasks.map(brief),
          ...(nextTask && { next_in_project: nextTask }),
          ...(parentLeftOpen && { hint: PARENT_LEFT_OPEN_HINT }),
          ...(toReview > 0 && { suggestions_to_review: toReview }),
          ...(wordless.length > 0 && {
            without_words: {
              hint: WITHOUT_WORDS_HINT,
              items: wordless.map((item) => ({ ...item, text: cut(item.text, MEMORY_TEXT_MAX) }))
            }
          })
        })
      }

      stopTimerIfRunning(task_id)
      const target: TaskStatus = waiting_for ? 'aguardando' : 'proximas'
      if (task.status !== 'finalizada' && task.status !== target) moveTo(task_id, target)
      if (waiting_for) updateTask(task_id, { waiting_for })
      addTaskHistory(
        { task_id, summary, done, remaining, files: saved, decisions, corrections, session_id },
        'mcp'
      )
      afterTaskWrite(task_id)
      return ok({ task: brief(getTask(task_id)!), waiting_for: waiting_for ?? null })
    }
  )
}
