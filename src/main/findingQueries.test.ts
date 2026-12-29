import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addFinding,
  addFindingCheck,
  ensureFindingSchema,
  listFindings,
  type NewFinding
} from './findingQueries'
import type { SqliteLike } from './tagQueries'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, parent_task_id INTEGER);
    INSERT INTO tasks VALUES (1, NULL), (2, 1), (3, 1), (9, NULL);
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureFindingSchema(db)
  ensureFindingSchema(db)
})

const add = (text: string, patch: Partial<NewFinding> = {}): { id: number; created: boolean } =>
  addFinding(db, {
    task_id: 1,
    source_task_id: 2,
    agent: 'ana',
    text,
    files: [{ path: 'src/a.ts', version: 'v1' }],
    ...patch
  })
const texts = (rootId: number): string[] => listFindings(db, rootId).map((item) => item.text)

describe('achados', () => {
  it('grava e devolve tudo, com os registros em ordem', () => {
    const { id } = add('um', { session_id: 's1', symbols: ['f'], snippet: 'const a' })
    addFindingCheck(db, { finding_id: id, kind: 'checked', agent: 'bia', files: [] })
    addFindingCheck(db, {
      finding_id: id,
      kind: 'contradicted',
      agent: 'caio',
      proof: 'npm test: 1 falha',
      files: [{ path: 'src/a.ts', version: 'v2' }]
    })
    const [found] = listFindings(db, 1)
    expect(found).toMatchObject({
      id,
      task_id: 1,
      source_task_id: 2,
      agent: 'ana',
      session_id: 's1',
      files: [{ path: 'src/a.ts', version: 'v1' }],
      symbols: ['f'],
      snippet: 'const a'
    })
    expect(found.checks.map((item) => [item.kind, item.proof, item.files.length])).toEqual([
      ['checked', null, 0],
      ['contradicted', 'npm test: 1 falha', 1]
    ])
  })

  it('achado igual devolve o existente, mesmo de outro agente, e não vira confirmação', () => {
    const first = add('O CSV sai em UTF-8')
    expect(add('o csv  sai em utf-8.', { agent: 'bia', source_task_id: 3 })).toEqual({
      id: first.id,
      created: false
    })
    expect(listFindings(db, 1)).toMatchObject([{ id: first.id, checks: [] }])
    expect(add('O CSV sai em UTF-8', { files: [{ path: 'b.ts' }] }).created).toBe(true)
    expect(add('O CSV sai em UTF-8', { task_id: 9, source_task_id: 9 }).created).toBe(true)
  })

  it('task que ganha pai leva os achados; subtarefa que muda de pai não os tira da antiga', () => {
    add('da solta', { task_id: 9, source_task_id: 9 })
    raw.exec('UPDATE tasks SET parent_task_id = 1 WHERE id = 9')
    add('da subtarefa')
    expect(texts(1)).toEqual(['da solta', 'da subtarefa'])

    raw.exec(
      'INSERT INTO tasks VALUES (20, NULL); UPDATE tasks SET parent_task_id = 20 WHERE id = 2'
    )
    expect(texts(1)).toEqual(['da solta', 'da subtarefa'])
    expect(texts(20)).toEqual(['da subtarefa'])
    raw.exec('UPDATE tasks SET parent_task_id = NULL WHERE id = 2')
    expect(texts(2)).toEqual(['da subtarefa'])
  })

  it('apagar a subtarefa mantém o achado; apagar a pai leva achados e registros', () => {
    const { id } = add('um')
    addFindingCheck(db, { finding_id: id, kind: 'checked', agent: 'bia', files: [] })
    raw.exec('DELETE FROM tasks WHERE id = 2')
    expect(listFindings(db, 1)).toMatchObject([{ id, source_task_id: null }])
    raw.exec('DELETE FROM tasks WHERE id = 1')
    for (const table of ['task_findings', 'task_finding_checks']) {
      expect(raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
    }
  })
})
