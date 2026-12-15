import type { Task, TaskStatus } from './types'

export type SequenceOwner = { kind: 'project' | 'task'; id: number }

export const ACTIONABLE_STATUSES: readonly TaskStatus[] = ['inbox', 'proximas', 'executando']

export function isActionable(task: Pick<Task, 'status' | 'is_blocked'>): boolean {
  return !task.is_blocked && ACTIONABLE_STATUSES.includes(task.status)
}

export function nextStep<T extends Pick<Task, 'status' | 'is_blocked'>>(
  subtasks: T[]
): { step: number; total: number; task: T } | null {
  const index = subtasks.findIndex(isActionable)
  return index < 0 ? null : { step: index + 1, total: subtasks.length, task: subtasks[index] }
}
