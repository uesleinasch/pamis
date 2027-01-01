import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { HistoryFile } from '@shared/types'
import { effectiveWorkingDir } from '@shared/workingDir'
import { normalizeDir } from './mcp/workDirMatch'

export const WORK_FILE_LIMITS = { files: 10, path: 300, why: 160 }
const HASHED_FILE_LIMIT = 1024 * 1024

export type FileMark = 'gone' | 'changed'

const leaves = (path: string): boolean =>
  path === '..' || path.startsWith('../') || isAbsolute(path)

/** Caminho relativo à pasta, com `/`; lança se ele não aponta para dentro dela. */
export function pathInside(given: string, root: string | null, home = ''): string {
  const path = normalizeDir(given, home)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) {
    throw new Error('Caminho de arquivo com caractere de controle.')
  }
  if (!root && isAbsolute(path)) {
    throw new Error(
      `A task ou o projeto não tem pasta de trabalho: use um caminho relativo, não "${path}".`
    )
  }
  const inside = root ? relative(root, resolve(root, path)) : join(path)
  if (leaves(inside)) {
    throw new Error(
      `"${path}" fica fora da pasta de trabalho${root ? ` (${root})` : ''}. Use só arquivos de dentro dela.`
    )
  }
  if (inside === '' || inside === '.') {
    throw new Error(`"${path}" é a própria pasta de trabalho, não um arquivo.`)
  }
  return inside
}

/** O mesmo hash de `git hash-object`, sem os filtros do repositório. */
export function blobHash(content: Buffer): string {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex')
}

export function fileVersion(root: string, path: string): string | undefined {
  try {
    const full = join(root, path)
    const info = lstatSync(full)
    if (!info.isFile() || info.size > HASHED_FILE_LIMIT) return undefined
    if (leaves(relative(realpathSync(root), realpathSync(full)))) return undefined
    return blobHash(readFileSync(full))
  } catch {
    return undefined
  }
}

const isDirectory = (dir: string): boolean =>
  statSync(dir, { throwIfNoEntry: false })?.isDirectory() ?? false

interface FolderOwner {
  worktree_dir?: string | null
  working_dir?: string | null
  project_working_dir?: string | null
}

/** O worktree da task ou, sem ele no disco, a pasta de trabalho efetiva. */
export function workFolder(task: FolderOwner): string | null {
  const dirs = [task.worktree_dir, effectiveWorkingDir(task).dir]
    .filter((dir): dir is string => Boolean(dir))
    .map((dir) => normalizeDir(dir, homedir()))
  return dirs.find(isDirectory) ?? dirs[0] ?? null
}

export function realPath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A pasta comum do git (a mesma em todo worktree do repositório), só lendo arquivos; `null` sem `.git` em `top`. */
function gitCommonDir(top: string): string | null {
  const dotGit = join(top, '.git')
  const info = statSync(dotGit, { throwIfNoEntry: false })
  if (!info) return null
  if (info.isDirectory()) return realPath(dotGit)
  const [, given] = /^gitdir: (.+)$/m.exec(readFileSync(dotGit, 'utf-8')) ?? []
  if (!given) return null
  const gitDir = resolve(top, given.trim())
  try {
    return realPath(resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf-8').trim()))
  } catch {
    return realPath(gitDir)
  }
}

function repoTop(from: string): string | null {
  for (let dir = from; ; dir = dirname(dir)) {
    if (statSync(join(dir, '.git'), { throwIfNoEntry: false })) return dir
    if (dir === dirname(dir)) return null
  }
}

/**
 * O lugar de `root` no worktree do mesmo repositório que fica dentro dela e contém `path`. Submódulo e outro
 * repositório dão `null`: neles, o mesmo caminho relativo é outro arquivo.
 */
export function nestedWorktree(root: string, path: string): string | null {
  if (!path.startsWith(`${root}/`)) return null
  try {
    const top = repoTop(dirname(path))
    if (!top?.startsWith(`${root}/`)) return null
    const main = repoTop(root)
    if (!main || gitCommonDir(top) !== gitCommonDir(main)) return null
    return join(top, relative(main, root))
  } catch {
    return null
  }
}

export function filesToSave(
  task: FolderOwner,
  files: Array<{ path: string; why?: string }> = []
): HistoryFile[] {
  const root = workFolder(task)
  // O agente numa pasta aberta por link simbólico manda o caminho real.
  const real = root && realPath(root)
  const saved = new Map<string, HistoryFile>()
  for (const file of files) {
    if (!file.path.trim()) continue
    const path = pathInside(
      file.path,
      real && file.path.trim().startsWith(`${real}/`) ? real : root,
      homedir()
    )
    if (saved.has(path)) continue
    const why = file.why?.replace(/\s+/g, ' ').trim()
    const version = root ? fileVersion(root, path) : undefined
    saved.set(path, { path, ...(why && { why }), ...(version && { version }) })
  }
  return [...saved.values()]
}

/** `null` quando a pasta não está no disco ou não dá para olhar. */
export type FileNow = { exists: boolean; version?: string } | null

export function fileNow(root: string | null, path: string): FileNow {
  try {
    if (!root || !isDirectory(root)) return null
    lstatSync(join(root, path))
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? { exists: false } : null
  }
  return { exists: true, version: fileVersion(root, path) }
}

/** Regrava a versão dos arquivos e tira os que sumiram; sem a pasta no disco, ficam como estão. */
export function refreshFiles(root: string | null, files: HistoryFile[]): HistoryFile[] {
  return files.flatMap((file) => {
    const now = fileNow(root, file.path)
    if (!now) return [file]
    if (!now.exists) return []
    return [
      {
        path: file.path,
        ...(file.why && { why: file.why }),
        ...(now.version && { version: now.version })
      }
    ]
  })
}

export function fileMark(root: string | null, file: HistoryFile): FileMark | undefined {
  if (!root || !isDirectory(root)) return undefined
  try {
    lstatSync(join(root, file.path))
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : undefined
  }
  return file.version && fileVersion(root, file.path) !== file.version ? 'changed' : undefined
}
