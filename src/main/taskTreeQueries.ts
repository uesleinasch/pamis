import type { PublishFeedInput } from '@shared/types'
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

export function parentChangeRefusal(
  db: SqliteLike,
  taskId: number,
  parentId: number | null
): string | null {
  if (parentId === null || parentId === parentOf(db, taskId)) return null
  if (parentId === taskId) return 'Uma tarefa não pode ser subtarefa dela mesma.'
  const refusal = newSubtaskRefusal(db, parentId)
  if (refusal) return refusal
  if (descendantTaskIds(db, [taskId]).length > 0) {
    return `A tarefa #${taskId} tem subtarefas e não pode virar subtarefa: não existe subtarefa de subtarefa.`
  }
  const dependency = db
    .prepare(
      `SELECT 1 FROM task_dependencies
       WHERE (task_id = ? AND depends_on_task_id = ?) OR (task_id = ? AND depends_on_task_id = ?)`
    )
    .get(taskId, parentId, parentId, taskId)
  return dependency
    ? `Há uma dependência entre a tarefa #${taskId} e a #${parentId}: remova a dependência antes de trocar o pai.`
    : null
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

const NOTICE_LIST_LIMIT = 10

interface TaskRef {
  id: number
  name: string
}

function listRefs(tasks: TaskRef[]): string {
  const shown = tasks.slice(0, NOTICE_LIST_LIMIT).map((task) => `#${task.id} ${task.name}`)
  const rest = tasks.length - shown.length
  return rest > 0 ? `${shown.join('; ')}; e mais ${rest}.` : `${shown.join('; ')}.`
}

function releaseOrphanSubtasks(db: SqliteLike): PublishFeedInput | null {
  const orphans = db
    .prepare(
      `SELECT id, name FROM tasks
       WHERE parent_task_id IS NOT NULL AND parent_task_id NOT IN (SELECT id FROM tasks)
       ORDER BY id`
    )
    .all() as TaskRef[]
  if (orphans.length === 0) return null
  db.prepare(
    'UPDATE tasks SET parent_task_id = NULL WHERE parent_task_id IS NOT NULL AND parent_task_id NOT IN (SELECT id FROM tasks)'
  ).run()
  return {
    origin: 'sistema',
    tone: 'aviso',
    title: `${orphans.length} subtarefa(s) sem tarefa pai voltaram para as listas`,
    body: `A tarefa pai delas tinha sido apagada e elas ficaram escondidas. Agora são tarefas comuns: ${listRefs(orphans)}`,
    task_id: orphans.length === 1 ? orphans[0].id : null,
    dedupe_key: `task-tree:orphans:${orphans.map((task) => task.id).join(',')}`
  }
}

interface ParentChildDependency {
  task_id: number
  depends_on_task_id: number
  task_name: string
  depends_on_name: string
}

function removeParentChildDependencies(db: SqliteLike): PublishFeedInput | null {
  const found = db
    .prepare(
      `WITH RECURSIVE up(task_id, ancestor_id) AS (
         SELECT id, parent_task_id FROM tasks WHERE parent_task_id IS NOT NULL
         UNION
         SELECT up.task_id, t.parent_task_id FROM up JOIN tasks t ON t.id = up.ancestor_id
         WHERE t.parent_task_id IS NOT NULL
       )
       SELECT DISTINCT d.task_id, d.depends_on_task_id, a.name AS task_name, b.name AS depends_on_name
       FROM task_dependencies d
       JOIN up ON (up.task_id = d.task_id AND up.ancestor_id = d.depends_on_task_id)
               OR (up.task_id = d.depends_on_task_id AND up.ancestor_id = d.task_id)
       JOIN tasks a ON a.id = d.task_id
       JOIN tasks b ON b.id = d.depends_on_task_id
       ORDER BY d.task_id, d.depends_on_task_id`
    )
    .all() as ParentChildDependency[]
  if (found.length === 0) return null
  const remove = db.prepare(
    'DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ?'
  )
  for (const dependency of found) remove.run(dependency.task_id, dependency.depends_on_task_id)
  const pairs = found
    .slice(0, NOTICE_LIST_LIMIT)
    .map(
      (d) =>
        `#${d.task_id} ${d.task_name} dependia de #${d.depends_on_task_id} ${d.depends_on_name}`
    )
  const rest = found.length - pairs.length
  return {
    origin: 'sistema',
    tone: 'aviso',
    title: `${found.length} dependência(s) entre tarefa pai e subtarefa foram removidas`,
    body: `Elas travavam as duas tarefas: a subtarefa não podia ser concluída e a pai nunca liberava. ${pairs.join('; ')}${rest > 0 ? `; e mais ${rest}` : ''}.`,
    task_id: found.length === 1 ? found[0].task_id : null,
    dedupe_key: `task-tree:parent-deps:${found.map((d) => `${d.task_id}>${d.depends_on_task_id}`).join(',')}`
  }
}

export function repairTaskTree(db: SqliteLike): PublishFeedInput[] {
  return [releaseOrphanSubtasks(db), removeParentChildDependencies(db)].filter(
    (notice): notice is PublishFeedInput => notice !== null
  )
}
