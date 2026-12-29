import { app, dialog, type BrowserWindow, type OpenDialogOptions } from 'electron'
import Database from 'better-sqlite3'
import fs from 'fs'
import { hostname } from 'os'
import path from 'path'
import type { BackupCounts, BackupSnapshot, BackupStatus } from '../shared/types'
import { AUTO_BACKUP_KEEP } from '../shared/appPrefs'
import { backupDatabase, getAppPrefs } from './database'
import {
  ASSET_DIRS,
  CONFIG_FILES,
  DB_FILE,
  MANIFEST_FILE,
  PARTIAL_SUFFIX,
  buildManifest,
  isAutoBackupDue,
  parseManifestCounts,
  parseSnapshotName,
  planAutoPrune,
  snapshotName,
  sortSnapshotNames
} from './backupPlan'
import {
  copyToStaging,
  discardStaging,
  listFiles,
  sha256,
  swapInSnapshot,
  verifySnapshot
} from './backupFiles'

interface BackupConfig {
  folder: string | null
  autoSnapshots: string[]
}

const dataDir = (): string => app.getPath('userData')
const configPath = (): string => path.join(dataDir(), 'backup-config.json')

function readConfig(): BackupConfig {
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf-8')) as Partial<BackupConfig>
    return {
      folder: typeof parsed.folder === 'string' ? parsed.folder : null,
      autoSnapshots: Array.isArray(parsed.autoSnapshots)
        ? parsed.autoSnapshots.filter((name): name is string => typeof name === 'string')
        : []
    }
  } catch {
    return { folder: null, autoSnapshots: [] }
  }
}

function writeConfig(config: BackupConfig): void {
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2), 'utf-8')
}

async function showOpenDialog(
  win: BrowserWindow | null,
  options: OpenDialogOptions
): Promise<string | null> {
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options)
  return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0]
}

function readDbCounts(dbPath: string): BackupCounts {
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  try {
    const integrity = db.pragma('integrity_check', { simple: true })
    if (integrity !== 'ok') throw new Error(`O banco do backup está corrompido: ${integrity}`)
    const count = (table: string): number | null => {
      try {
        return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
      } catch {
        return null
      }
    }
    return {
      tasks: count('tasks'),
      projects: count('projects'),
      timeEntries: count('time_entries')
    }
  } finally {
    db.close()
  }
}

async function totalSize(root: string): Promise<number> {
  let size = 0
  for (const file of await listFiles(root)) {
    size += (await fs.promises.stat(path.join(root, file))).size
  }
  return size
}

async function describeSnapshot(dir: string, counts?: BackupCounts): Promise<BackupSnapshot> {
  const name = path.basename(dir)
  const createdAt = parseSnapshotName(name) ?? (await fs.promises.stat(dir)).mtime
  let resolved = counts
  if (!resolved) {
    try {
      resolved = parseManifestCounts(
        await fs.promises.readFile(path.join(dir, MANIFEST_FILE), 'utf-8')
      )
    } catch {
      resolved = { tasks: null, projects: null, timeEntries: null }
    }
  }
  return {
    name,
    path: dir,
    createdAt: createdAt.toISOString(),
    sizeBytes: await totalSize(dir),
    counts: resolved
  }
}

export async function getBackupStatus(): Promise<BackupStatus> {
  const { folder } = readConfig()
  if (!folder || !fs.existsSync(folder)) return { folder, snapshots: [] }

  const entries = await fs.promises.readdir(folder, { withFileTypes: true })
  const names = sortSnapshotNames(entries.filter((e) => e.isDirectory()).map((e) => e.name))
  const snapshots = await Promise.all(
    names.map((name) => describeSnapshot(path.join(folder, name)))
  )
  return { folder, snapshots }
}

export async function chooseBackupFolder(win: BrowserWindow | null): Promise<BackupStatus | null> {
  const folder = await showOpenDialog(win, {
    title: 'Pasta onde guardar os backups',
    defaultPath: readConfig().folder ?? undefined,
    properties: ['openDirectory', 'createDirectory']
  })
  if (!folder) return null
  const current = readConfig()
  writeConfig({
    folder,
    autoSnapshots: current.folder === folder ? current.autoSnapshots : []
  })
  return getBackupStatus()
}

let running: Promise<BackupSnapshot> | null = null

let locked = false

export function isBackupRunning(): boolean {
  return running !== null
}

export function lockBackups(): void {
  locked = true
}

export function unlockBackups(): void {
  locked = false
}

export function createBackup(): Promise<BackupSnapshot> {
  if (locked) return Promise.reject(new Error('O app está restaurando um backup.'))
  if (running) return Promise.reject(new Error('Um backup já está em andamento. Espere terminar.'))
  running = writeSnapshot().finally(() => {
    running = null
  })
  return running
}

async function listSnapshotNames(folder: string): Promise<string[]> {
  const entries = await fs.promises.readdir(folder, { withFileTypes: true })
  return entries.filter((e) => e.isDirectory()).map((e) => e.name)
}

export async function runAutoBackupIfDue(now = new Date()): Promise<BackupSnapshot | null> {
  if (locked || running || !getAppPrefs().autoBackup) return null
  const { folder } = readConfig()
  if (!folder || !fs.existsSync(folder)) return null
  if (!isAutoBackupDue(await listSnapshotNames(folder), now)) return null

  const snapshot = await createBackup()
  const config = readConfig()
  const plan = planAutoPrune(
    [...config.autoSnapshots, snapshot.name],
    await listSnapshotNames(folder),
    AUTO_BACKUP_KEEP
  )
  for (const name of plan.prune) {
    await fs.promises.rm(path.join(folder, name), { recursive: true, force: true })
  }
  writeConfig({ ...config, autoSnapshots: plan.keep })
  return snapshot
}

async function writeSnapshot(): Promise<BackupSnapshot> {
  const { folder } = readConfig()
  if (!folder) throw new Error('Escolha uma pasta de backup primeiro.')

  const createdAt = new Date()
  const dest = path.join(folder, snapshotName(createdAt))
  const tmp = `${dest}${PARTIAL_SUFFIX}`
  if (fs.existsSync(dest)) throw new Error('Já existe um backup com este horário. Tente de novo.')

  await fs.promises.mkdir(folder, { recursive: true })
  await fs.promises.rm(tmp, { recursive: true, force: true })
  await fs.promises.mkdir(tmp, { mode: 0o700 })

  try {
    const dbCopy = path.join(tmp, DB_FILE)
    await backupDatabase(dbCopy)
    const copy = new Database(dbCopy)
    copy.pragma('journal_mode = DELETE')
    copy.close()
    const counts = readDbCounts(dbCopy)

    for (const dir of ASSET_DIRS) {
      const source = path.join(dataDir(), dir)
      if (fs.existsSync(source)) {
        await fs.promises.cp(source, path.join(tmp, dir), {
          recursive: true,
          preserveTimestamps: true
        })
      }
    }
    for (const file of CONFIG_FILES) {
      const source = path.join(dataDir(), file)
      if (fs.existsSync(source)) await fs.promises.copyFile(source, path.join(tmp, file))
    }

    const hashes = await Promise.all(
      (await listFiles(tmp)).map(async (file) => ({
        file,
        sha256: await sha256(path.join(tmp, file))
      }))
    )
    const manifest = buildManifest({
      createdAt,
      host: hostname(),
      origin: dataDir(),
      counts,
      hashes
    })
    await fs.promises.writeFile(path.join(tmp, MANIFEST_FILE), manifest, 'utf-8')

    await fs.promises.rename(tmp, dest)
    return describeSnapshot(dest, counts)
  } catch (error) {
    await fs.promises.rm(tmp, { recursive: true, force: true })
    throw error
  }
}

export async function chooseSnapshotFolder(win: BrowserWindow | null): Promise<string | null> {
  return showOpenDialog(win, {
    title: 'Escolha a pasta do backup (a que contém ticktask.db)',
    defaultPath: readConfig().folder ?? undefined,
    properties: ['openDirectory']
  })
}

export async function inspectSnapshot(dir: string): Promise<BackupSnapshot> {
  if (!fs.existsSync(path.join(dir, DB_FILE))) {
    throw new Error(`A pasta escolhida não é um backup da Pamis (não tem ${DB_FILE}).`)
  }
  const counts = readDbCounts(path.join(dir, DB_FILE))
  const verified = await verifySnapshot(dir)
  return { ...(await describeSnapshot(dir, counts)), verified }
}

/** Copia o snapshot para a pasta de dados e confere a cópia, com o app ainda aberto. */
export async function stageSnapshot(dir: string): Promise<string> {
  if (!fs.existsSync(path.join(dir, DB_FILE))) {
    throw new Error(`A pasta escolhida não é um backup da Pamis (não tem ${DB_FILE}).`)
  }
  return copyToStaging(dir, dataDir(), (staging) => readDbCounts(path.join(staging, DB_FILE)))
}

export const restoreSnapshot = (staging: string): Promise<string> =>
  swapInSnapshot(dataDir(), staging)

export const discardRestoreStaging = (): Promise<void> => discardStaging(dataDir())
