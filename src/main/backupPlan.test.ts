import { describe, expect, it } from 'vitest'
import {
  buildManifest,
  RESTORE_REPLACED_ITEMS,
  isAutoBackupDue,
  manifestProblem,
  parseManifestCounts,
  parseManifestHashes,
  planPreRestorePrune,
  parseSnapshotName,
  planAutoPrune,
  preRestoreName,
  snapshotName,
  sortSnapshotNames
} from './backupPlan'

describe('snapshotName', () => {
  it('usa data e hora locais com zeros à esquerda', () => {
    expect(snapshotName(new Date(2026, 0, 5, 7, 8, 9))).toBe('2026-01-05_070809')
  })

  it('é revertido por parseSnapshotName', () => {
    const date = new Date(2026, 10, 9, 19, 21, 5)
    expect(parseSnapshotName(snapshotName(date))?.getTime()).toBe(date.getTime())
  })
})

describe('parseSnapshotName', () => {
  it('rejeita nomes fora do padrão', () => {
    expect(parseSnapshotName('2026-11-09_192105.partial')).toBeNull()
    expect(parseSnapshotName('pre-restore-2026-11-09_192105')).toBeNull()
    expect(parseSnapshotName('ticktask-backup.sh')).toBeNull()
  })
})

describe('sortSnapshotNames', () => {
  it('mantém só snapshots, do mais recente para o mais antigo', () => {
    expect(
      sortSnapshotNames([
        '2026-11-01_080000',
        'ticktask-backup.sh',
        '2026-11-09_192105',
        '2026-11-09_192105.partial',
        '2026-11-09_101010'
      ])
    ).toEqual(['2026-11-09_192105', '2026-11-09_101010', '2026-11-01_080000'])
  })
})

describe('preRestoreName', () => {
  it('prefixa o carimbo do snapshot', () => {
    expect(preRestoreName(new Date(2026, 10, 9, 8, 0, 0))).toBe('pre-restore-2026-11-09_080000')
  })
})

describe('manifest', () => {
  const manifest = buildManifest({
    createdAt: new Date('2026-11-09T22:21:05.000Z'),
    host: 'maquina',
    origin: '/home/u/.config/ticktask',
    counts: { tasks: 447, projects: 23, timeEntries: null },
    hashes: [
      { file: 'ticktask.db', sha256: 'bbb' },
      { file: 'drawings/1.png', sha256: 'aaa' }
    ]
  })

  it('lista os hashes ordenados pelo caminho', () => {
    expect(manifest).toContain('sha256:\naaa  ./drawings/1.png\nbbb  ./ticktask.db\n')
  })

  it('tem as contagens lidas de volta, com ? para desconhecido', () => {
    expect(manifest).toContain('entradas tempo:  ?')
    expect(parseManifestCounts(manifest)).toEqual({ tasks: 447, projects: 23, timeEntries: null })
  })

  it('lê o manifest gerado pelo script de shell', () => {
    const fromScript = [
      'data:            2026-11-09T19:21:05-03:00',
      'máquina:         JACPONTNX23',
      'origem:          /home/u/.config/ticktask',
      'tasks:           447',
      'projetos:        23',
      'entradas tempo:  83',
      '',
      'sha256:'
    ].join('\n')
    expect(parseManifestCounts(fromScript)).toEqual({ tasks: 447, projects: 23, timeEntries: 83 })
  })
})

describe('backup automático', () => {
  const now = new Date(2026, 10, 20, 15, 0, 0)

  it('é devido quando não há snapshot de hoje, manual ou automático', () => {
    expect(isAutoBackupDue([], now)).toBe(true)
    expect(isAutoBackupDue(['2026-11-19_235900', 'pre-restore-x'], now)).toBe(true)
    expect(isAutoBackupDue(['2026-11-19_235900', '2026-11-20_080000'], now)).toBe(false)
  })

  it('poda só os automáticos que ainda existem, do mais antigo, guardando N', () => {
    const auto = [
      '2026-11-18_090000',
      '2026-11-19_090000',
      '2026-11-20_090000',
      '2026-11-10_090000'
    ]
    const existing = [
      '2026-11-18_090000',
      '2026-11-19_090000',
      '2026-11-20_090000',
      '2026-11-19_120000'
    ]
    expect(planAutoPrune(auto, existing, 2)).toEqual({
      keep: ['2026-11-20_090000', '2026-11-19_090000'],
      prune: ['2026-11-18_090000']
    })
  })
})

const HASH = 'a'.repeat(64)

describe('parseManifestHashes', () => {
  it('lê o que buildManifest e o sha256sum do script gravam', () => {
    const manifest = buildManifest({
      createdAt: new Date('2026-11-09T22:21:05Z'),
      host: 'h',
      origin: '/o',
      counts: { tasks: 1, projects: 0, timeEntries: 0 },
      hashes: [
        { file: 'ticktask.db', sha256: HASH },
        { file: 'notes-assets/1/a b.png', sha256: 'b'.repeat(64) }
      ]
    })
    expect(parseManifestHashes(manifest)).toEqual([
      { file: 'notes-assets/1/a b.png', sha256: 'b'.repeat(64) },
      { file: 'ticktask.db', sha256: HASH }
    ])
    expect(parseManifestHashes(`sha256:\n${HASH} *./drawings/1.png\n`)).toEqual([
      { file: 'drawings/1.png', sha256: HASH }
    ])
  })

  it('recusa manifest sem a seção, com linha estranha ou caminho fora do snapshot', () => {
    expect(parseManifestHashes('tasks: 1\n')).toBeNull()
    expect(parseManifestHashes('sha256:\nxyz  ./ticktask.db\n')).toBeNull()
    expect(parseManifestHashes(`sha256:\n${HASH}  ./../ticktask.db\n`)).toBeNull()
    expect(parseManifestHashes(`sha256:\n${HASH}  /etc/passwd\n`)).toBeNull()
  })
})

describe('manifestProblem', () => {
  it('diz o que falta e o que mudou, cortando listas longas', () => {
    expect(manifestProblem([], [])).toBeNull()
    expect(manifestProblem(['drawings/1.png'], [])).toMatch(
      /faltam 1 arquivo\(s\): drawings\/1\.png/
    )
    const changed = ['a', 'b', 'c', 'd', 'e']
    expect(manifestProblem([], changed)).toMatch(
      /5 arquivo\(s\) diferente\(s\) do MANIFEST\.txt: a, b, c e mais 2/
    )
  })
})

describe('planPreRestorePrune', () => {
  it('guarda as 3 pre-restore mais recentes e ignora o resto da pasta', () => {
    const names = [
      'pre-restore-2026-11-01_090000',
      'pre-restore-2026-11-03_090000',
      'pre-restore-2026-11-02_090000',
      'pre-restore-2026-11-04_090000',
      'pre-restore-2026-11-05_090000',
      'pre-restore-lixo',
      'ticktask.db',
      'drawings'
    ]
    expect(planPreRestorePrune(names)).toEqual([
      'pre-restore-2026-11-02_090000',
      'pre-restore-2026-11-01_090000'
    ])
    expect(planPreRestorePrune(names.slice(0, 3))).toEqual([])
  })
})

describe('RESTORE_REPLACED_ITEMS', () => {
  it('tira o -wal e o -shm antes de trocar o banco', () => {
    const db = RESTORE_REPLACED_ITEMS.indexOf('ticktask.db')
    expect(RESTORE_REPLACED_ITEMS.indexOf('ticktask.db-wal')).toBeLessThan(db)
    expect(RESTORE_REPLACED_ITEMS.indexOf('ticktask.db-shm')).toBeLessThan(db)
  })
})
