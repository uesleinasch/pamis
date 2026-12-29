import type { Task, TaskStatus } from '@shared/types'

export const BLOCKED_TASK_MESSAGE = 'Tarefa bloqueada por dependências não concluídas'
export const BLOCKED_PARENT_MESSAGE = 'A tarefa pai possui dependências não concluídas'
export const BLOCKED_WITH_SUBTASKS_MESSAGE =
  'Tarefa bloqueada por dependências não concluídas: as subtarefas abertas não podem ser finalizadas junto'

type StatusTask = Pick<
  Task,
  'id' | 'name' | 'status' | 'is_blocked' | 'is_running' | 'parent_task_id' | 'recurrence_rule'
>

export interface StatusChangeDeps {
  getTask: (id: number) => StatusTask | undefined
  getSubtasks: (id: number) => StatusTask[]
  updateTaskStatus: (id: number, status: TaskStatus) => void
  stopTimer: (id: number) => void
  createNextRecurrence: (id: number) => { id: number } | null
  getNextOccurrences: (id: number) => NextOccurrence[]
  deleteTasks: (ids: number[]) => void
  getTaskDependents: (id: number) => number[]
  syncCalendar: (ids: number[]) => void
  autoSync: (id: number) => void
  notifyUnblocked: (id: number, name: string) => void
  /** `closed`: as tasks que passaram para finalizada nesta conclusão. */
  suggestMemory: (id: number, closed: number[]) => void
}

export interface NextOccurrence {
  id: number
  status: TaskStatus
  total_seconds: number
  notes_text: string | null
  has_drawing: boolean
  time_entries: number
  subtasks: number
  history: number
  note_assets: number
  dependencies: number
}

export function isUntouchedOccurrence(o: NextOccurrence): boolean {
  return (
    o.status === 'inbox' &&
    !o.total_seconds &&
    !o.notes_text?.trim() &&
    !o.has_drawing &&
    o.time_entries === 0 &&
    o.subtasks === 0 &&
    o.history === 0 &&
    o.note_assets === 0 &&
    o.dependencies === 0
  )
}

function undoNextRecurrence(deps: StatusChangeDeps, id: number): void {
  const untouched = deps.getNextOccurrences(id).filter(isUntouchedOccurrence)
  if (untouched.length > 0) deps.deleteTasks(untouched.map((o) => o.id))
}

function openSubtasks(deps: Pick<StatusChangeDeps, 'getSubtasks'>, id: number): StatusTask[] {
  return deps.getSubtasks(id).filter((subtask) => subtask.status !== 'finalizada')
}

export function statusChangeRefusal(
  deps: Pick<StatusChangeDeps, 'getTask' | 'getSubtasks'>,
  task: StatusTask,
  status: TaskStatus
): string | null {
  if (status === 'executando' && task.is_blocked) return BLOCKED_TASK_MESSAGE
  if (status === 'finalizada' && task.parent_task_id) {
    if (deps.getTask(task.parent_task_id)?.is_blocked) return BLOCKED_PARENT_MESSAGE
  }
  if (status === 'finalizada') {
    const open = openSubtasks(deps, task.id)
    if (open.length > 0 && task.is_blocked) return BLOCKED_WITH_SUBTASKS_MESSAGE
    for (const subtask of open) {
      const refusal = statusChangeRefusal(deps, subtask, 'finalizada')
      if (refusal) return refusal
    }
  }
  return null
}

function stopTimerIfRunning(deps: StatusChangeDeps, task: StatusTask): void {
  if (task.is_running) deps.stopTimer(task.id)
}

export function applyStatusChange(deps: StatusChangeDeps, id: number, status: TaskStatus): void {
  const closed: number[] = []
  changeStatus(deps, id, status, closed)
  if (closed.length > 0) deps.suggestMemory(id, closed)
}

function changeStatus(
  deps: StatusChangeDeps,
  id: number,
  status: TaskStatus,
  closed: number[]
): void {
  const task = deps.getTask(id)
  if (!task) return

  const refusal = statusChangeRefusal(deps, task, status)
  if (refusal) throw new Error(refusal)

  if (status === 'finalizada') {
    for (const subtask of openSubtasks(deps, id))
      changeStatus(deps, subtask.id, 'finalizada', closed)
  }

  const previousStatus = task.status
  if (status !== 'executando') stopTimerIfRunning(deps, task)
  deps.updateTaskStatus(id, status)

  const recurs = Boolean(task.recurrence_rule) && !task.parent_task_id
  if (status === 'finalizada' && previousStatus !== 'finalizada') {
    closed.push(id)
    if (recurs) {
      const next = deps.createNextRecurrence(id)
      if (next) deps.syncCalendar([next.id])
    }
    for (const dependentId of deps.getTaskDependents(id)) {
      const dependent = deps.getTask(dependentId)
      if (dependent && !dependent.is_blocked) deps.notifyUnblocked(dependentId, dependent.name)
    }
  } else if (status !== 'finalizada' && previousStatus === 'finalizada' && recurs) {
    undoNextRecurrence(deps, id)
  }

  deps.autoSync(id)
}

export interface StartTimerDeps extends StatusChangeDeps {
  hasOpenEntry: (id: number) => boolean
  startTimer: (id: number) => void
}

export function startTaskTimer(deps: StartTimerDeps, id: number): boolean {
  const task = deps.getTask(id)
  if (!task) return false

  if (task.status !== 'executando') {
    applyStatusChange(deps, id, 'executando')
  } else {
    const refusal = statusChangeRefusal(deps, task, 'executando')
    if (refusal) throw new Error(refusal)
  }

  if (deps.hasOpenEntry(id)) return false
  deps.startTimer(id)
  return true
}
