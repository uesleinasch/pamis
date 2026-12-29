import { DatabaseSync } from 'node:sqlite'
import { beforeEach, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import { ensureWorkModeSchema } from './workModeSchema'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT, updated_at TEXT);
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, updated_at TEXT);
    INSERT INTO tasks VALUES (1, 'Antiga', NULL);
    INSERT INTO projects VALUES (1, 'Antigo', NULL);
  `)
  db = { prepare: (sql) => raw.prepare(sql), transaction: (fn) => fn }
})

const modeOf = (table: string): unknown =>
  (raw.prepare(`SELECT work_mode FROM ${table} WHERE id = 1`).get() as { work_mode: unknown })
    .work_mode

it('migra um banco antigo sem perder linhas e roda de novo sem erro', () => {
  const problems: string[] = []
  ensureWorkModeSchema(db, problems)
  ensureWorkModeSchema(db, problems)
  expect(problems).toEqual([])
  expect(modeOf('tasks')).toBeNull()
  expect(modeOf('projects')).toBeNull()
  expect(raw.prepare('SELECT name FROM tasks').all()).toEqual([{ name: 'Antiga' }])
})
