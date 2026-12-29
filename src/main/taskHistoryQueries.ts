import type {
  AddTaskHistoryInput,
  HistoryFile,
  TaskHistoryEntryKind,
  TaskHistoryItem,
  TaskHistoryOrigin,
  TaskStatus
} from '@shared/types'
import type { SqliteLike, SqliteParam } from './tagQueries'

export const TASK_HISTORY_ENTRY_KINDS: readonly TaskHistoryEntryKind[] = [
  'checkpoint',
  'operation',
  'note'
]
export const SESSION_OPENED_SUMMARY = 'Sessão de trabalho aberta'
export const TASK_HISTORY_TEXT_LIMIT = 4000
export const TASK_HISTORY_DECISION_LIMITS = { count: 5, text: 240 }
export const TASK_HISTORY_DEFAULT_LIMIT = 50
export const TASK_HISTORY_MAX_LIMIT = 200

export function ensureTaskHistorySchema(db: SqliteLike): void {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS task_history (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       task_id INTEGER NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN ('checkpoint', 'operation', 'note')),
       origin TEXT NOT NULL CHECK (origin IN ('app', 'mcp')),
       summary TEXT NOT NULL,
       done TEXT,
       remaining TEXT,
       task_status TEXT,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
     )`
  ).run()
  db.prepare(
    'CREATE INDEX IF NOT EXISTS idx_task_history_task ON task_history(task_id, created_at)'
  ).run()
  const columns = db.prepare("PRAGMA table_info('task_history')").all() as { name: string }[]
  if (!columns.some((column) => column.name === 'session_id')) {
    db.prepare('ALTER TABLE task_history ADD COLUMN session_id TEXT').run()
  }
  if (!columns.some((column) => column.name === 'body')) {
    db.prepare('ALTER TABLE task_history ADD COLUMN body TEXT').run()
  }
  if (!columns.some((column) => column.name === 'files')) {
    db.prepare('ALTER TABLE task_history ADD COLUMN files TEXT').run()
  }
  if (!columns.some((column) => column.name === 'decisions')) {
    db.prepare('ALTER TABLE task_history ADD COLUMN decisions TEXT').run()
  }
  if (!columns.some((column) => column.name === 'corrections')) {
    db.prepare('ALTER TABLE task_history ADD COLUMN corrections TEXT').run()
  }
}

export function ensureNotesChangedAt(db: SqliteLike): void {
  const columns = db.prepare("PRAGMA table_info('tasks')").all() as { name: string }[]
  if (!columns.some((column) => column.name === 'notes_changed_at')) {
    db.prepare('ALTER TABLE tasks ADD COLUMN notes_changed_at DATETIME').run()
  }
  db.prepare(
    `CREATE TRIGGER IF NOT EXISTS tasks_notes_changed_at AFTER UPDATE OF notes ON tasks
     WHEN NEW.notes IS NOT OLD.notes
     BEGIN
       UPDATE tasks SET notes_changed_at = CURRENT_TIMESTAMP WHERE id = NEW.id;
     END`
  ).run()
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed.slice(0, TASK_HISTORY_TEXT_LIMIT) : null
}

function toJson(items: unknown[] | undefined): string | null {
  return items?.length ? JSON.stringify(items) : null
}

function textsToJson(items: string[] | undefined): string | null {
  return toJson([
    ...new Set(items?.map((item) => item.replace(/\s+/g, ' ').trim()).filter(Boolean))
  ])
}

function parseList(json: string | null): unknown[] {
  try {
    const value: unknown = JSON.parse(json ?? '[]')
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}

const optionalText = (value: unknown): boolean => value === undefined || typeof value === 'string'

function isHistoryFile(value: unknown): value is HistoryFile {
  const file = value as HistoryFile | null
  return typeof file?.path === 'string' && optionalText(file.why) && optionalText(file.version)
}

const parseTexts = (json: string | null): string[] =>
  parseList(json).filter((item) => typeof item === 'string')

type HistoryRow = Omit<TaskHistoryItem, 'files' | 'decisions' | 'corrections'> & {
  files: string | null
  decisions: string | null
  corrections: string | null
}

function toItem({
  files: filesJson,
  decisions: decisionsJson,
  corrections: correctionsJson,
  ...row
}: HistoryRow): TaskHistoryItem {
  const files = parseList(filesJson).filter(isHistoryFile)
  const decisions = parseTexts(decisionsJson)
  const corrections = parseTexts(correctionsJson)
  return {
    ...row,
    ...(files.length > 0 && { files }),
    ...(decisions.length > 0 && { decisions }),
    ...(corrections.length > 0 && { corrections })
  }
}

export interface TaskLessons {
  task_id: number
  decisions: string[]
  corrections: string[]
}

/** As decisões e correções gravadas nas tasks, da entrada mais nova para a mais antiga. */
export function listLessons(db: SqliteLike, taskIds: number[]): TaskLessons[] {
  const rows = db
    .prepare(
      `SELECT task_id, decisions, corrections FROM task_history
       WHERE task_id IN (${taskIds.map(() => '?').join(', ')})
         AND (decisions IS NOT NULL OR corrections IS NOT NULL)
       ORDER BY created_at DESC, id DESC`
    )
    .all(...taskIds) as { task_id: number; decisions: string | null; corrections: string | null }[]
  return rows.map((row) => ({
    task_id: row.task_id,
    decisions: parseTexts(row.decisions),
    corrections: parseTexts(row.corrections)
  }))
}

export function listHistoryFiles(
  db: SqliteLike
): { task_id: number; files: HistoryFile[]; at: string }[] {
  const rows = db
    .prepare('SELECT task_id, files, created_at AS at FROM task_history WHERE files IS NOT NULL')
    .all() as { task_id: number; files: string; at: string }[]
  return rows.map((row) => ({ ...row, files: parseList(row.files).filter(isHistoryFile) }))
}

export function addTaskHistoryEntry(
  db: SqliteLike,
  input: AddTaskHistoryInput,
  origin: TaskHistoryOrigin
): number {
  const summary = clean(input.summary)
  if (!summary) throw new Error('O resumo da entrada de histórico não pode ser vazio.')
  const result = db
    .prepare(
      `INSERT INTO task_history
         (task_id, kind, origin, summary, done, remaining, session_id, body, files, decisions,
          corrections, task_status)
       SELECT id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, status FROM tasks WHERE id = ?`
    )
    .run(
      input.kind ?? 'checkpoint',
      origin,
      summary,
      clean(input.done),
      clean(input.remaining),
      clean(input.session_id),
      input.body ?? null,
      toJson(input.files),
      textsToJson(input.decisions),
      textsToJson(input.corrections),
      input.task_id
    ) as { changes: number | bigint; lastInsertRowid: number | bigint }
  if (Number(result.changes) === 0) throw new Error(`Task ${input.task_id} não existe.`)
  return Number(result.lastInsertRowid)
}

export interface TaskHistoryQuery {
  taskId: number
  includeSubtasks?: boolean
  limit?: number
  before?: string
  withBody?: boolean
}

const SCOPE_SELF = 't.id = ?'
const SCOPE_WITH_SUBTASKS = '(t.id = ? OR t.parent_task_id = ?)'

export function listTaskHistory(db: SqliteLike, query: TaskHistoryQuery): TaskHistoryItem[] {
  const scope = query.includeSubtasks ? SCOPE_WITH_SUBTASKS : SCOPE_SELF
  const scopeParams: SqliteParam[] = query.includeSubtasks
    ? [query.taskId, query.taskId]
    : [query.taskId]
  const limit = Math.min(
    Math.max(1, Math.trunc(query.limit ?? TASK_HISTORY_DEFAULT_LIMIT)),
    TASK_HISTORY_MAX_LIMIT
  )
  const beforeClause = query.before ? 'WHERE created_at < ?' : ''
  const params: SqliteParam[] = [...scopeParams, ...scopeParams]
  if (query.before) params.push(query.before)
  params.push(limit)
  const bodyColumn = query.withBody ? ', body' : ''

  const rows = db
    .prepare(
      `SELECT id, task_id, task_name, kind, origin, summary, done, remaining,
              from_status, to_status, created_at, session_id, files, decisions,
              corrections${bodyColumn}
       FROM (
         SELECT h.id AS id, h.task_id AS task_id, t.name AS task_name, h.kind AS kind,
                h.origin AS origin, h.summary AS summary, h.done AS done,
                h.remaining AS remaining, NULL AS from_status, h.task_status AS to_status,
                h.created_at AS created_at, 1 AS source_order, h.session_id AS session_id,
                h.body AS body, h.files AS files, h.decisions AS decisions,
                h.corrections AS corrections
         FROM task_history h JOIN tasks t ON t.id = h.task_id
         WHERE ${scope}
         UNION ALL
         SELECT e.id, e.task_id, t.name, 'status', NULL, NULL, NULL, NULL,
                e.from_status, e.to_status, e.changed_at, 0, NULL, NULL, NULL, NULL, NULL
         FROM task_status_events e JOIN tasks t ON t.id = e.task_id
         WHERE ${scope}
       )
       ${beforeClause}
       ORDER BY created_at DESC, source_order DESC, id DESC
       LIMIT ?`
    )
    .all(...params) as HistoryRow[]
  return rows.map(toItem)
}

export function getLastCheckpoint(
  db: SqliteLike,
  taskId: number,
  includeSubtasks = false,
  having?: 'files' | 'decisions' | 'corrections'
): TaskHistoryItem | null {
  const scope = includeSubtasks ? SCOPE_WITH_SUBTASKS : SCOPE_SELF
  const params: SqliteParam[] = includeSubtasks ? [taskId, taskId] : [taskId]
  const row = db
    .prepare(
      `SELECT h.id AS id, h.task_id AS task_id, t.name AS task_name, h.kind AS kind,
              h.origin AS origin, h.summary AS summary, h.done AS done,
              h.remaining AS remaining, NULL AS from_status, h.task_status AS to_status,
              h.created_at AS created_at, h.session_id AS session_id, h.files AS files,
              h.decisions AS decisions, h.corrections AS corrections
       FROM task_history h JOIN tasks t ON t.id = h.task_id
       WHERE h.kind = 'checkpoint' AND ${scope} ${having ? `AND h.${having} IS NOT NULL` : ''}
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT 1`
    )
    .get(...params)
  return row ? toItem(row as HistoryRow) : null
}

export function lastCheckpointsFor(
  db: SqliteLike,
  taskIds: number[]
): Map<number, TaskHistoryItem> {
  const ids = [...new Set(taskIds)]
  if (ids.length === 0) return new Map()
  const rows = db
    .prepare(
      `SELECT h.id AS id, h.task_id AS task_id, t.name AS task_name, h.kind AS kind,
              h.origin AS origin, h.summary AS summary, h.done AS done,
              h.remaining AS remaining, NULL AS from_status, h.task_status AS to_status,
              h.created_at AS created_at, h.session_id AS session_id
       FROM task_history h JOIN tasks t ON t.id = h.task_id
       WHERE h.task_id IN (${ids.map(() => '?').join(', ')})
         AND h.id = (
           SELECT last.id FROM task_history last
           WHERE last.task_id = h.task_id AND last.kind = 'checkpoint'
           ORDER BY last.created_at DESC, last.id DESC
           LIMIT 1
         )`
    )
    .all(...ids) as TaskHistoryItem[]
  return new Map(rows.map((row) => [row.task_id, row]))
}

export interface LastSession {
  session_id: string
  task_id: number
  created_at: string
}

/** A sessão do cliente que por último escreveu no histórico da task (ou de uma subtarefa). */
export function getLastSession(
  db: SqliteLike,
  taskId: number,
  includeSubtasks = false
): LastSession | null {
  const scope = includeSubtasks ? SCOPE_WITH_SUBTASKS : SCOPE_SELF
  const params: SqliteParam[] = includeSubtasks ? [taskId, taskId] : [taskId]
  const row = db
    .prepare(
      `SELECT h.session_id AS session_id, h.task_id AS task_id, h.created_at AS created_at
       FROM task_history h JOIN tasks t ON t.id = h.task_id
       WHERE h.session_id IS NOT NULL AND ${scope}
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT 1`
    )
    .get(...params)
  return (row as LastSession | undefined) ?? null
}

export interface SessionOpening {
  task_id: number
  opened_at: string
}

export interface SessionTask {
  id: number
  name: string
  status: TaskStatus
  parent_task_id: number | null
}

/** As tasks ainda abertas em que a sessão deu work_session start. */
export function listSessionTasks(db: SqliteLike, sessionId: string): SessionTask[] {
  return db
    .prepare(
      `SELECT t.id, t.name, t.status, t.parent_task_id FROM tasks t
       WHERE t.status != 'finalizada' AND t.is_archived = 0 AND EXISTS (
         SELECT 1 FROM task_history h
         WHERE h.task_id = t.id AND h.session_id = ? AND h.kind = 'operation' AND h.summary = ?)
       ORDER BY t.id`
    )
    .all(sessionId, SESSION_OPENED_SUMMARY) as SessionTask[]
}

/** A última abertura (work_session start) da sessão na task, na pai e em cada subtarefa. */
export function listSessionOpenings(
  db: SqliteLike,
  taskId: number,
  sessionId: string
): SessionOpening[] {
  return db
    .prepare(
      `SELECT h.task_id AS task_id, MAX(h.created_at) AS opened_at
       FROM task_history h JOIN tasks t ON t.id = h.task_id
       WHERE h.session_id = ? AND h.kind = 'operation' AND h.summary = ?
         AND (${SCOPE_WITH_SUBTASKS} OR t.id = (SELECT parent_task_id FROM tasks WHERE id = ?))
       GROUP BY h.task_id`
    )
    .all(sessionId, SESSION_OPENED_SUMMARY, taskId, taskId, taskId) as SessionOpening[]
}
