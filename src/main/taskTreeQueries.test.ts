import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import {
  NESTED_SUBTASK_MESSAGE,
  deleteTaskTrees,
  descendantTaskIds,
  newSubtaskRefusal,
  parentChangeRefusal,
  repairTaskTree,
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

describe('parentChangeRefusal', () => {
  it('aceita outra pai de primeiro nível, a mesma pai e soltar', () => {
    expect(parentChangeRefusal(db, 21, 10)).toBeNull()
    expect(parentChangeRefusal(db, 12, 11)).toBeNull()
    expect(parentChangeRefusal(db, 11, null)).toBeNull()
  })

  it('recusa pai inexistente, ela mesma e o terceiro nível pelos dois lados', () => {
    expect(parentChangeRefusal(db, 14, 99)).toMatch(/não existe/)
    expect(parentChangeRefusal(db, 20, 20)).toMatch(/dela mesma/)
    expect(parentChangeRefusal(db, 14, 21)).toBe(NESTED_SUBTASK_MESSAGE)
    expect(parentChangeRefusal(db, 20, 10)).toMatch(/tem subtarefas/)
  })

  it('recusa dependência com a nova pai nos dois sentidos', () => {
    expect(parentChangeRefusal(db, 14, 20)).toMatch(/dependência/)
    db.prepare('DELETE FROM task_dependencies').run()
    db.prepare('INSERT INTO task_dependencies VALUES (14, 20)').run()
    expect(parentChangeRefusal(db, 14, 20)).toMatch(/dependência/)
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

describe('repairTaskTree', () => {
  let raw: DatabaseSync

  beforeEach(() => {
    raw = new DatabaseSync(':memory:')
    raw.exec(`
      CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT, parent_task_id INTEGER);
      CREATE TABLE task_dependencies (task_id INTEGER, depends_on_task_id INTEGER);
      INSERT INTO tasks VALUES
        (1, 'Épico', NULL), (2, 'Filha', 1), (3, 'Neta', 2), (4, 'Avulsa', NULL),
        (5, 'Órfã', 99), (6, 'Neta órfã', 5), (7, 'Outra órfã', 98);
      INSERT INTO task_dependencies VALUES (1, 2), (3, 1), (2, 4), (4, 3);
    `)
    db = raw as unknown as SqliteLike
  })

  it('solta as órfãs, remove dependências pai↔filha e avisa uma vez de cada', () => {
    const [orphans, deps] = repairTaskTree(db)

    expect(raw.prepare('SELECT id, parent_task_id FROM tasks WHERE id IN (5, 6, 7)').all()).toEqual(
      [
        { id: 5, parent_task_id: null },
        { id: 6, parent_task_id: 5 },
        { id: 7, parent_task_id: null }
      ]
    )
    expect(orphans).toMatchObject({ origin: 'sistema', task_id: null })
    expect(orphans.body).toContain('#5 Órfã; #7 Outra órfã.')
    expect(orphans.dedupe_key).toBe('task-tree:orphans:5,7')

    expect(
      raw
        .prepare('SELECT task_id, depends_on_task_id FROM task_dependencies ORDER BY task_id')
        .all()
    ).toEqual([
      { task_id: 2, depends_on_task_id: 4 },
      { task_id: 4, depends_on_task_id: 3 }
    ])
    expect(deps.title).toMatch(/^2 dependência/)
    expect(deps.body).toContain('#1 Épico dependia de #2 Filha')
    expect(deps.body).toContain('#3 Neta dependia de #1 Épico')
    expect(deps.dedupe_key).toBe('task-tree:parent-deps:1>2,3>1')

    expect(repairTaskTree(db)).toEqual([])
  })

  it('não faz nada nem avisa sem dado torto', () => {
    raw.exec(
      'DELETE FROM tasks WHERE id IN (5, 6, 7); DELETE FROM task_dependencies WHERE task_id IN (1, 3)'
    )
    expect(repairTaskTree(db)).toEqual([])
  })

  it('limita a lista do aviso e diz quantas faltam', () => {
    raw.exec('DELETE FROM tasks')
    for (let id = 1; id <= 12; id++) {
      raw.prepare('INSERT INTO tasks VALUES (?, ?, 500)').run(id, `T${id}`)
    }
    const [notice] = repairTaskTree(db)
    expect(notice.body).toContain('#10 T10; e mais 2.')
    expect(notice.body).not.toContain('#11')
  })
})
