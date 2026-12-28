import { ipcMain } from 'electron'
import { z } from 'zod'
import { effectiveWorkingDir } from '@shared/workingDir'
import { getTask } from './database'
import { readDiff, readStatus } from './git'
import { repoNeighbors } from './repoNeighbors'
import { commit, fetchRemote, publish, pull, push, stage, unstage } from './gitWrite'

const ID = z.number().int().positive()

const DIFF_REQUEST = z
  .object({
    path: z.string().min(1).max(4096),
    staged: z.boolean(),
    from: z.string().min(1).max(4096).optional(),
    untracked: z.boolean().optional()
  })
  .strict()

const PATHS = z.array(z.string().min(1).max(4096)).min(1).max(100).nullable()
const MESSAGE = z.string().trim().min(1).max(20_000)
const FETCH = z.object({ auto: z.boolean().optional() }).strict().optional()

export function resolveRepo(taskId: number): string | null {
  const task = getTask(taskId)
  if (!task) throw new Error(`Tarefa #${taskId} não encontrada.`)
  return effectiveWorkingDir(task).dir
}

export function registerGitIpc(): void {
  ipcMain.handle('git:status', (_, taskId: unknown) => readStatus(resolveRepo(ID.parse(taskId))))
  ipcMain.handle('git:neighbors', (_, taskId: unknown) => repoNeighbors(ID.parse(taskId)))
  ipcMain.handle('git:diff', (_, taskId: unknown, request: unknown) =>
    readDiff(resolveRepo(ID.parse(taskId)), DIFF_REQUEST.parse(request))
  )
  ipcMain.handle('git:stage', (_, taskId: unknown, paths: unknown) =>
    stage(resolveRepo(ID.parse(taskId)), PATHS.parse(paths))
  )
  ipcMain.handle('git:unstage', (_, taskId: unknown, paths: unknown) =>
    unstage(resolveRepo(ID.parse(taskId)), PATHS.parse(paths))
  )
  ipcMain.handle('git:commit', (_, taskId: unknown, message: unknown) =>
    commit(resolveRepo(ID.parse(taskId)), MESSAGE.parse(message))
  )
  ipcMain.handle('git:push', (_, taskId: unknown) => push(resolveRepo(ID.parse(taskId))))
  ipcMain.handle('git:publish', (_, taskId: unknown) => publish(resolveRepo(ID.parse(taskId))))
  ipcMain.handle('git:pull', (_, taskId: unknown) => pull(resolveRepo(ID.parse(taskId))))
  ipcMain.handle('git:fetch', (_, taskId: unknown, opts: unknown) =>
    fetchRemote(resolveRepo(ID.parse(taskId)), FETCH.parse(opts))
  )
}
