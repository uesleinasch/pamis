import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { ensureRecommendedToolsSchema } from './recommendedToolsSchema'

it('migra um banco antigo sem perder linhas e roda de novo sem erro', () => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT);
    INSERT INTO tasks VALUES (1, 'Antiga');
    INSERT INTO projects VALUES (1, 'Antigo');
  `)
  const db = { prepare: (sql: string) => raw.prepare(sql), transaction: <T>(fn: T) => fn }
  const problems: string[] = []
  ensureRecommendedToolsSchema(db, problems)
  ensureRecommendedToolsSchema(db, problems)
  expect(problems).toEqual([])
  for (const [table, name] of [
    ['tasks', 'Antiga'],
    ['projects', 'Antigo']
  ]) {
    expect({ ...raw.prepare(`SELECT name, recommended_tools FROM ${table}`).get() }).toEqual({
      name,
      recommended_tools: null
    })
  }
})
