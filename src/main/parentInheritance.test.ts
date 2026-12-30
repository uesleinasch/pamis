import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  backfillInheritedFields,
  inheritFromParent,
  setContextsWithSubtasks,
  moveSubtasksBeforeParent
} from './parentInheritance'
import type { SqliteLike } from './tagQueries'

let raw: DatabaseSync
let db: SqliteLike

const project = (id: number): number | null =>
  (
    raw.prepare('SELECT project_id FROM tasks WHERE id = ?').get(id) as {
      project_id: number | null
    }
  ).project_id
const contexts = (id: number): number[] =>
  (
    raw
      .prepare('SELECT context_id AS id FROM task_contexts WHERE task_id = ? ORDER BY context_id')
      .all(id) as { id: number }[]
  ).map((row) => row.id)

const moveTask = (id: number, projectId: number | null): void => {
  moveSubtasksBeforeParent(db, id, projectId)
  raw.prepare('UPDATE tasks SET project_id = ? WHERE id = ?').run(projectId, id)
}

// 1 é a pai; 2 vazia; 3 com projeto e contexto próprios; 4 vazia com execução na fila; 5 avulsa.
beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, parent_task_id INTEGER, project_id INTEGER);
    CREATE TABLE task_contexts (task_id INTEGER, context_id INTEGER, PRIMARY KEY (task_id, context_id));
    CREATE TABLE workflow_runs (task_id INTEGER, status TEXT);
    INSERT INTO tasks VALUES (1, NULL, 7), (2, 1, NULL), (3, 1, 8), (4, 1, NULL), (5, NULL, NULL);
    INSERT INTO task_contexts VALUES (1, 20), (1, 21), (3, 22);
    INSERT INTO workflow_runs VALUES (4, 'fila'), (2, 'concluida');
  `)
  db = Object.assign(raw, {
    transaction: (fn: () => void) => fn
  }) as unknown as SqliteLike
})

describe('inheritFromParent', () => {
  it('preenche projeto e contextos só da subtarefa pedida', () => {
    inheritFromParent(db, 2, { project: true, contexts: true })
    expect([project(2), contexts(2)]).toEqual([7, [20, 21]])
    expect([project(4), contexts(4)]).toEqual([null, []])
  })

  it('mantém o que a subtarefa já tem e o que foi informado', () => {
    inheritFromParent(db, 3, { project: true, contexts: true })
    expect([project(3), contexts(3)]).toEqual([8, [22]])
    inheritFromParent(db, 2, { project: false, contexts: false })
    expect([project(2), contexts(2)]).toEqual([null, []])
  })

  it('não troca o projeto de quem tem execução na fila', () => {
    inheritFromParent(db, 4, { project: true, contexts: true })
    expect([project(4), contexts(4)]).toEqual([null, [20, 21]])
  })
})

describe('backfillInheritedFields', () => {
  it('preenche as subtarefas antigas e não toca nas outras', () => {
    backfillInheritedFields(db)
    expect([1, 2, 3, 4, 5].map(project)).toEqual([7, 7, 8, null, null])
    expect([2, 3, 5].map(contexts)).toEqual([[20, 21], [22], []])
  })

  it('não roda de novo no banco já migrado', () => {
    raw.exec('PRAGMA user_version = 17')
    backfillInheritedFields(db)
    expect([project(2), contexts(2)]).toEqual([null, []])
  })
})

describe('mudança na pai', () => {
  it('leva o projeto às subtarefas que seguiam a pai', () => {
    inheritFromParent(db, 2, { project: true, contexts: true })
    moveTask(1, 9)
    expect([1, 2, 3].map(project)).toEqual([9, 9, 8])
    moveTask(1, null)
    expect([1, 2, 3].map(project)).toEqual([null, null, 8])
  })

  it('leva os contextos às subtarefas que seguiam a pai', () => {
    inheritFromParent(db, 2, { project: true, contexts: true })
    setContextsWithSubtasks(db, 1, [23])
    expect([1, 2, 3].map(contexts)).toEqual([[23], [23], [22]])
  })

  it('mudar a subtarefa não muda a pai', () => {
    moveTask(2, 9)
    setContextsWithSubtasks(db, 2, [23])
    expect([project(1), contexts(1)]).toEqual([7, [20, 21]])
  })
})
