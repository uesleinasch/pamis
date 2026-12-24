import type { DriveApi } from './googleDriveApi'
import type { DriveFileRow } from './driveFileQueries'

export interface DriveStore {
  list: (scope: string) => Map<string, DriveFileRow>
  get: (scope: string, relPath: string) => DriveFileRow | null
  upsert: (scope: string, relPath: string, driveId: string, md5: string | null) => void
  remove: (scope: string, relPaths: string[]) => void
  clear: (scope: string) => void
}

export interface TreeFile {
  relPath: string
  mimeType: string
  data: Uint8Array
  md5: string
}

export interface SyncTreeInput {
  scope: string
  rootName: string
  parentId: string
  files: TreeFile[]
  prune: boolean
}

export interface SyncTreeResult {
  rootId: string
  fileIds: Record<string, string>
  uploaded: number
}

export const ROOT_KEY = ''

export function folderKeys(relPaths: string[]): string[] {
  const keys = new Set<string>()
  for (const relPath of relPaths) {
    const parts = relPath.split('/')
    for (let i = 1; i < parts.length; i++) keys.add(`${parts.slice(0, i).join('/')}/`)
  }
  return [...keys].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
}

function parentKey(relPath: string): string {
  const trimmed = relPath.endsWith('/') ? relPath.slice(0, -1) : relPath
  const index = trimmed.lastIndexOf('/')
  return index < 0 ? ROOT_KEY : `${trimmed.slice(0, index)}/`
}

function baseName(relPath: string): string {
  const trimmed = relPath.endsWith('/') ? relPath.slice(0, -1) : relPath
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * Garante a pasta `key` do escopo dentro de `parentId`. Recriar uma pasta invalida tudo que estava
 * dentro dela: as linhas filhas saem do store e serão reenviadas.
 */
export async function ensureFolder(
  api: DriveApi,
  store: DriveStore,
  scope: string,
  key: string,
  name: string,
  parentId: string
): Promise<{ id: string; recreated: boolean }> {
  const stored = store.get(scope, key)
  if (stored) {
    const file = await api.getFile(stored.driveId)
    if (file && !file.trashed) {
      if (file.name !== undefined && file.name !== name) await api.rename(file.id, name)
      return { id: file.id, recreated: false }
    }
  }
  const created = await api.createFolder(name, parentId)
  if (stored) {
    const stale = [...store.list(scope).keys()].filter((k) =>
      key === ROOT_KEY ? k !== ROOT_KEY : k !== key && k.startsWith(key)
    )
    store.remove(scope, stale)
  }
  store.upsert(scope, key, created.id, null)
  return { id: created.id, recreated: true }
}

async function uploadFile(
  api: DriveApi,
  store: DriveStore,
  scope: string,
  file: TreeFile,
  folderId: string
): Promise<{ id: string; uploaded: boolean }> {
  const stored = store.get(scope, file.relPath)
  let gone = false
  if (stored && stored.md5 === file.md5) {
    if (!file.relPath.endsWith('.md')) return { id: stored.driveId, uploaded: false }
    const current = await api.getFile(stored.driveId)
    if (current && !current.trashed) return { id: stored.driveId, uploaded: false }
    gone = true
  }
  if (stored && !gone) {
    const updated = await api.uploadUpdate(stored.driveId, file.mimeType, file.data)
    if (updated && !updated.trashed) {
      store.upsert(scope, file.relPath, updated.id, file.md5)
      return { id: updated.id, uploaded: true }
    }
  }
  const created = await api.uploadNew(baseName(file.relPath), folderId, file.mimeType, file.data)
  store.upsert(scope, file.relPath, created.id, file.md5)
  return { id: created.id, uploaded: true }
}

export async function syncTree(
  api: DriveApi,
  store: DriveStore,
  input: SyncTreeInput
): Promise<SyncTreeResult> {
  const { scope } = input
  const root = await ensureFolder(api, store, scope, ROOT_KEY, input.rootName, input.parentId)
  const folderIds = new Map<string, string>([[ROOT_KEY, root.id]])

  const folders = folderKeys(input.files.map((f) => f.relPath))
  for (const key of folders) {
    const folder = await ensureFolder(
      api,
      store,
      scope,
      key,
      baseName(key),
      folderIds.get(parentKey(key))!
    )
    folderIds.set(key, folder.id)
  }

  const fileIds: Record<string, string> = {}
  let uploaded = 0
  for (const file of input.files) {
    const result = await uploadFile(
      api,
      store,
      scope,
      file,
      folderIds.get(parentKey(file.relPath))!
    )
    fileIds[file.relPath] = result.id
    if (result.uploaded) uploaded++
  }

  if (input.prune) {
    const keep = new Set([ROOT_KEY, ...folders, ...input.files.map((f) => f.relPath)])
    const stale = [...store.list(scope).entries()].filter(([key]) => !keep.has(key))
    const staleKeys = stale.map(([key]) => key)
    const coveredByFolder = (key: string): boolean =>
      staleKeys.some((other) => other !== key && other.endsWith('/') && key.startsWith(other))
    for (const [key, row] of stale) {
      if (!coveredByFolder(key)) await api.trash(row.driveId)
    }
    store.remove(scope, staleKeys)
  }

  return { rootId: root.id, fileIds, uploaded }
}
