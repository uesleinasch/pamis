import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import {
  clearDriveScope,
  ensureDriveSchema,
  getDriveFile,
  listDriveFiles,
  removeDriveFiles,
  upsertDriveFile
} from './driveFileQueries'

function adapt(raw: DatabaseSync): SqliteLike {
  return {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      raw.exec('BEGIN')
      try {
        fn()
        raw.exec('COMMIT')
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    }
  }
}

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT)')
  raw.exec('CREATE TABLE notebooks (id INTEGER PRIMARY KEY, name TEXT)')
  db = adapt(raw)
  ensureDriveSchema(db)
  ensureDriveSchema(db)
})

describe('drive_files', () => {
  it('grava, atualiza e lista por escopo', () => {
    upsertDriveFile(db, 'task:1', '', 'root1', null)
    upsertDriveFile(db, 'task:1', 'Nota.md', 'f1', 'a')
    upsertDriveFile(db, 'task:1', 'Nota.md', 'f2', 'b')
    upsertDriveFile(db, 'task:2', '', 'root2', null)
    expect(getDriveFile(db, 'task:1', 'Nota.md')).toEqual({ driveId: 'f2', md5: 'b' })
    expect([...listDriveFiles(db, 'task:1').keys()].sort()).toEqual(['', 'Nota.md'])
    expect(getDriveFile(db, 'task:9', '')).toBeNull()
  })

  it('remove linhas e limpa o escopo', () => {
    upsertDriveFile(db, 'task:1', '', 'r', null)
    upsertDriveFile(db, 'task:1', 'a.md', 'a', 'x')
    upsertDriveFile(db, 'task:1', 'b.md', 'b', 'x')
    removeDriveFiles(db, 'task:1', ['a.md'])
    expect([...listDriveFiles(db, 'task:1').keys()].sort()).toEqual(['', 'b.md'])
    clearDriveScope(db, 'task:1')
    expect(listDriveFiles(db, 'task:1').size).toBe(0)
  })

  it('esquece o vínculo quando a task ou o caderno é apagado', () => {
    raw.exec("INSERT INTO tasks (id, name) VALUES (1, 'a'), (2, 'b')")
    raw.exec("INSERT INTO notebooks (id, name) VALUES (5, 'c')")
    upsertDriveFile(db, 'task:1', '', 'r1', null)
    upsertDriveFile(db, 'task:2', '', 'r2', null)
    upsertDriveFile(db, 'notebook:5', '', 'n5', null)
    raw.exec('DELETE FROM tasks WHERE id = 1')
    raw.exec('DELETE FROM notebooks WHERE id = 5')
    expect(getDriveFile(db, 'task:1', '')).toBeNull()
    expect(getDriveFile(db, 'task:2', '')).not.toBeNull()
    expect(getDriveFile(db, 'notebook:5', '')).toBeNull()
  })
})
