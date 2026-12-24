import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import { nextStep } from '@shared/sequence'
import type { SqliteLike } from './tagQueries'
import {
  SUBTASK_ORDER,
  ensureSequenceSchema,
  placeInSequence,
  sequenceIds,
  setSequence
} from './sequenceQueries'

const PROJECT = { kind: 'project', id: 1 } as const
const EPIC = { kind: 'task', id: 10 } as const

let raw: DatabaseSync
let db: SqliteLike

function sequenceOf(id: number): number | null {
  return (
    raw.prepare('SELECT sequence FROM tasks WHERE id = ?').get(id) as { sequence: number | null }
  ).sequence
}

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY);
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY, status TEXT DEFAULT 'proximas', parent_task_id INTEGER,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      is_archived INTEGER DEFAULT 0, created_at TEXT DEFAULT '2026-12-15 10:00:00'
    );
    INSERT INTO projects VALUES (1), (2);
    INSERT INTO tasks (id, project_id) VALUES (10, 1), (11, 1), (12, 1), (13, 1), (20, 2), (30, NULL);
    INSERT INTO tasks (id, project_id, parent_task_id) VALUES (101, 1, 10), (102, 1, 10), (103, 1, 10);
    PRAGMA foreign_keys = ON;
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureSequenceSchema(db)
})

describe('setSequence', () => {
  it('numera as tarefas do projeto e tira as que ficaram de fora', () => {
    setSequence(db, PROJECT, [12, 10, 11])
    expect(sequenceIds(db, PROJECT)).toEqual([12, 10, 11])
    setSequence(db, PROJECT, [11, 12])
    expect(sequenceIds(db, PROJECT)).toEqual([11, 12])
    expect(sequenceOf(10)).toBeNull()
  })

  it('finalizada sai da lista, guarda o lugar e volta a ele ao reabrir', () => {
    setSequence(db, PROJECT, [10, 11, 12])
    raw.exec("UPDATE tasks SET status = 'finalizada' WHERE id = 11")
    expect(sequenceIds(db, PROJECT)).toEqual([10, 12])
    setSequence(db, PROJECT, [12, 10])
    raw.exec("UPDATE tasks SET status = 'proximas' WHERE id = 11")
    expect(sequenceIds(db, PROJECT)).toEqual([12, 11, 10])
  })

  it('subtarefas: sem ordem seguem a criação; a nova entra no fim; a omitida mantém o lugar', () => {
    expect(sequenceIds(db, EPIC)).toEqual([101, 102, 103])
    setSequence(db, EPIC, [103, 101, 102])
    raw.exec('INSERT INTO tasks (id, project_id, parent_task_id) VALUES (104, 1, 10)')
    expect(sequenceIds(db, EPIC)).toEqual([103, 101, 102, 104])
    setSequence(db, EPIC, [104, 103, 102])
    expect(sequenceIds(db, EPIC)).toEqual([104, 101, 103, 102])
  })

  it('recusa repetida, de outro projeto, subtarefa e arquivada sem gravar nada', () => {
    raw.exec('UPDATE tasks SET is_archived = 1 WHERE id = 13')
    for (const ids of [
      [10, 10],
      [10, 20],
      [10, 101],
      [10, 13]
    ]) {
      expect(() => setSequence(db, PROJECT, ids)).toThrow()
    }
    expect(() => setSequence(db, EPIC, [101, 11])).toThrow('#11')
    expect(sequenceOf(10)).toBeNull()
  })
})

describe('placeInSequence', () => {
  it('põe na posição, no fim quando passa do tamanho, e tira com null', () => {
    setSequence(db, PROJECT, [10, 11])
    expect(placeInSequence(db, 12, 1)).toEqual(PROJECT)
    expect(sequenceIds(db, PROJECT)).toEqual([12, 10, 11])
    placeInSequence(db, 12, 99)
    expect(sequenceIds(db, PROJECT)).toEqual([10, 11, 12])
    placeInSequence(db, 11, null)
    expect(sequenceIds(db, PROJECT)).toEqual([10, 12])
  })

  it('subtarefa se move dentro do épico, mas não sai da ordem', () => {
    expect(placeInSequence(db, 103, 1)).toEqual(EPIC)
    expect(sequenceIds(db, EPIC)).toEqual([103, 101, 102])
    expect(() => placeInSequence(db, 103, null)).toThrow('Subtarefa')
  })

  it('tarefa sem projeto nem pai, ou inexistente, é recusada', () => {
    expect(() => placeInSequence(db, 30, 1)).toThrow('projeto')
    expect(() => placeInSequence(db, 999, 1)).toThrow('não existe')
  })
})

describe('trigger da sequência', () => {
  it('zera ao trocar de projeto, ao virar subtarefa e ao excluir o projeto', () => {
    setSequence(db, PROJECT, [10, 11, 12])
    raw.exec('UPDATE tasks SET project_id = 2 WHERE id = 10')
    raw.exec('UPDATE tasks SET parent_task_id = 12 WHERE id = 11')
    expect([sequenceOf(10), sequenceOf(11), sequenceOf(12)]).toEqual([null, null, 3])
    raw.exec('DELETE FROM projects WHERE id = 1')
    expect(sequenceOf(12)).toBeNull()
  })

  it('subtarefa mantém a ordem quando só o projeto muda', () => {
    setSequence(db, EPIC, [103, 101, 102])
    raw.exec('UPDATE tasks SET project_id = 2 WHERE parent_task_id = 10')
    expect(sequenceIds(db, EPIC)).toEqual([103, 101, 102])
  })

  it('rodar de novo na abertura não apaga a ordem', () => {
    setSequence(db, PROJECT, [12, 10])
    ensureSequenceSchema(db)
    expect(sequenceIds(db, PROJECT)).toEqual([12, 10])
    expect(SUBTASK_ORDER).toContain('t.id')
  })
})

describe('nextStep', () => {
  it('pula finalizada, aguardando e bloqueada, e conta todas', () => {
    expect(
      nextStep([
        { status: 'finalizada' },
        { status: 'aguardando' },
        { status: 'proximas', is_blocked: true },
        { status: 'inbox' }
      ])
    ).toMatchObject({ step: 4, total: 4 })
    expect(nextStep([{ status: 'finalizada' }])).toBeNull()
  })
})
