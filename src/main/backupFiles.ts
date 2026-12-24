import { createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import {
  MANIFEST_FILE,
  RESTORE_REPLACED_ITEMS,
  RESTORE_STAGING,
  SNAPSHOT_ITEMS,
  manifestProblem,
  parseManifestHashes,
  planPreRestorePrune,
  preRestoreName
} from './backupPlan'

export async function listFiles(root: string, relative = ''): Promise<string[]> {
  const entries = await fs.promises.readdir(path.join(root, relative), { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const child = relative ? `${relative}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...(await listFiles(root, child)))
    else if (entry.isFile()) files.push(child)
  }
  return files
}

export async function sha256(file: string): Promise<string> {
  return createHash('sha256')
    .update(await fs.promises.readFile(file))
    .digest('hex')
}

/** false quando o snapshot não tem MANIFEST.txt; com ele, recusa arquivo faltando ou diferente. */
export async function verifySnapshot(dir: string): Promise<boolean> {
  const manifest = path.join(dir, MANIFEST_FILE)
  if (!(await fs.promises.lstat(manifest).catch(() => null))) return false
  let text: string
  try {
    text = await fs.promises.readFile(manifest, 'utf-8')
  } catch {
    throw new Error(`Não consegui ler o ${MANIFEST_FILE} do backup.`)
  }
  const hashes = parseManifestHashes(text)
  if (!hashes) throw new Error(`O ${MANIFEST_FILE} do backup está ilegível.`)

  const missing: string[] = []
  const changed: string[] = []
  for (const { file, sha256: expected } of hashes) {
    const full = path.join(dir, file)
    const stat = await fs.promises.lstat(full).catch(() => null)
    if (!stat?.isFile()) missing.push(file)
    else if ((await sha256(full)) !== expected) changed.push(file)
  }
  const problem = manifestProblem(missing, changed)
  if (problem) throw new Error(problem)
  return true
}

/** Copia o snapshot para dentro da pasta de dados, onde a troca vira só renomear. */
export async function copyToStaging(
  dir: string,
  dataDir: string,
  check: (staging: string) => void = () => undefined
): Promise<string> {
  const staging = path.join(dataDir, RESTORE_STAGING)
  await fs.promises.rm(staging, { recursive: true, force: true })
  try {
    await fs.promises.mkdir(staging, { mode: 0o700 })
    for (const item of [...SNAPSHOT_ITEMS, MANIFEST_FILE]) {
      const source = path.join(dir, item)
      if (fs.existsSync(source)) {
        await fs.promises.cp(source, path.join(staging, item), {
          recursive: true,
          preserveTimestamps: true
        })
      }
    }
    check(staging)
    await verifySnapshot(staging)
    return staging
  } catch (error) {
    await fs.promises.rm(staging, { recursive: true, force: true })
    throw error
  }
}

export async function discardStaging(dataDir: string): Promise<void> {
  await fs.promises.rm(path.join(dataDir, RESTORE_STAGING), { recursive: true, force: true })
}

/**
 * Só pode rodar com o banco fechado. Cada item atual vai para pre-restore-<carimbo> e o do
 * staging entra no lugar logo em seguida; se algo falhar, tudo volta como estava.
 */
export async function swapInSnapshot(
  dataDir: string,
  staging: string,
  now = new Date()
): Promise<string> {
  const safety = path.join(dataDir, preRestoreName(now))
  const moved: string[] = []
  const placed: string[] = []

  try {
    for (const item of RESTORE_REPLACED_ITEMS) {
      const current = path.join(dataDir, item)
      if (fs.existsSync(current)) {
        await fs.promises.mkdir(safety, { recursive: true })
        await fs.promises.rename(current, path.join(safety, item))
        moved.push(item)
      }
      const staged = path.join(staging, item)
      if (fs.existsSync(staged)) {
        await fs.promises.rename(staged, current)
        placed.push(item)
      }
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    try {
      for (const item of placed) {
        await fs.promises.rm(path.join(dataDir, item), { recursive: true, force: true })
      }
      for (const item of moved) {
        await fs.promises.rename(path.join(safety, item), path.join(dataDir, item))
      }
      await fs.promises.rmdir(safety).catch(() => undefined)
    } catch (undoError) {
      throw new Error(`${reason}\n\nOs dados anteriores ficaram em ${safety}.`, {
        cause: undoError
      })
    }
    throw new Error(`${reason}\n\nOs dados anteriores foram mantidos.`, { cause: error })
  }

  try {
    await fs.promises.rm(staging, { recursive: true, force: true })
    for (const name of planPreRestorePrune(await fs.promises.readdir(dataDir))) {
      await fs.promises.rm(path.join(dataDir, name), { recursive: true, force: true })
    }
  } catch (error) {
    console.error('[backup] falha ao limpar depois de restaurar:', error)
  }
  return safety
}
