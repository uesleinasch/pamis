export interface TaskDeletionDeps {
  withSubtasks: (ids: number[]) => number[]
  calendarIds: (ids: number[]) => number[]
  cancelRuns: (ids: number[]) => void
  disposeTerminals: (ids: number[]) => void
  archiveInNotion: (ids: number[]) => void
  deleteRows: (ids: number[]) => void
  removeFiles: (ids: number[]) => Promise<void>
  deleteFromGoogle: (ids: number[]) => void
}

/** Todo caminho de exclusão de task passa por aqui. Devolve as tasks apagadas, subtarefas inclusive. */
export async function deleteTasksWithEffects(
  ids: number[],
  deps: TaskDeletionDeps
): Promise<number[]> {
  if (ids.length === 0) return []
  const all = deps.withSubtasks(ids)
  const calendar = deps.calendarIds(all)
  deps.cancelRuns(all)
  deps.disposeTerminals(all)
  deps.archiveInNotion(all)
  deps.deleteRows(ids)
  await deps.removeFiles(all)
  deps.deleteFromGoogle(calendar)
  return all
}
