import type { FileEntry, FilesListResult } from '@shared/filesTypes'

export type FileKind = 'dir' | 'md' | 'mmd' | 'draw' | 'text' | 'bin'
export type FileView = 'fmt' | 'raw' | 'diag' | 'code' | 'draw'

const BINARY_EXT =
  /\.(png|jpe?g|gif|webp|bmp|ico|icns|pdf|zip|gz|tgz|bz2|xz|7z|rar|tar|jar|woff2?|ttf|otf|eot|mp3|mp4|m4a|mov|avi|mkv|wav|ogg|flac|exe|dll|so|dylib|node|bin|o|a|class|pyc|db|sqlite3?|deb|rpm|appimage|iso|dmg)$/i

export function fileKind(entry: Pick<FileEntry, 'path' | 'kind'>): FileKind {
  if (entry.kind === 'dir') return 'dir'
  if (entry.kind !== 'file' || BINARY_EXT.test(entry.path)) return 'bin'
  if (/\.mmd$/i.test(entry.path)) return 'mmd'
  if (/\.excalidraw$/i.test(entry.path)) return 'draw'
  if (/\.(md|markdown)$/i.test(entry.path)) return 'md'
  return 'text'
}

export function defaultView(kind: FileKind, text: string): FileView {
  if (kind === 'mmd') return text.trim() ? 'diag' : 'code'
  if (kind === 'draw') return 'draw'
  return kind === 'md' ? 'fmt' : 'raw'
}

export interface DrawingFile {
  elements: unknown[]
  appState: { viewBackgroundColor?: string }
  files?: Record<string, unknown>
}

export function parseDrawingFile(text: string): DrawingFile | null {
  try {
    const { elements, appState, files } = JSON.parse(text)
    if (!Array.isArray(elements)) return null
    const background = appState?.viewBackgroundColor
    return {
      elements: elements.filter((element) => element && !element.isDeleted),
      appState: typeof background === 'string' ? { viewBackgroundColor: background } : {},
      files: files ?? undefined
    }
  } catch {
    return null
  }
}

export interface FileNode {
  key: string
  isLeaf: boolean
  selectable?: boolean
  children?: FileNode[]
  entry?: FileEntry
  note?: 'denied' | 'truncated'
  pending?: boolean
}

export const PENDING_KEY = '\u0000novo'

function noteNode(parent: string, note: 'denied' | 'truncated'): FileNode {
  return { key: `${parent}/\u0000${note}`, isLeaf: true, selectable: false, note }
}

export function toTreeData(
  dirs: Record<string, FilesListResult | undefined>,
  parent: string,
  pendingIn: string | null
): FileNode[] {
  const list = dirs[parent]
  if (list && !list.ok) return list.reason === 'denied' ? [noteNode(parent, 'denied')] : []
  const nodes: FileNode[] = (list?.entries ?? []).map((entry) => {
    if (entry.kind !== 'dir') return { key: entry.path, isLeaf: true, entry }
    const loaded = dirs[entry.path] !== undefined
    return {
      key: entry.path,
      isLeaf: false,
      entry,
      children: loaded ? toTreeData(dirs, entry.path, pendingIn) : undefined
    }
  })
  if (pendingIn === parent) {
    nodes.unshift({ key: PENDING_KEY, isLeaf: true, selectable: false, pending: true })
  }
  if (list?.truncated) nodes.push(noteNode(parent, 'truncated'))
  return nodes
}

export function isUnder(path: string, base: string): boolean {
  return path === base || path.startsWith(base + '/')
}

export function movePath(path: string, from: string, to: string): string {
  return isUnder(path, from) ? to + path.slice(from.length) : path
}

export function movePaths<T>(
  record: Record<string, T>,
  from: string,
  to: string
): Record<string, T> {
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [movePath(k, from, to), v]))
}

export function dropPaths<T>(record: Record<string, T>, removed: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => !isUnder(k, removed)))
}

export function mermaidErrorLine(error: unknown): number | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const match = /\bline (\d+)/i.exec(message)
  if (match) return Number(match[1])
  const line = (error as { hash?: { loc?: { first_line?: unknown } } } | null)?.hash?.loc
    ?.first_line
  return typeof line === 'number' ? line : null
}

export function errorFirstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  return message.split('\n')[0].trim()
}

export interface FileDraft {
  text: string
  orig: string
  base: number | null
  conflict?: 'changed' | 'deleted'
}

export const DEFAULT_TREE_WIDTH = 280
export const TREE_DIVIDER_WIDTH = 4
const MIN_TREE_WIDTH = 200
const MAX_TREE_WIDTH = 600
const MIN_FILE_WIDTH = 360

export function treeWidth(
  wanted: number,
  paneWidth: number
): { width: number; min: number; max: number } {
  const room = Math.floor(paneWidth - MIN_FILE_WIDTH - TREE_DIVIDER_WIDTH)
  const max = Math.max(MIN_TREE_WIDTH, Math.min(MAX_TREE_WIDTH, room))
  const width = Number.isFinite(wanted) ? Math.round(wanted) : DEFAULT_TREE_WIDTH
  return { width: Math.min(max, Math.max(MIN_TREE_WIDTH, width)), min: MIN_TREE_WIDTH, max }
}
