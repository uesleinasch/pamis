import { dependencyRefusal } from './dependencyRules'
import type { SqliteLike } from './tagQueries'

const TREE = `WITH RECURSIVE tree(id) AS (
  SELECT value FROM json_each(?)
  UNION
  SELECT t.id FROM tasks t JOIN tree ON t.parent_task_id = tree.id
)`

export function descendantTaskIds(db: SqliteLike, ids: number[]): number[] {
  if (ids.length === 0) return []
  const rows = db.prepare(`${TREE} SELECT id FROM tree`).all(JSON.stringify(ids)) as {
    id: number
  }[]
  const roots = new Set(ids)
  return rows.map((row) => row.id).filter((id) => !roots.has(id))
}

export function deleteTaskTrees(db: SqliteLike, ids: number[]): void {
  if (ids.length === 0) return
  db.prepare(`${TREE} DELETE FROM tasks WHERE id IN (SELECT id FROM tree)`).run(JSON.stringify(ids))
}

function parentOf(db: SqliteLike, id: number): number | null | undefined {
  const row = db.prepare('SELECT parent_task_id FROM tasks WHERE id = ?').get(id) as
    | { parent_task_id: number | null }
    | undefined
  return row?.parent_task_id
}

export const NESTED_SUBTASK_MESSAGE =
  'Não existe subtarefa de subtarefa: crie a subtarefa sob a tarefa pai.'

export function newSubtaskRefusal(db: SqliteLike, parentId: number): string | null {
  const grandparent = parentOf(db, parentId)
  if (grandparent === undefined) return `Task pai ${parentId} não existe.`
  return grandparent ? NESTED_SUBTASK_MESSAGE : null
}

export function taskDependencyRefusal(
  db: SqliteLike,
  taskId: number,
  dependsOnId: number
): string | null {
  const dependencies = db.prepare(
    'SELECT depends_on_task_id AS id FROM task_dependencies WHERE task_id = ?'
  )
  return dependencyRefusal(
    (id) => (dependencies.all(id) as { id: number }[]).map((row) => row.id),
    (id) => parentOf(db, id),
    taskId,
    dependsOnId
  )
}
