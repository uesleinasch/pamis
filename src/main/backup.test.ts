import fs from 'fs'
import os from 'os'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ dataDir: '', autoBackup: true }))

vi.mock('electron', () => ({
  app: { getPath: () => h.dataDir },
  dialog: { showOpenDialog: vi.fn() }
}))

// better-sqlite3 é compilado para o Electron; o node:sqlite faz o mesmo papel com o mesmo SQLite.
vi.mock('better-sqlite3', () => ({
  default: class {
    private raw: DatabaseSync
    constructor(file: string, options: { readonly?: boolean; fileMustExist?: boolean } = {}) {
      if (options.fileMustExist && !fs.existsSync(file)) throw new Error(`não existe: ${file}`)
      this.raw = new DatabaseSync(file, { readOnly: Boolean(options.readonly) })
    }
    pragma(source: string, options: { simple?: boolean } = {}): unknown {
      const rows = this.raw.prepare(`PRAGMA ${source}`).all()
      return options.simple ? Object.values(rows[0] ?? {})[0] : rows
    }
    prepare(sql: string): ReturnType<DatabaseSync['prepare']> {
      return this.raw.prepare(sql)
    }
    close(): void {
      this.raw.close()
    }
  }
}))

vi.mock('./database', () => ({
  backupDatabase: async (dest: string) => {
    const db = new DatabaseSync(path.join(h.dataDir, 'ticktask.db'))
    db.exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`)
    db.close()
  },
  getAppPrefs: () => ({ autoBackup: h.autoBackup })
}))

const {
  createBackup,
  getBackupStatus,
  inspectSnapshot,
  lockBackups,
  restoreSnapshot,
  runAutoBackupIfDue,
  stageSnapshot,
  unlockBackups
} = await import('./backup')
const { snapshotName } = await import('./backupPlan')

let root = ''
let backups = ''

function seedData(tasks: string[]): void {
  fs.rmSync(path.join(h.dataDir, 'ticktask.db'), { force: true })
  const db = new DatabaseSync(path.join(h.dataDir, 'ticktask.db'))
  db.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE time_entries (id INTEGER PRIMARY KEY, task_id INTEGER);
  `)
  for (const name of tasks) db.prepare('INSERT INTO tasks (name) VALUES (?)').run(name)
  db.prepare('INSERT INTO projects (name) VALUES (?)').run('Casa')
  db.close()
}

const taskNames = (file: string): string[] => {
  const db = new DatabaseSync(file, { readOnly: true })
  const rows = db.prepare('SELECT name FROM tasks ORDER BY id').all() as { name: string }[]
  db.close()
  return rows.map((row) => row.name)
}

const writeConfig = (config: object): void =>
  fs.writeFileSync(path.join(h.dataDir, 'backup-config.json'), JSON.stringify(config))
const readConfig = (): { folder: string; autoSnapshots: string[] } =>
  JSON.parse(fs.readFileSync(path.join(h.dataDir, 'backup-config.json'), 'utf-8'))

function fakeSnapshot(name: string): void {
  fs.mkdirSync(path.join(backups, name), { recursive: true })
  fs.writeFileSync(path.join(backups, name, 'ticktask.db'), '')
}

const daysAgo = (now: Date, days: number): string =>
  snapshotName(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 3, 0, 0))

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'pamis-backup-'))
  h.dataDir = path.join(root, 'dados')
  backups = path.join(root, 'backups')
  fs.mkdirSync(h.dataDir)
  h.autoBackup = true
  seedData(['Comprar pão', 'Revisar PR'])
  fs.mkdirSync(path.join(h.dataDir, 'notes-assets'))
  fs.writeFileSync(path.join(h.dataDir, 'notes-assets', 'foto.png'), 'imagem')
  fs.writeFileSync(path.join(h.dataDir, 'mcp-config.json'), '{"port":39237}')
  writeConfig({ folder: backups })
})

afterEach(() => {
  unlockBackups()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('createBackup', () => {
  it('sem pasta escolhida (ou com config ilegível) recusa e não cria nada', async () => {
    fs.writeFileSync(path.join(h.dataDir, 'backup-config.json'), '{ quebrado')
    await expect(createBackup()).rejects.toThrow('Escolha uma pasta de backup primeiro.')
    expect(fs.existsSync(backups)).toBe(false)
  })

  it('grava banco, imagens, configs e MANIFEST com as contagens; a lista lê do MANIFEST', async () => {
    const snapshot = await createBackup()
    const dir = path.join(backups, snapshot.name)

    expect(snapshot.counts).toEqual({ tasks: 2, projects: 1, timeEntries: 0 })
    expect(taskNames(path.join(dir, 'ticktask.db'))).toEqual(['Comprar pão', 'Revisar PR'])
    expect(fs.readFileSync(path.join(dir, 'notes-assets', 'foto.png'), 'utf-8')).toBe('imagem')
    expect(fs.existsSync(path.join(dir, 'mcp-config.json'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'notion-config.json'))).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'MANIFEST.txt'), 'utf-8')).toMatch(/^tasks:\s+2$/m)

    fs.mkdirSync(path.join(backups, '2020-01-01_080000'))
    const status = await getBackupStatus()
    expect(status.folder).toBe(backups)
    expect(status.snapshots.map((s) => s.name)).toEqual([snapshot.name, '2020-01-01_080000'])
    expect(status.snapshots[0].counts).toEqual(snapshot.counts)
    expect(status.snapshots[1].counts).toEqual({ tasks: null, projects: null, timeEntries: null })
  })

  it('não roda dois ao mesmo tempo nem durante uma restauração', async () => {
    const first = createBackup()
    await expect(createBackup()).rejects.toThrow('Um backup já está em andamento')
    await first

    lockBackups()
    await expect(createBackup()).rejects.toThrow('O app está restaurando um backup.')
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it('falha no meio (arquivo ilegível) não deixa snapshot nem pasta .partial', async () => {
    fs.chmodSync(path.join(h.dataDir, 'notes-assets', 'foto.png'), 0o000)
    await expect(createBackup()).rejects.toThrow()
    expect(fs.readdirSync(backups)).toEqual([])

    fs.chmodSync(path.join(h.dataDir, 'notes-assets', 'foto.png'), 0o644)
    await createBackup()
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })
})

describe('runAutoBackupIfDue', () => {
  const now = new Date()

  it('não faz nada desligado, sem pasta ou com um backup de hoje', async () => {
    h.autoBackup = false
    expect(await runAutoBackupIfDue(now)).toBeNull()

    h.autoBackup = true
    expect(await runAutoBackupIfDue(now)).toBeNull()
    expect(fs.existsSync(backups)).toBe(false)

    fakeSnapshot(snapshotName(now))
    expect(await runAutoBackupIfDue(now)).toBeNull()
    expect(fs.readdirSync(backups)).toHaveLength(1)
  })

  it('poda só os automáticos além de 14; backup manual nunca é apagado', async () => {
    const autos = Array.from({ length: 14 }, (_, i) => daysAgo(now, i + 1))
    const manual = daysAgo(now, 30)
    for (const name of [...autos, manual]) fakeSnapshot(name)
    writeConfig({ folder: backups, autoSnapshots: autos })

    const snapshot = await runAutoBackupIfDue(now)

    expect(snapshot).not.toBeNull()
    const oldestAuto = autos.at(-1)!
    const left = fs.readdirSync(backups)
    expect(left).toContain(snapshot!.name)
    expect(left).toContain(manual)
    expect(left).not.toContain(oldestAuto)
    expect(left).toHaveLength(15)
    expect(readConfig().autoSnapshots).toEqual([snapshot!.name, ...autos.slice(0, 13)])
  })
})

describe('inspeção e restauração', () => {
  it('pasta sem ticktask.db não é backup da Pamis', async () => {
    const empty = path.join(root, 'vazia')
    fs.mkdirSync(empty)
    await expect(inspectSnapshot(empty)).rejects.toThrow('não é um backup da Pamis')
    await expect(stageSnapshot(empty)).rejects.toThrow('não é um backup da Pamis')
  })

  it('confere o MANIFEST na inspeção; snapshot sem MANIFEST sai como não verificado', async () => {
    const snapshot = await createBackup()
    const dir = path.join(backups, snapshot.name)
    expect(await inspectSnapshot(dir)).toMatchObject({ verified: true, counts: snapshot.counts })

    fs.writeFileSync(path.join(dir, 'notes-assets', 'foto.png'), 'adulterada')
    await expect(inspectSnapshot(dir)).rejects.toThrow('diferente(s) do MANIFEST.txt')

    fs.rmSync(path.join(dir, 'MANIFEST.txt'))
    expect(await inspectSnapshot(dir)).toMatchObject({ verified: false })
  })

  it('restaurar troca os dados pelos do snapshot e guarda os atuais em pre-restore', async () => {
    const snapshot = await createBackup()
    seedData(['Tarefa criada depois do backup'])
    fs.writeFileSync(path.join(h.dataDir, 'notes-assets', 'foto.png'), 'nova')

    await restoreSnapshot(await stageSnapshot(path.join(backups, snapshot.name)))

    expect(taskNames(path.join(h.dataDir, 'ticktask.db'))).toEqual(['Comprar pão', 'Revisar PR'])
    expect(fs.readFileSync(path.join(h.dataDir, 'notes-assets', 'foto.png'), 'utf-8')).toBe(
      'imagem'
    )
    const [safety] = fs.readdirSync(h.dataDir).filter((name) => name.startsWith('pre-restore-'))
    expect(taskNames(path.join(h.dataDir, safety, 'ticktask.db'))).toEqual([
      'Tarefa criada depois do backup'
    ])
    expect(fs.existsSync(path.join(h.dataDir, 'restore-staging'))).toBe(false)
  })
})
