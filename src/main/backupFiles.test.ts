import { createHash } from 'node:crypto'
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyToStaging, listFiles, swapInSnapshot, verifySnapshot } from './backupFiles'
import { buildManifest } from './backupPlan'

let root: string
let data: string
let snap: string

const put = (dir: string, file: string, content: string): void => {
  mkdirSync(dirname(join(dir, file)), { recursive: true })
  writeFileSync(join(dir, file), content)
}
const read = (dir: string, file: string): string => readFileSync(join(dir, file), 'utf8')
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')

async function makeSnapshot(dir: string, files: Record<string, string>): Promise<void> {
  for (const [file, content] of Object.entries(files)) put(dir, file, content)
  const hashes = (await listFiles(dir)).map((file) => ({ file, sha256: hash(read(dir, file)) }))
  put(
    dir,
    'MANIFEST.txt',
    buildManifest({
      createdAt: new Date(),
      host: 'h',
      origin: '/o',
      counts: { tasks: 1, projects: 0, timeEntries: 0 },
      hashes
    })
  )
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pamis-backup-'))
  data = join(root, 'data')
  snap = join(root, 'snap')
  put(data, 'ticktask.db', 'banco atual')
  put(data, 'ticktask.db-wal', 'wal atual')
  put(data, 'notes-assets/1/a.png', 'imagem atual')
  put(data, 'workflow-runs/7/1.jsonl', 'log')
  await makeSnapshot(snap, {
    'ticktask.db': 'banco do backup',
    'notes-assets/1/a.png': 'imagem do backup',
    'drawings/1.png': 'desenho do backup',
    'mcp-config.json': '{}'
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

describe('verifySnapshot', () => {
  it('[CORE-10] aceita o snapshot que confere com o MANIFEST', async () => {
    await expect(verifySnapshot(snap)).resolves.toBe(true)
  })

  it('[CORE-10] recusa pasta que sumiu dizendo o que falta', async () => {
    rmSync(join(snap, 'drawings'), { recursive: true })
    await expect(verifySnapshot(snap)).rejects.toThrow(/faltam 1 arquivo\(s\): drawings\/1\.png/)
  })

  it('[CORE-10] recusa arquivo adulterado', async () => {
    put(snap, 'notes-assets/1/a.png', 'outra imagem')
    await expect(verifySnapshot(snap)).rejects.toThrow(/notes-assets\/1\/a\.png/)
  })

  it('[CORE-10] recusa MANIFEST ilegível', async () => {
    put(snap, 'MANIFEST.txt', 'tasks: 1\n')
    await expect(verifySnapshot(snap)).rejects.toThrow(/ilegível/)
  })

  it('snapshot sem MANIFEST não é conferido: devolve false para a tela perguntar', async () => {
    rmSync(join(snap, 'MANIFEST.txt'))
    await expect(verifySnapshot(snap)).resolves.toBe(false)
  })
})

describe('copyToStaging', () => {
  it('copia snapshot sem MANIFEST sem conferir os arquivos', async () => {
    rmSync(join(snap, 'MANIFEST.txt'))
    const staging = await copyToStaging(snap, data)
    expect(read(staging, 'ticktask.db')).toBe('banco do backup')
  })

  it('copia o snapshot para dentro da pasta de dados e confere a cópia', async () => {
    const staging = await copyToStaging(snap, data)
    expect(dirname(staging)).toBe(data)
    expect(read(staging, 'drawings/1.png')).toBe('desenho do backup')
    expect(read(data, 'ticktask.db')).toBe('banco atual')
  })

  it('apaga a cópia se a conferência falhar', async () => {
    const check = (): void => {
      throw new Error('banco corrompido')
    }
    await expect(copyToStaging(snap, data, check)).rejects.toThrow('banco corrompido')
    expect(readdirSync(data).sort()).toEqual([
      'notes-assets',
      'ticktask.db',
      'ticktask.db-wal',
      'workflow-runs'
    ])
  })
})

describe('swapInSnapshot', () => {
  it('[APP-17] troca os dados, guarda os atuais em pre-restore e apaga o staging', async () => {
    const staging = await copyToStaging(snap, data)
    const safety = await swapInSnapshot(data, staging, new Date(2026, 11, 12, 10, 0, 0))
    expect(safety).toBe(join(data, 'pre-restore-2026-12-12_100000'))
    expect(read(data, 'ticktask.db')).toBe('banco do backup')
    expect(read(data, 'notes-assets/1/a.png')).toBe('imagem do backup')
    expect(read(data, 'drawings/1.png')).toBe('desenho do backup')
    expect(existsSync(join(data, 'ticktask.db-wal'))).toBe(false)
    expect(read(safety, 'ticktask.db')).toBe('banco atual')
    expect(read(safety, 'ticktask.db-wal')).toBe('wal atual')
    expect(existsSync(staging)).toBe(false)
  })

  it('[APP-17] falha no meio devolve tudo e não deixa pre-restore', async () => {
    const staging = await copyToStaging(snap, data)
    const rename = fs.promises.rename
    let calls = 0
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (++calls === 4) throw new Error('disco cheio')
      return rename(from, to)
    })
    await expect(swapInSnapshot(data, staging)).rejects.toThrow(
      /disco cheio\n\nOs dados anteriores foram mantidos\./
    )
    expect(read(data, 'ticktask.db')).toBe('banco atual')
    expect(read(data, 'ticktask.db-wal')).toBe('wal atual')
    expect(read(data, 'notes-assets/1/a.png')).toBe('imagem atual')
    expect(readdirSync(data).filter((n) => n.startsWith('pre-restore-'))).toEqual([])
  })

  it('guarda só as 3 pre-restore mais recentes', async () => {
    for (const day of ['01', '02', '03']) mkdirSync(join(data, `pre-restore-2026-12-${day}_090000`))
    const staging = await copyToStaging(snap, data)
    await swapInSnapshot(data, staging, new Date(2026, 11, 12, 10, 0, 0))
    expect(
      readdirSync(data)
        .filter((n) => n.startsWith('pre-restore-'))
        .sort()
    ).toEqual([
      'pre-restore-2026-12-02_090000',
      'pre-restore-2026-12-03_090000',
      'pre-restore-2026-12-12_100000'
    ])
  })
})
