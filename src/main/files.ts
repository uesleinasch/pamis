import { constants, type Stats } from 'node:fs'
import {
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  unlink
} from 'node:fs/promises'
import { join, posix } from 'node:path'
import {
  FILES_COUNT_LIMIT,
  FILES_MAX_BYTES,
  FILES_MAX_ENTRIES,
  entryNameError,
  isMermaidPath,
  type FileEntry,
  type FileEntryKind,
  type FileReadResult,
  type FilesCountResult,
  type FilesCreateRequest,
  type FilesCreateResult,
  type FilesFailure,
  type FilesListResult,
  type FilesOpResult,
  type FilesRenameRequest,
  type FilesWriteRequest,
  type FilesWriteResult
} from '@shared/filesTypes'
import { countText, safeRepoPath } from './gitParse'

export interface Inside {
  root: string
  abs: string
  rel: string
}

const INVALID: FilesFailure = { ok: false, reason: 'invalid-name' }
const MISSING: FilesFailure = { ok: false, reason: 'missing' }
const collator = new Intl.Collator('pt-BR', { numeric: true })

function code(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code
}

function fsFailure(error: unknown): FilesFailure {
  switch (code(error)) {
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return { ok: false, reason: 'denied' }
    case 'ENOENT':
    case 'ENOTDIR':
      return MISSING
    case 'EEXIST':
    case 'ENOTEMPTY':
      return { ok: false, reason: 'exists' }
    default:
      return {
        ok: false,
        reason: 'error',
        message: error instanceof Error ? error.message : String(error)
      }
  }
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch (error) {
    if (code(error) === 'ENOENT') return null
    throw error
  }
}

async function openRoot(dir: string | null): Promise<string | FilesFailure> {
  if (!dir) return { ok: false, reason: 'no-dir' }
  try {
    if (!(await stat(dir)).isDirectory()) return { ok: false, reason: 'dir-missing', message: dir }
    return await realpath(dir)
  } catch (error) {
    const missing = code(error) === 'ENOENT' || code(error) === 'ENOTDIR'
    return missing ? { ok: false, reason: 'dir-missing', message: dir } : fsFailure(error)
  }
}

export async function resolveInside(
  dir: string | null,
  path: string
): Promise<Inside | FilesFailure> {
  const root = await openRoot(dir)
  if (typeof root !== 'string') return root
  if (path === '') return { root, abs: root, rel: '' }
  const rel = safeRepoPath(path.replace(/\/+$/, ''))
  if (!rel) return INVALID
  const parent = posix.dirname(rel)
  const expected = parent === '.' ? root : join(root, parent)
  try {
    if ((await realpath(expected)) !== expected) {
      return { ok: false, reason: 'error', message: 'O caminho passa por um link simbólico.' }
    }
  } catch (error) {
    return fsFailure(error)
  }
  return { root, abs: join(root, rel), rel }
}

function entryKind(entry: {
  isDirectory: () => boolean
  isSymbolicLink: () => boolean
  isFile: () => boolean
}): FileEntryKind {
  if (entry.isSymbolicLink()) return 'link'
  if (entry.isDirectory()) return 'dir'
  return entry.isFile() ? 'file' : 'other'
}

export async function listDir(
  dir: string | null,
  path: string,
  max = FILES_MAX_ENTRIES
): Promise<FilesListResult> {
  const at = await resolveInside(dir, path)
  if ('ok' in at) return at
  try {
    if (at.rel && !(await lstat(at.abs)).isDirectory()) return MISSING
    const dirents = await readdir(at.abs, { withFileTypes: true })
    const entries: FileEntry[] = dirents
      .filter((d) => d.name.toLowerCase() !== '.git')
      .map((d) => ({
        name: d.name,
        path: at.rel ? `${at.rel}/${d.name}` : d.name,
        kind: entryKind(d)
      }))
      .sort(
        (a, b) =>
          Number(b.kind === 'dir') - Number(a.kind === 'dir') || collator.compare(a.name, b.name)
      )
    return { ok: true, entries: entries.slice(0, max), truncated: entries.length > max }
  } catch (error) {
    return fsFailure(error)
  }
}

export async function readFileText(dir: string | null, path: string): Promise<FileReadResult> {
  const at = await resolveInside(dir, path)
  if ('ok' in at) return at
  if (!at.rel) return MISSING
  try {
    const info = await lstat(at.abs)
    if (info.isSymbolicLink()) return { ok: true, kind: 'link', target: await readlink(at.abs) }
    if (info.isDirectory()) return MISSING
    const handle = await open(
      at.abs,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const opened = await handle.stat()
      if (!opened.isFile()) return { ok: true, kind: 'binary' }
      if (opened.size > FILES_MAX_BYTES) return { ok: true, kind: 'too-big' }
      const bytes = await handle.readFile()
      if (bytes.length > FILES_MAX_BYTES) return { ok: true, kind: 'too-big' }
      if (countText(bytes).binary) return { ok: true, kind: 'binary' }
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        return { ok: true, kind: 'text', text, mtimeMs: opened.mtimeMs }
      } catch {
        return { ok: true, kind: 'binary' }
      }
    } finally {
      await handle.close()
    }
  } catch (error) {
    return fsFailure(error)
  }
}

export async function writeMermaid(
  dir: string | null,
  request: FilesWriteRequest
): Promise<FilesWriteResult> {
  if (!isMermaidPath(request.path)) return { ok: false, reason: 'read-only' }
  const bytes = Buffer.from(request.text, 'utf8')
  if (bytes.length > FILES_MAX_BYTES) return { ok: false, reason: 'too-big' }
  const at = await resolveInside(dir, request.path)
  if ('ok' in at) return at
  try {
    const current = await lstatOrNull(at.abs)
    if (current && !current.isFile()) return { ok: false, reason: 'read-only' }
    if (request.base !== null) {
      if (!current) return MISSING
      if (current.mtimeMs !== request.base) return { ok: false, reason: 'changed' }
    }
    const handle = await open(
      at.abs,
      constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
      0o666
    )
    try {
      await handle.writeFile(bytes)
      return { ok: true, mtimeMs: (await handle.stat()).mtimeMs }
    } finally {
      await handle.close()
    }
  } catch (error) {
    return fsFailure(error)
  }
}

export async function createEntry(
  dir: string | null,
  request: FilesCreateRequest
): Promise<FilesCreateResult> {
  if (entryNameError(request.name)) return INVALID
  const at = await resolveInside(
    dir,
    request.parent ? `${request.parent}/${request.name}` : request.name
  )
  if ('ok' in at) return at
  try {
    if (request.kind === 'dir') await mkdir(at.abs)
    else await (await open(at.abs, 'wx')).close()
    return { ok: true, path: at.rel }
  } catch (error) {
    return fsFailure(error)
  }
}

export async function renameEntry(
  dir: string | null,
  request: FilesRenameRequest
): Promise<FilesCreateResult> {
  if (entryNameError(request.name)) return INVALID
  const from = await resolveInside(dir, request.path)
  if ('ok' in from) return from
  if (!from.rel) return INVALID
  const parent = posix.dirname(from.rel)
  const to = await resolveInside(dir, parent === '.' ? request.name : `${parent}/${request.name}`)
  if ('ok' in to) return to
  if (to.rel === from.rel) return { ok: true, path: to.rel }
  try {
    if (!(await lstatOrNull(from.abs))) return MISSING
    if (await lstatOrNull(to.abs)) return { ok: false, reason: 'exists' }
    await rename(from.abs, to.abs)
    return { ok: true, path: to.rel }
  } catch (error) {
    return fsFailure(error)
  }
}

export async function countInside(
  dir: string | null,
  path: string,
  limit = FILES_COUNT_LIMIT
): Promise<FilesCountResult> {
  const at = await resolveInside(dir, path)
  if ('ok' in at) return at
  let count = 0
  const walk = async (abs: string): Promise<void> => {
    let dirents
    try {
      dirents = await readdir(abs, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of dirents) {
      if (count > limit) return
      count++
      if (entry.isDirectory()) await walk(join(abs, entry.name))
    }
  }
  try {
    if ((await lstat(at.abs)).isDirectory()) await walk(at.abs)
  } catch (error) {
    return fsFailure(error)
  }
  return { ok: true, count: Math.min(count, limit), more: count > limit }
}

export async function deleteEntry(dir: string | null, path: string): Promise<FilesOpResult> {
  const at = await resolveInside(dir, path)
  if ('ok' in at) return at
  if (!at.rel) return INVALID
  try {
    if ((await lstat(at.abs)).isDirectory()) await rm(at.abs, { recursive: true })
    else await unlink(at.abs)
    return { ok: true }
  } catch (error) {
    return fsFailure(error)
  }
}
