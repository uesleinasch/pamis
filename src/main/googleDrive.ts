import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type {
  DriveEventTarget,
  DriveNotebookResult,
  DriveTarget,
  DriveTargetStatus,
  Task
} from '@shared/types'
import { getTask, notebookDb } from './database'
import { createDebouncedSerialQueue } from './debouncedSerialQueue'
import {
  clearDriveScope,
  getDriveFile,
  listDriveFiles,
  removeDriveFiles,
  upsertDriveFile
} from './driveFileQueries'
import { ensureFolder, ROOT_KEY, syncTree, type DriveStore, type TreeFile } from './driveSync'
import { tellSyncError } from './feedService'
import {
  connectGcal,
  getGoogleAccessToken,
  googleFetch,
  hasDrivePermission
} from './googleCalendar'
import { createDriveApi, driveFileUrl, driveFolderUrl, MY_DRIVE } from './googleDriveApi'
import { exportTaskToLocal } from './localExport'
import {
  exportNotebookToDir,
  exportPageInNotebookTree,
  locatePageInNotebook
} from './notebookExport'
import { getNotebook } from './notebookQueries'
import { safeFileName } from './notebookExportPlan'

const APP_FOLDER = 'Pamis'
const TASKS_FOLDER = 'Tarefas'
const NOTEBOOKS_FOLDER = 'Cadernos'
const APP_SCOPE = 'app'
const AUTO_PUSH_DELAY_MS = 3000
const NOT_ALLOWED_MESSAGE =
  'O Google Drive não foi permitido. Marque a permissão no Google para usar.'
const NOT_ALLOWED_AUTO_MESSAGE = 'O Google Drive não está permitido. Clique para permitir e enviar.'

const MIME_BY_EXT: Record<string, string> = {
  '.md': 'text/markdown',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.excalidraw': 'application/json'
}

const api = createDriveApi({ fetch: googleFetch, getAccessToken: getGoogleAccessToken })
const queue = createDebouncedSerialQueue(AUTO_PUSH_DELAY_MS)
const states = new Map<string, { state: 'sending' | 'error'; error: string | null }>()
let notify: (target: DriveEventTarget, status: DriveTargetStatus | null) => void = () => undefined

const store: DriveStore = {
  list: (scope) => listDriveFiles(notebookDb(), scope),
  get: (scope, relPath) => getDriveFile(notebookDb(), scope, relPath),
  upsert: (scope, relPath, driveId, md5) =>
    upsertDriveFile(notebookDb(), scope, relPath, driveId, md5),
  remove: (scope, relPaths) => removeDriveFiles(notebookDb(), scope, relPaths),
  clear: (scope) => clearDriveScope(notebookDb(), scope)
}

export function onDriveStatus(
  listener: (target: DriveEventTarget, status: DriveTargetStatus | null) => void
): void {
  notify = listener
}

const targetKey = (target: DriveTarget): string => `${target.kind}:${target.id}`
const taskScope = (taskId: number): string => `task:${taskId}`
const notebookScope = (notebookId: number): string => `notebook:${notebookId}`

function requireTask(taskId: number): Task {
  const task = getTask(taskId)
  if (!task) throw new Error('Tarefa não encontrada.')
  return task
}

function taskNames(task: Task): { folder: string; file: string } {
  const name = safeFileName(task.name, 'Tarefa')
  return { folder: `#${task.id} ${name}`, file: `${name}.md` }
}

interface Location {
  scope: string
  relPath: string
  path: string
}

function locate(target: DriveTarget): Location {
  if (target.kind === 'task') {
    const names = taskNames(requireTask(target.id))
    return {
      scope: taskScope(target.id),
      relPath: names.file,
      path: `${APP_FOLDER}/${TASKS_FOLDER}/${names.folder}/`
    }
  }
  const page = locatePageInNotebook(target.id)
  return {
    scope: notebookScope(page.notebookId),
    relPath: page.relPath,
    path: `${APP_FOLDER}/${NOTEBOOKS_FOLDER}/${page.notebookFolder}/${page.relPath}`
  }
}

export function getDriveStatus(target: DriveTarget): DriveTargetStatus {
  const where = locate(target)
  const linked =
    target.kind === 'task'
      ? store.get(where.scope, ROOT_KEY) !== null
      : store.get(where.scope, where.relPath) !== null
  const file = store.get(where.scope, where.relPath)
  const runtime = states.get(targetKey(target))
  return {
    state: runtime?.state ?? (linked ? 'linked' : 'idle'),
    linked,
    path: where.path,
    url: file ? driveFileUrl(file.driveId) : null,
    error: runtime?.error ?? null
  }
}

function emit(target: DriveTarget): void {
  try {
    notify(target, getDriveStatus(target))
  } catch {
    notify(target, null)
  }
}

async function ensureDrivePermission(interactive: boolean): Promise<void> {
  if (hasDrivePermission()) return
  if (!interactive) throw new Error(NOT_ALLOWED_AUTO_MESSAGE)
  await connectGcal('drive')
  if (!hasDrivePermission()) throw new Error(NOT_ALLOWED_MESSAGE)
}

async function appFolder(sub: string): Promise<string> {
  const root = await ensureFolder(api, store, APP_SCOPE, APP_FOLDER, APP_FOLDER, MY_DRIVE)
  const child = await ensureFolder(api, store, APP_SCOPE, `${APP_FOLDER}/${sub}`, sub, root.id)
  return child.id
}

async function collectTree(dir: string, prefix = ''): Promise<TreeFile[]> {
  const files: TreeFile[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...(await collectTree(full, relPath)))
    } else if (entry.isFile()) {
      const data = await readFile(full)
      files.push({
        relPath,
        data,
        md5: createHash('md5').update(data).digest('hex'),
        mimeType: MIME_BY_EXT[path.extname(entry.name).toLowerCase()] ?? 'application/octet-stream'
      })
    }
  }
  return files
}

async function withTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), 'pamis-drive-'))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function pushTask(taskId: number): Promise<void> {
  const task = requireTask(taskId)
  const names = taskNames(task)
  await withTempDir(async (dir) => {
    await exportTaskToLocal(task, path.join(dir, names.file))
    await syncTree(api, store, {
      scope: taskScope(taskId),
      rootName: names.folder,
      parentId: await appFolder(TASKS_FOLDER),
      files: await collectTree(dir),
      prune: true
    })
  })
}

function notebookFolderName(notebookId: number): string {
  const notebook = getNotebook(notebookDb(), notebookId)
  if (!notebook) throw new Error('Caderno não encontrado.')
  return safeFileName(notebook.name, 'Caderno')
}

async function pushPage(pageId: number): Promise<void> {
  await withTempDir(async (dir) => {
    const located = await exportPageInNotebookTree(pageId, dir)
    await syncTree(api, store, {
      scope: notebookScope(located.notebookId),
      rootName: located.notebookFolder,
      parentId: await appFolder(NOTEBOOKS_FOLDER),
      files: await collectTree(dir),
      prune: false
    })
  })
}

async function executeTarget(target: DriveTarget): Promise<void> {
  const key = targetKey(target)
  states.set(key, { state: 'sending', error: null })
  emit(target)
  try {
    if (target.kind === 'task') await pushTask(target.id)
    else await pushPage(target.id)
    states.delete(key)
    emit(target)
  } catch (error) {
    states.set(key, {
      state: 'error',
      error: error instanceof Error ? error.message : String(error)
    })
    emit(target)
    throw error
  }
}

export async function sendToDrive(
  target: DriveTarget,
  options: { interactive: boolean }
): Promise<DriveTargetStatus> {
  states.set(targetKey(target), { state: 'sending', error: null })
  emit(target)
  try {
    await ensureDrivePermission(options.interactive)
  } catch (error) {
    states.set(targetKey(target), {
      state: 'error',
      error: error instanceof Error ? error.message : String(error)
    })
    emit(target)
    throw error
  }
  await queue.now(targetKey(target), () => executeTarget(target))
  return getDriveStatus(target)
}

export function isTaskLinkedToDrive(taskId: number): boolean {
  return store.get(taskScope(taskId), ROOT_KEY) !== null
}

export function scheduleDriveTaskPush(taskId: number): void {
  if (!isTaskLinkedToDrive(taskId)) return
  const target: DriveTarget = { kind: 'task', id: taskId }
  if (!hasDrivePermission()) {
    states.set(targetKey(target), { state: 'error', error: NOT_ALLOWED_AUTO_MESSAGE })
    emit(target)
    return
  }
  queue.schedule(targetKey(target), async () => {
    if (!isTaskLinkedToDrive(taskId)) return
    await executeTarget(target).catch((error) => {
      console.error(`[drive] falha ao enviar a tarefa ${taskId}:`, error)
      tellSyncError('Google', error instanceof Error ? error.message : String(error))
    })
  })
}

export function flushDrivePushes(): void {
  queue.flush()
}

export async function unlinkTaskFromDrive(taskId: number): Promise<DriveTargetStatus> {
  const target: DriveTarget = { kind: 'task', id: taskId }
  await queue.now(targetKey(target), async () => {
    store.clear(taskScope(taskId))
    states.delete(targetKey(target))
    emit(target)
  })
  return getDriveStatus(target)
}

export async function sendNotebookToDrive(
  notebookId: number,
  options: { interactive: boolean }
): Promise<DriveNotebookResult> {
  await ensureDrivePermission(options.interactive)
  const folder = notebookFolderName(notebookId)
  let result: DriveNotebookResult | null = null
  await queue.now(notebookScope(notebookId), () =>
    withTempDir(async (dir) => {
      const exported = await exportNotebookToDir(notebookId, dir)
      const synced = await syncTree(api, store, {
        scope: notebookScope(notebookId),
        rootName: folder,
        parentId: await appFolder(NOTEBOOKS_FOLDER),
        files: await collectTree(exported.dir),
        prune: true
      })
      result = {
        pages: exported.pages,
        path: `${APP_FOLDER}/${NOTEBOOKS_FOLDER}/${folder}`,
        url: driveFolderUrl(synced.rootId)
      }
    })
  )
  notify({ kind: 'notebook', id: notebookId }, null)
  return result!
}

export async function driveRootUrl(): Promise<string> {
  await ensureDrivePermission(true)
  let url = ''
  await queue.now(APP_SCOPE, async () => {
    const root = await ensureFolder(api, store, APP_SCOPE, APP_FOLDER, APP_FOLDER, MY_DRIVE)
    url = driveFolderUrl(root.id)
  })
  return url
}
