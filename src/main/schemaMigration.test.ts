import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION, runMigration, stampSchemaVersion } from './schemaMigration'
import type { SqliteLike } from './tagQueries'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT)')
  db = { prepare: (sql) => raw.prepare(sql), transaction: (fn) => fn }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

const version = (): number =>
  (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version

describe('runMigration', () => {
  it('adiciona a coluna uma vez e ignora em silêncio quando ela já existe', () => {
    const problems: string[] = []
    expect(runMigration(db, 'ALTER TABLE tasks ADD COLUMN notes TEXT', problems)).toBe(true)
    expect(runMigration(db, 'ALTER TABLE tasks ADD COLUMN notes TEXT', problems)).toBe(false)
    expect(problems).toEqual([])
  })

  it('qualquer outra falha vira problema com o SQL e o motivo', () => {
    const problems: string[] = []
    expect(runMigration(db, 'ALTER TABLE nao_existe ADD COLUMN x TEXT', problems)).toBe(false)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/nao_existe.*no such table/)
  })
})

describe('stampSchemaVersion', () => {
  it('grava a versão num banco sem versão e não reclama', () => {
    expect(version()).toBe(0)
    expect(stampSchemaVersion(db)).toBeNull()
    expect(version()).toBe(SCHEMA_VERSION)
    expect(stampSchemaVersion(db)).toBeNull()
  })

  it('banco de uma versão mais nova avisa e mantém a versão dele', () => {
    raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 3}`)
    expect(stampSchemaVersion(db)).toMatch(/versão mais nova/)
    expect(version()).toBe(SCHEMA_VERSION + 3)
  })
})
