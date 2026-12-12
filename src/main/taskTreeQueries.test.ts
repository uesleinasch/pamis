import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import {
  NESTED_SUBTASK_MESSAGE,
  deleteTaskTrees,
  descendantTaskIds,
  newSubtaskRefusal,
  taskDependencyRefusal
} from './taskTreeQueries'

let db: SqliteLike

const ids = (): number[] =>
  (db.prepare('SELECT id FROM tasks ORDER BY id').all() as { id: number }[]).map((r) => r.id)

beforeEach(() => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, parent_task_id INTEGER);
    CREATE TABLE task_dependencies (task_id INTEGER, depends_on_task_id INTEGER);
    INSERT INTO tasks VALUES (10, NULL), (11, 10), (12, 11), (13, 12), (14, 10), (20, NULL), (21, 20);
    INSERT INTO task_dependencies VALUES (20, 14);
  `)
  db = raw as unknown as SqliteLike
})

describe('descendantTaskIds', () => {
  it('desce todos os níveis de dados antigos, sem as raízes', () => {
    expect(descendantTaskIds(db, [10]).sort()).toEqual([11, 12, 13, 14])
    expect(descendantTaskIds(db, [11, 20]).sort()).toEqual([12, 13, 21])
    expect(descendantTaskIds(db, [])).toEqual([])
  })
})

describe('deleteTaskTrees', () => {
  it('apaga a árvore inteira e não deixa órfã', () => {
    deleteTaskTrees(db, [10])
    expect(ids()).toEqual([20, 21])
    const orphans = db
      .prepare(
        'SELECT id FROM tasks WHERE parent_task_id IS NOT NULL AND parent_task_id NOT IN (SELECT id FROM tasks)'
      )
      .all()
    expect(orphans).toEqual([])
  })

  it('apaga só a subárvore de uma subtarefa', () => {
    deleteTaskTrees(db, [12, 21])
    expect(ids()).toEqual([10, 11, 14, 20])
  })
})

describe('newSubtaskRefusal', () => {
  it('aceita pai de primeiro nível e recusa subtarefa como pai', () => {
    expect(newSubtaskRefusal(db, 10)).toBeNull()
    expect(newSubtaskRefusal(db, 11)).toBe(NESTED_SUBTASK_MESSAGE)
    expect(newSubtaskRefusal(db, 99)).toMatch(/não existe/)
  })
})

describe('taskDependencyRefusal', () => {
  it('recusa pai e filha nos dois sentidos e aceita tasks sem parentesco', () => {
    expect(taskDependencyRefusal(db, 10, 11)).toMatch(/pai e subtarefa/)
    expect(taskDependencyRefusal(db, 11, 10)).toMatch(/pai e subtarefa/)
    expect(taskDependencyRefusal(db, 13, 10)).toMatch(/pai e subtarefa/)
    expect(taskDependencyRefusal(db, 11, 14)).toBeNull()
  })

  it('continua recusando ciclo pelas dependências gravadas', () => {
    expect(taskDependencyRefusal(db, 14, 20)).toMatch(/ciclo/)
  })
})
