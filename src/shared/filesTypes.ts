export const FILES_MAX_ENTRIES = 2000
export const FILES_MAX_BYTES = 1024 * 1024
export const FILES_COUNT_LIMIT = 5000

export type FileEntryKind = 'dir' | 'file' | 'link' | 'other'

export interface FileEntry {
  name: string
  path: string
  kind: FileEntryKind
}

export type FilesFailureReason =
  | 'no-dir'
  | 'dir-missing'
  | 'denied'
  | 'missing'
  | 'exists'
  | 'invalid-name'
  | 'changed'
  | 'too-big'
  | 'read-only'
  | 'error'

export interface FilesFailure {
  ok: false
  reason: FilesFailureReason
  message?: string
}

export type FilesListResult = { ok: true; entries: FileEntry[]; truncated: boolean } | FilesFailure

export type FileReadResult =
  | { ok: true; kind: 'text'; text: string; mtimeMs: number }
  | { ok: true; kind: 'link'; target: string }
  | { ok: true; kind: 'too-big' | 'binary' }
  | FilesFailure

export type FilesWriteResult = { ok: true; mtimeMs: number } | FilesFailure
export type FilesCreateResult = { ok: true; path: string } | FilesFailure
export type FilesCountResult = { ok: true; count: number; more: boolean } | FilesFailure
export type FilesOpResult = { ok: true } | FilesFailure

export interface FilesWriteRequest {
  path: string
  text: string
  base: number | null
}

export interface FilesCreateRequest {
  parent: string
  name: string
  kind: 'file' | 'dir'
}

export interface FilesRenameRequest {
  path: string
  name: string
}

export type EntryNameError = 'slash' | 'reserved'

export function entryNameError(name: string): EntryNameError | null {
  if (name.includes('/')) return 'slash'
  if (
    !name ||
    name.includes('\0') ||
    name === '.' ||
    name === '..' ||
    name.toLowerCase() === '.git' ||
    new TextEncoder().encode(name).length > 255
  )
    return 'reserved'
  return null
}

export function isMermaidPath(path: string): boolean {
  return /\.mmd$/i.test(path)
}
