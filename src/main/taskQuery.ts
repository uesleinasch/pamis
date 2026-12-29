import type { TaskListFilters, TaskSort } from '@shared/types'

const ORDER_BY: Record<TaskSort, string> = {
  updated: 't.updated_at DESC',
  due_date: 't.due_date IS NULL, t.due_date ASC',
  archived: 't.archived_at IS NULL, t.archived_at DESC, t.id DESC',
  name: 't.name COLLATE NOCASE ASC, t.id ASC',
  total_time: 't.total_seconds DESC, t.id DESC',
  sequence: 't.sequence IS NULL, t.sequence ASC, t.updated_at DESC, t.id DESC',
  status_changed: 'julianday(COALESCE(t.status_changed_at, t.updated_at)) ASC, t.id ASC'
}

export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`)
}

export function buildTaskListWhere(filters: TaskListFilters): {
  clause: string
  params: unknown[]
} {
  const conditions = ['t.is_archived = ?', 't.parent_task_id IS NULL']
  const params: unknown[] = [filters.archived ? 1 : 0]

  if (filters.status && filters.status !== 'all') {
    conditions.push('t.status = ?')
    params.push(filters.status)
  }

  if (filters.category && filters.category !== 'all') {
    conditions.push('t.category = ?')
    params.push(filters.category)
  }

  if (filters.projectId === 'none') {
    conditions.push('t.project_id IS NULL')
  } else if (typeof filters.projectId === 'number') {
    conditions.push('t.project_id = ?')
    params.push(filters.projectId)
  }

  if (filters.teamId === 'none') {
    conditions.push('t.team_id IS NULL')
  } else if (typeof filters.teamId === 'number') {
    conditions.push('t.team_id = ?')
    params.push(filters.teamId)
  }

  if (typeof filters.tagId === 'number') {
    conditions.push('EXISTS (SELECT 1 FROM task_tags tt WHERE tt.task_id = t.id AND tt.tag_id = ?)')
    params.push(filters.tagId)
  }

  if (typeof filters.contextId === 'number') {
    conditions.push(
      'EXISTS (SELECT 1 FROM task_contexts tc WHERE tc.task_id = t.id AND tc.context_id = ?)'
    )
    params.push(filters.contextId)
  }

  const search = filters.search?.trim()
  if (search) {
    const pattern = `%${escapeLike(search)}%`
    const id = /^#?(\d+)$/.exec(search)?.[1]
    if (id) {
      conditions.push("(t.id = ? OR t.name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')")
      params.push(Number(id), pattern, pattern)
    } else {
      conditions.push("(t.name LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')")
      params.push(pattern, pattern)
    }
  }

  if (filters.blockedOnly) {
    conditions.push(`EXISTS (
      SELECT 1 FROM task_dependencies d
      JOIN tasks dep ON dep.id = d.depends_on_task_id
      WHERE d.task_id = t.id AND dep.status != 'finalizada'
    )`)
  }

  if (filters.dueAfter) {
    conditions.push('t.due_date IS NOT NULL AND t.due_date >= ?')
    params.push(filters.dueAfter)
  }

  if (filters.dueBefore) {
    conditions.push('t.due_date IS NOT NULL AND t.due_date <= ?')
    params.push(filters.dueBefore)
  }

  if (filters.archivedAfter) {
    conditions.push("t.archived_at IS NOT NULL AND date(t.archived_at, 'localtime') >= ?")
    params.push(filters.archivedAfter)
  }

  if (filters.archivedBefore) {
    conditions.push("t.archived_at IS NOT NULL AND date(t.archived_at, 'localtime') < ?")
    params.push(filters.archivedBefore)
  }

  if (filters.overdueAt) {
    conditions.push(
      't.due_date IS NOT NULL AND (substr(t.due_date, 1, 10) < ? OR (substr(t.due_date, 1, 10) = ? AND t.due_time IS NOT NULL AND t.due_time < ?))'
    )
    params.push(filters.overdueAt.date, filters.overdueAt.date, filters.overdueAt.time)
  }

  if (filters.energy) {
    conditions.push('t.energy_level = ?')
    params.push(filters.energy)
  }

  if (filters.excludeStatus && filters.excludeStatus.length > 0) {
    conditions.push(`t.status NOT IN (${filters.excludeStatus.map(() => '?').join(', ')})`)
    params.push(...filters.excludeStatus)
  }

  if (typeof filters.staleDays === 'number' && filters.staleDays > 0) {
    conditions.push("julianday(COALESCE(t.status_changed_at, t.updated_at)) < julianday('now', ?)")
    params.push(`-${Math.floor(filters.staleDays)} days`)
  }

  return { clause: conditions.join(' AND '), params }
}

export function buildTaskListQuery(
  columns: string,
  filters: TaskListFilters
): { sql: string; params: unknown[] } {
  const { clause, params } = buildTaskListWhere(filters)
  const orderBy = ORDER_BY[filters.sort as TaskSort] ?? ORDER_BY.updated

  let sql = `
    SELECT ${columns}
    FROM tasks t
    LEFT JOIN projects p ON t.project_id = p.id
    WHERE ${clause}
    ORDER BY ${orderBy}
  `

  if (typeof filters.limit === 'number') {
    if (typeof filters.offset === 'number') {
      sql += ' LIMIT ? OFFSET ?'
      params.push(filters.limit, filters.offset)
    } else {
      sql += ' LIMIT ?'
      params.push(filters.limit)
    }
  }

  return { sql, params }
}

export function buildTaskIdsQuery(filters: TaskListFilters): { sql: string; params: unknown[] } {
  const { clause, params } = buildTaskListWhere(filters)
  return { sql: `SELECT t.id FROM tasks t WHERE ${clause} ORDER BY t.id`, params }
}

export function buildTaskTotalsQuery(filters: TaskListFilters): {
  sql: string
  params: unknown[]
} {
  const { clause, params } = buildTaskListWhere(filters)
  return {
    sql: `SELECT COUNT(*) AS count, COALESCE(SUM(t.total_seconds), 0) AS seconds FROM tasks t WHERE ${clause}`,
    params
  }
}

export function buildTaskCountQuery(filters: TaskListFilters): {
  sql: string
  params: unknown[]
} {
  const { clause, params } = buildTaskListWhere(filters)

  return {
    sql: `
      SELECT COUNT(*) as total
      FROM tasks t
      WHERE ${clause}
    `,
    params
  }
}

export function buildTaskStatusCountQuery(filters: TaskListFilters): {
  sql: string
  params: unknown[]
} {
  const { clause, params } = buildTaskListWhere({ ...filters, status: 'all' })

  return {
    sql: `
      SELECT t.status as status, COUNT(*) as total
      FROM tasks t
      WHERE ${clause}
      GROUP BY t.status
    `,
    params
  }
}
