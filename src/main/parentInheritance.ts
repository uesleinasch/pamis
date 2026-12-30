import type { SqliteLike } from './tagQueries'

export interface InheritedFields {
  project: boolean
  contexts: boolean
}

// Execução na fila já teve a pasta confirmada pelo usuário, e a pasta pode vir do projeto da task.
const NO_QUEUED_RUN = `NOT EXISTS (
  SELECT 1 FROM workflow_runs r WHERE r.task_id = tasks.id AND r.status = 'fila')`

const FILL_PROJECT = `
  UPDATE tasks SET project_id = (SELECT p.project_id FROM tasks p WHERE p.id = tasks.parent_task_id)
  WHERE parent_task_id IS NOT NULL AND project_id IS NULL AND ${NO_QUEUED_RUN}`

const FILL_CONTEXTS = `
  INSERT INTO task_contexts (task_id, context_id)
  SELECT c.id, pc.context_id FROM tasks c JOIN task_contexts pc ON pc.task_id = c.parent_task_id
  WHERE NOT EXISTS (SELECT 1 FROM task_contexts own WHERE own.task_id = c.id)`

export function inheritFromParent(db: SqliteLike, taskId: number, fields: InheritedFields): void {
  if (fields.project) db.prepare(`${FILL_PROJECT} AND id = ?`).run(taskId)
  if (fields.contexts) db.prepare(`${FILL_CONTEXTS} AND c.id = ?`).run(taskId)
}

export function backfillInheritedFields(db: SqliteLike): void {
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as {
    user_version: number
  }
  if (version >= 17) return
  db.transaction(() => {
    db.prepare(FILL_PROJECT).run()
    db.prepare(FILL_CONTEXTS).run()
  })()
}

export function moveSubtasksBeforeParent(
  db: SqliteLike,
  taskId: number,
  projectId: number | null
): void {
  const task = db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(taskId) as
    | { project_id: number | null }
    | undefined
  if (!task || task.project_id === projectId) return
  db.prepare(
    `UPDATE tasks SET project_id = ? WHERE parent_task_id = ? AND project_id IS ? AND ${NO_QUEUED_RUN}`
  ).run(projectId, taskId, task.project_id)
}

export function setContextsWithSubtasks(
  db: SqliteLike,
  taskId: number,
  contextIds: number[]
): void {
  const contextsOf = db.prepare(
    'SELECT context_id AS id FROM task_contexts WHERE task_id = ? ORDER BY context_id'
  )
  const key = (id: number): string =>
    (contextsOf.all(id) as { id: number }[]).map((row) => row.id).join()
  const previous = key(taskId)
  const children = db.prepare('SELECT id FROM tasks WHERE parent_task_id = ?').all(taskId) as {
    id: number
  }[]
  const followers = children.filter((child) => key(child.id) === previous)

  const clear = db.prepare('DELETE FROM task_contexts WHERE task_id = ?')
  const insert = db.prepare('INSERT INTO task_contexts (task_id, context_id) VALUES (?, ?)')
  for (const id of [taskId, ...followers.map((child) => child.id)]) {
    clear.run(id)
    for (const contextId of contextIds) insert.run(id, contextId)
  }
}
