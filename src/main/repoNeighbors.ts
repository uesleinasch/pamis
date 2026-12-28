import { homedir } from 'node:os'
import type { RepoNeighbor } from '@shared/gitTypes'
import type { Task } from '@shared/types'
import { resolveWorkMode } from '@shared/workMode'
import { effectiveWorkingDir } from '@shared/workingDir'
import { getTask, listOpenTasksWithWorkingDir } from './database'
import { runGit } from './git'
import { normalizeDir, withoutParentsOf } from './mcp/workDirMatch'
import { inSameRepo } from './sameRepo'

const dirOf = (task: Task): string | null => {
  const { dir } = effectiveWorkingDir(task)
  return dir && normalizeDir(dir, homedir())
}
const isParallel = (task: Task): boolean => resolveWorkMode(task).parallel.value

/** Tasks em andamento no mesmo repositório. Quem trabalha em paralelo usa o próprio worktree e fica fora. */
export async function repoNeighbors(taskId: number): Promise<RepoNeighbor[]> {
  const task = getTask(taskId)
  const dir = task && dirOf(task)
  if (!dir || isParallel(task)) return []
  const running = listOpenTasksWithWorkingDir().filter(
    (other) =>
      other.status === 'executando' &&
      other.id !== taskId &&
      other.id !== task.parent_task_id &&
      other.parent_task_id !== taskId
  )
  const others = withoutParentsOf(running).flatMap(({ id }) => {
    const other = getTask(id)
    const otherDir = other && dirOf(other)
    return otherDir && !isParallel(other) ? [{ id, name: other.name, dir: otherDir }] : []
  })
  return inSameRepo(dir, others, runGit)
}
