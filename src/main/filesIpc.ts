import { ipcMain, shell } from 'electron'
import { z } from 'zod'
import { FILES_MAX_BYTES, type FilesOpResult } from '@shared/filesTypes'
import { resolveRepo } from './gitIpc'
import {
  countInside,
  createEntry,
  deleteEntry,
  listDir,
  readFileText,
  renameEntry,
  resolveInside,
  writeMermaid
} from './files'

const ID = z.number().int().positive()
const PATH = z.string().max(4096)
const ENTRY = z.string().min(1).max(4096)
const NAME = z.string().min(1).max(1024)

const WRITE = z
  .object({ path: ENTRY, text: z.string().max(FILES_MAX_BYTES), base: z.number().nullable() })
  .strict()
const CREATE = z.object({ parent: PATH, name: NAME, kind: z.enum(['file', 'dir']) }).strict()
const RENAME = z.object({ path: ENTRY, name: NAME }).strict()

async function showInFolder(dir: string | null, path: string): Promise<FilesOpResult> {
  const at = await resolveInside(dir, path)
  if ('ok' in at) return at
  shell.showItemInFolder(at.abs)
  return { ok: true }
}

export function registerFilesIpc(): void {
  const dirOf = (taskId: unknown): string | null => resolveRepo(ID.parse(taskId))
  ipcMain.handle('files:list', (_, taskId: unknown, path: unknown) =>
    listDir(dirOf(taskId), PATH.parse(path))
  )
  ipcMain.handle('files:read', (_, taskId: unknown, path: unknown) =>
    readFileText(dirOf(taskId), ENTRY.parse(path))
  )
  ipcMain.handle('files:write', (_, taskId: unknown, request: unknown) =>
    writeMermaid(dirOf(taskId), WRITE.parse(request))
  )
  ipcMain.handle('files:create', (_, taskId: unknown, request: unknown) =>
    createEntry(dirOf(taskId), CREATE.parse(request))
  )
  ipcMain.handle('files:rename', (_, taskId: unknown, request: unknown) =>
    renameEntry(dirOf(taskId), RENAME.parse(request))
  )
  ipcMain.handle('files:count', (_, taskId: unknown, path: unknown) =>
    countInside(dirOf(taskId), ENTRY.parse(path))
  )
  ipcMain.handle('files:delete', (_, taskId: unknown, path: unknown) =>
    deleteEntry(dirOf(taskId), ENTRY.parse(path))
  )
  ipcMain.handle('files:show', (_, taskId: unknown, path: unknown) =>
    showInFolder(dirOf(taskId), ENTRY.parse(path))
  )
}
