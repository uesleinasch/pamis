import { ACTIONABLE_STATUSES, type SequenceOwner } from '@shared/sequence'
import type { SqliteLike } from './tagQueries'

export const SUBTASK_ORDER = 't.sequence IS NULL, t.sequence, t.created_at, t.id'

export const NEXT_IN_SEQUENCE = `
    SELECT s.id FROM tasks s
    WHERE s.project_id = p.id AND s.parent_task_id IS NULL AND s.sequence IS NOT NULL
      AND COALESCE(s.is_archived, 0) = 0
      AND s.status IN (${ACTIONABLE_STATUSES.map((status) => `'${status}'`).join(', ')})
      AND NOT EXISTS (
        SELECT 1 FROM task_dependencies sd JOIN tasks sb ON sb.id = sd.depends_on_task_id
        WHERE sd.task_id = s.id AND sb.status <> 'finalizada'
      )
    ORDER BY s.sequence, s.id LIMIT 1`

export function ensureSequenceSchema(db: SqliteLike): void {
  const columns = db.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
  if (!columns.some((column) => column.name === 'sequence')) {
    db.prepare('ALTER TABLE tasks ADD COLUMN sequence INTEGER').run()
  }
  db.prepare(
    `CREATE TRIGGER IF NOT EXISTS tasks_sequence_follows_owner
     AFTER UPDATE OF project_id, parent_task_id ON tasks
     WHEN NEW.sequence IS NOT NULL AND (
       NEW.parent_task_id IS NOT OLD.parent_task_id
       OR (NEW.parent_task_id IS NULL AND NEW.project_id IS NOT OLD.project_id)
     )
     BEGIN
       UPDATE tasks SET sequence = NULL WHERE id = NEW.id;
     END`
  ).run()
}

interface Member {
  id: number
  status: string
  sequence: number | null
}

function members(db: SqliteLike, owner: SequenceOwner): Member[] {
  const where =
    owner.kind === 'task' ? 't.parent_task_id = ?' : 't.project_id = ? AND t.parent_task_id IS NULL'
  return db
    .prepare(
      `SELECT t.id, t.status, t.sequence FROM tasks t
       WHERE ${where} AND COALESCE(t.is_archived, 0) = 0 ORDER BY ${SUBTASK_ORDER}`
    )
    .all(owner.id) as Member[]
}

export function sequenceIds(db: SqliteLike, owner: SequenceOwner): number[] {
  return members(db, owner)
    .filter(
      (task) => owner.kind === 'task' || (task.sequence !== null && task.status !== 'finalizada')
    )
    .map((task) => task.id)
}

export function setSequence(db: SqliteLike, owner: SequenceOwner, ids: number[]): void {
  const current = members(db, owner)
  const known = new Set(current.map((task) => task.id))
  const chosen = new Set(ids)
  if (chosen.size !== ids.length) throw new Error('A ordem repete uma tarefa.')
  const stranger = ids.find((id) => !known.has(id))
  if (stranger !== undefined) {
    throw new Error(
      owner.kind === 'task'
        ? `A tarefa #${stranger} não é subtarefa de #${owner.id}.`
        : `A tarefa #${stranger} não está neste projeto, é subtarefa ou está arquivada.`
    )
  }

  const order = [...ids]
  const placed = current.filter((task) => owner.kind === 'task' || task.sequence !== null)
  placed.forEach((task, index) => {
    const stays = owner.kind === 'task' || task.status === 'finalizada'
    if (stays && !chosen.has(task.id)) order.splice(index, 0, task.id)
  })

  const write = db.prepare('UPDATE tasks SET sequence = ? WHERE id = ?')
  db.transaction(() => {
    for (const task of placed) if (!order.includes(task.id)) write.run(null, task.id)
    order.forEach((id, index) => write.run(index + 1, id))
  })()
}

function ownerOf(db: SqliteLike, taskId: number): SequenceOwner {
  const task = db
    .prepare('SELECT parent_task_id, project_id FROM tasks WHERE id = ?')
    .get(taskId) as { parent_task_id: number | null; project_id: number | null } | undefined
  if (!task) throw new Error(`A tarefa #${taskId} não existe.`)
  if (task.parent_task_id) return { kind: 'task', id: task.parent_task_id }
  if (task.project_id) return { kind: 'project', id: task.project_id }
  throw new Error('A tarefa precisa estar num projeto ou ser subtarefa para ter ordem.')
}

export function placeInSequence(
  db: SqliteLike,
  taskId: number,
  position: number | null
): SequenceOwner {
  const owner = ownerOf(db, taskId)
  if (position === null && owner.kind === 'task') {
    throw new Error('Subtarefa sempre faz parte da ordem: mude a posição dela.')
  }
  const order = sequenceIds(db, owner).filter((id) => id !== taskId)
  if (position !== null) order.splice(position - 1, 0, taskId)
  setSequence(db, owner, order)
  return owner
}
