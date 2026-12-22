import type { BackupCounts } from '../shared/types'

// O layout do snapshot e o MANIFEST.txt são lidos também por scripts/ticktask-backup.sh:
// mudar nomes ou rótulos aqui exige mudar lá.
export const DB_FILE = 'ticktask.db'
export const ASSET_DIRS = ['notes-assets', 'drawings']
export const CONFIG_FILES = ['notion-config.json', 'mcp-config.json']
export const MANIFEST_FILE = 'MANIFEST.txt'
export const PARTIAL_SUFFIX = '.partial'
export const RESTORE_STAGING = 'restore-staging'
export const PRE_RESTORE_KEEP = 3

export const SNAPSHOT_ITEMS = [DB_FILE, ...ASSET_DIRS, ...CONFIG_FILES]
// O -wal e o -shm saem antes do banco: um WAL antigo ao lado do banco restaurado o corromperia.
export const RESTORE_REPLACED_ITEMS = [
  `${DB_FILE}-wal`,
  `${DB_FILE}-shm`,
  DB_FILE,
  ...ASSET_DIRS,
  ...CONFIG_FILES
]

const SNAPSHOT_NAME = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})$/

const pad = (value: number): string => String(value).padStart(2, '0')

export function snapshotName(date: Date): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${day}_${time}`
}

export function parseSnapshotName(name: string): Date | null {
  const match = SNAPSHOT_NAME.exec(name)
  if (!match) return null
  const [year, month, day, hours, minutes, seconds] = match.slice(1).map(Number)
  const date = new Date(year, month - 1, day, hours, minutes, seconds)
  return Number.isNaN(date.getTime()) ? null : date
}

export function sortSnapshotNames(names: string[]): string[] {
  return names.filter((name) => parseSnapshotName(name) !== null).sort((a, b) => b.localeCompare(a))
}

export function isAutoBackupDue(names: string[], now: Date): boolean {
  const today = snapshotName(now).slice(0, 10)
  return !names.some((name) => parseSnapshotName(name) !== null && name.startsWith(today))
}

export function planAutoPrune(
  autoNames: string[],
  existing: string[],
  keep: number
): { keep: string[]; prune: string[] } {
  const present = new Set(existing)
  const sorted = sortSnapshotNames(autoNames.filter((name) => present.has(name)))
  return { keep: sorted.slice(0, keep), prune: sorted.slice(keep) }
}

const PRE_RESTORE_PREFIX = 'pre-restore-'

export function preRestoreName(date: Date): string {
  return `${PRE_RESTORE_PREFIX}${snapshotName(date)}`
}

export function planPreRestorePrune(names: string[], keep = PRE_RESTORE_KEEP): string[] {
  const stamps = names
    .filter((name) => name.startsWith(PRE_RESTORE_PREFIX))
    .map((name) => name.slice(PRE_RESTORE_PREFIX.length))
  return sortSnapshotNames(stamps)
    .slice(keep)
    .map((stamp) => `${PRE_RESTORE_PREFIX}${stamp}`)
}

export interface ManifestInput {
  createdAt: Date
  host: string
  origin: string
  counts: BackupCounts
  hashes: { file: string; sha256: string }[]
}

const show = (value: number | null): string => (value === null ? '?' : String(value))

export function buildManifest(input: ManifestInput): string {
  const lines = [
    `data:            ${input.createdAt.toISOString()}`,
    `máquina:         ${input.host}`,
    `origem:          ${input.origin}`,
    `tasks:           ${show(input.counts.tasks)}`,
    `projetos:        ${show(input.counts.projects)}`,
    `entradas tempo:  ${show(input.counts.timeEntries)}`,
    '',
    'sha256:',
    ...[...input.hashes]
      .sort((a, b) => a.file.localeCompare(b.file))
      .map(({ file, sha256 }) => `${sha256}  ./${file}`)
  ]
  return `${lines.join('\n')}\n`
}

export function parseManifestCounts(text: string): BackupCounts {
  const read = (label: string): number | null => {
    const match = new RegExp(`^${label}:\\s+(\\d+)\\s*$`, 'm').exec(text)
    return match ? Number(match[1]) : null
  }
  return { tasks: read('tasks'), projects: read('projetos'), timeEntries: read('entradas tempo') }
}

export interface ManifestHash {
  file: string
  sha256: string
}

const HASH_LINE = /^([0-9a-f]{64}) [ *](?:\.\/)?(.+)$/

/** As linhas `sha256:` do MANIFEST; null se ele não tiver a seção ou citar caminho fora do snapshot. */
export function parseManifestHashes(text: string): ManifestHash[] | null {
  const lines = text.split('\n')
  const start = lines.indexOf('sha256:')
  if (start < 0) return null
  const hashes: ManifestHash[] = []
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue
    const match = HASH_LINE.exec(line)
    if (!match) return null
    const file = match[2]
    if (file.startsWith('/') || file.split('/').includes('..')) return null
    hashes.push({ file, sha256: match[1] })
  }
  return hashes
}

const listSome = (files: string[]): string =>
  files.length > 3 ? `${files.slice(0, 3).join(', ')} e mais ${files.length - 3}` : files.join(', ')

export function manifestProblem(missing: string[], changed: string[]): string | null {
  const problems: string[] = []
  if (missing.length) problems.push(`faltam ${missing.length} arquivo(s): ${listSome(missing)}`)
  if (changed.length) {
    problems.push(
      `${changed.length} arquivo(s) diferente(s) do ${MANIFEST_FILE}: ${listSome(changed)}`
    )
  }
  return problems.length
    ? `O backup está incompleto ou foi alterado (${problems.join('; ')}). Nada foi restaurado.`
    : null
}
