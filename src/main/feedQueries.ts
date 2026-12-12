import { FEED_RETENTION_DAYS, feedAnswerError, isFeedQuestion } from '@shared/feed'
import type { FeedCounts, FeedItem, FeedListFilters, PublishFeedInput } from '@shared/types'
import type { SqliteLike, SqliteParam } from './tagQueries'
import { localDateString } from '@shared/dueState'

export const FEED_DEFAULT_LIMIT = 50
export const FEED_MAX_LIMIT = 200
const TITLE_LIMIT = 200
const BODY_LIMIT = 4000

export function ensureFeedSchema(db: SqliteLike): void {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS feed_items (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       origin TEXT NOT NULL
         CHECK (origin IN ('workflow', 'time', 'prazo', 'integracao', 'mcp', 'sistema')),
       sub_origin TEXT,
       kind TEXT NOT NULL DEFAULT 'informativo'
         CHECK (kind IN ('informativo', 'confirmar', 'texto', 'permissao')),
       tone TEXT CHECK (tone IN ('aviso', 'erro')),
       title TEXT NOT NULL,
       body TEXT NOT NULL DEFAULT '',
       ask_state TEXT CHECK (ask_state IN ('aguardando', 'respondida', 'expirada')),
       answer TEXT,
       expires_at DATETIME,
       expired_reason TEXT,
       permission_tool TEXT,
       permission_input TEXT,
       permission_rule TEXT,
       task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
       workflow_id INTEGER REFERENCES workflows(id) ON DELETE SET NULL,
       run_id INTEGER REFERENCES workflow_runs(id) ON DELETE SET NULL,
       step_id INTEGER REFERENCES workflow_run_steps(id) ON DELETE SET NULL,
       node_id TEXT,
       step_label TEXT,
       team_id INTEGER REFERENCES agent_teams(id) ON DELETE SET NULL,
       member_id INTEGER REFERENCES team_members(id) ON DELETE SET NULL,
       route TEXT,
       dedupe_key TEXT,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       read_at DATETIME,
       answered_at DATETIME
     )`
  ).run()
  db.prepare('CREATE INDEX IF NOT EXISTS idx_feed_items_created ON feed_items(created_at)').run()
  db.prepare(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_items_dedupe ON feed_items(dedupe_key) WHERE dedupe_key IS NOT NULL'
  ).run()
}

const STATE_SQL = `CASE
  WHEN f.ask_state IS NOT NULL THEN f.ask_state
  WHEN f.read_at IS NULL THEN 'nao_lido'
  ELSE 'lido' END`

const SELECT_SQL = `SELECT f.id, f.origin, f.sub_origin, f.kind, f.tone, f.title, f.body,
    ${STATE_SQL} AS state, f.ask_state, f.answer, f.expires_at, f.expired_reason,
    f.permission_tool, f.permission_input, f.permission_rule,
    f.task_id, t.name AS task_name, f.workflow_id, w.name AS workflow_name,
    f.run_id, f.step_id, f.node_id, f.step_label,
    f.team_id, tm.name AS team_name, tm.color AS team_color,
    f.member_id, m.role AS member_role, m.iterative AS member_iterative,
    f.route, f.created_at, f.read_at, f.answered_at
  FROM feed_items f
  LEFT JOIN tasks t ON t.id = f.task_id
  LEFT JOIN workflows w ON w.id = f.workflow_id
  LEFT JOIN agent_teams tm ON tm.id = f.team_id
  LEFT JOIN team_members m ON m.id = f.member_id`

const SEARCH_SQL = `(f.title || ' ' || f.body || ' ' || COALESCE(f.sub_origin, '') || ' ' ||
  COALESCE(f.step_label, '') || ' ' || COALESCE(t.name, '') || ' ' || COALESCE(w.name, '') || ' ' ||
  COALESCE(tm.name, '') || ' ' || COALESCE(m.role, '')) LIKE ? ESCAPE '\\'`

interface RunResult {
  changes: number
  lastInsertRowid: number | bigint
}

const clip = (value: string | null | undefined, limit: number): string | null => {
  const text = value?.trim()
  return text ? text.slice(0, limit) : null
}

type FeedRow = Omit<FeedItem, 'member_iterative'> & { member_iterative: number | null }

const toItem = (row: FeedRow): FeedItem => ({
  ...row,
  member_iterative: row.member_iterative === 1
})

export type FeedLinks = Partial<Record<'task_id' | 'project_id' | 'workflow_id' | 'run_id', number>>

const FEED_LINK_TABLES = [
  ['task_id', 'tasks', 'Task'],
  ['project_id', 'projects', 'Projeto'],
  ['workflow_id', 'workflows', 'Workflow'],
  ['run_id', 'workflow_runs', 'Execução']
] as const

/** Mensagem do primeiro vínculo que não existe no banco, ou null. */
export function missingFeedLink(db: SqliteLike, links: FeedLinks): string | null {
  for (const [key, table, label] of FEED_LINK_TABLES) {
    const id = links[key]
    if (id !== undefined && !db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(id)) {
      return `${label} ${id} não existe.`
    }
  }
  return null
}

export function getFeedItem(db: SqliteLike, id: number): FeedItem | null {
  const row = db.prepare(`${SELECT_SQL} WHERE f.id = ?`).get(id) as FeedRow | undefined
  return row ? toItem(row) : null
}

/**
 * Devolve null quando já existe um item com o mesmo dedupe_key. Pergunta ligada a uma execução já
 * encerrada nasce expirada, como as que a execução deixou ao encerrar.
 */
export function publishFeedItem(db: SqliteLike, input: PublishFeedInput): FeedItem | null {
  const title = clip(input.title, TITLE_LIMIT)
  if (!title) throw new Error('O título do item do Feed não pode ser vazio.')
  const kind = input.kind ?? 'informativo'
  const taskId = input.task_id ?? null
  const result = db
    .prepare(
      `INSERT INTO feed_items
         (origin, sub_origin, kind, tone, title, body, ask_state, expires_at,
          permission_tool, permission_input, permission_rule, task_id, workflow_id, run_id,
          step_id, node_id, step_label, team_id, member_id, route, dedupe_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`
    )
    .run(
      input.origin,
      clip(input.sub_origin, TITLE_LIMIT),
      kind,
      input.tone ?? null,
      title,
      clip(input.body, BODY_LIMIT) ?? '',
      isFeedQuestion(kind) ? 'aguardando' : null,
      input.expires_at ?? null,
      input.permission_tool ?? null,
      input.permission_input ?? null,
      input.permission_rule ?? null,
      taskId,
      input.workflow_id ?? null,
      input.run_id ?? null,
      input.step_id ?? null,
      input.node_id ?? null,
      clip(input.step_label, TITLE_LIMIT),
      input.team_id ?? null,
      input.member_id ?? null,
      input.route ?? (taskId === null ? null : `/task/${taskId}`),
      input.dedupe_key ?? null
    ) as RunResult
  if (!result.changes) return null
  const id = Number(result.lastInsertRowid)
  db.prepare(
    `${EXPIRE_SQL} AND id = ?
       AND run_id IN (SELECT id FROM workflow_runs WHERE status IN ('ok', 'falhou', 'cancelada'))`
  ).run('A execução já tinha terminado.', id)
  return getFeedItem(db, id)
}

export function listFeedItems(db: SqliteLike, filters: FeedListFilters = {}): FeedItem[] {
  const where: string[] = []
  const params: SqliteParam[] = []
  if (filters.origin) {
    where.push('f.origin = ?')
    params.push(filters.origin)
  }
  if (filters.state) {
    where.push(`${STATE_SQL} = ?`)
    params.push(filters.state)
  }
  if (filters.unread) where.push('f.read_at IS NULL')
  if (filters.run_id !== undefined) {
    where.push('f.run_id = ?')
    params.push(filters.run_id)
  }
  if (filters.run_ids) {
    where.push(`f.run_id IN (${filters.run_ids.map(() => '?').join(', ')})`)
    params.push(...filters.run_ids)
  }
  const search = filters.search?.trim()
  if (search) {
    where.push(SEARCH_SQL)
    params.push(`%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
  }
  if (filters.from) {
    where.push('f.created_at >= datetime(?)')
    params.push(filters.from)
  }
  if (filters.to) {
    where.push('f.created_at < datetime(?)')
    params.push(filters.to)
  }
  const limit = Math.min(Math.max(filters.limit ?? FEED_DEFAULT_LIMIT, 1), FEED_MAX_LIMIT)
  const offset = Math.max(filters.offset ?? 0, 0)
  return (
    db
      .prepare(
        `${SELECT_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as FeedRow[]
  ).map(toItem)
}

export function feedCounts(db: SqliteLike): FeedCounts {
  return db
    .prepare(
      `SELECT COUNT(*) AS total,
         COALESCE(SUM(read_at IS NULL), 0) AS unread,
         COALESCE(SUM(ask_state = 'aguardando'), 0) AS pending
       FROM feed_items`
    )
    .get() as FeedCounts
}

/** ids = 'all' alcança todo o Feed. Devolve quantos itens mudaram. */
export function markFeedRead(db: SqliteLike, ids: number[] | 'all', read: boolean): number {
  const set = read ? 'read_at = CURRENT_TIMESTAMP' : 'read_at = NULL'
  const changed = read ? 'read_at IS NULL' : 'read_at IS NOT NULL'
  if (ids === 'all') {
    return (db.prepare(`UPDATE feed_items SET ${set} WHERE ${changed}`).run() as RunResult).changes
  }
  if (ids.length === 0) return 0
  return (
    db
      .prepare(
        `UPDATE feed_items SET ${set}
         WHERE ${changed} AND id IN (SELECT value FROM json_each(?))`
      )
      .run(JSON.stringify(ids)) as RunResult
  ).changes
}

export function deleteFeedItems(db: SqliteLike, ids: number[]): number {
  if (ids.length === 0) return 0
  return (
    db
      .prepare(
        `DELETE FROM feed_items
         WHERE id IN (SELECT value FROM json_each(?))
           AND NOT (COALESCE(ask_state, '') = 'aguardando' AND run_id IS NOT NULL)`
      )
      .run(JSON.stringify(ids)) as RunResult
  ).changes
}

export function answerFeedItem(db: SqliteLike, id: number, answer: string): FeedItem {
  const item = getFeedItem(db, id)
  if (!item) throw new Error(`Item ${id} do Feed não existe.`)
  const error = feedAnswerError(item.kind, answer)
  if (error) throw new Error(error)
  if (item.ask_state !== 'aguardando') {
    throw new Error(`A pergunta ${id} não espera resposta (${item.ask_state}).`)
  }
  db.prepare(
    `UPDATE feed_items
     SET answer = ?, ask_state = 'respondida', answered_at = CURRENT_TIMESTAMP,
         read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
     WHERE id = ? AND ask_state = 'aguardando'`
  ).run(item.kind === 'texto' ? answer.trim() : answer, id)
  return getFeedItem(db, id) as FeedItem
}

const EXPIRE_SQL = `UPDATE feed_items
  SET ask_state = 'expirada', expired_reason = ?, read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
  WHERE ask_state = 'aguardando'`

/** A run ou o passo acabou: as perguntas dele que ainda esperavam expiram. Devolve quantas. */
export function expireQuestions(
  db: SqliteLike,
  of: 'run_id' | 'step_id',
  id: number,
  reason: string
): number {
  return (db.prepare(`${EXPIRE_SQL} AND ${of} = ?`).run(reason, id) as RunResult).changes
}

/** Perguntas cujo prazo venceu viram expirada. Devolve os itens expirados. */
export function expireDueQuestions(db: SqliteLike, reason: string, now = new Date()): FeedItem[] {
  const ids = (
    db
      .prepare(
        `SELECT id FROM feed_items
         WHERE ask_state = 'aguardando' AND expires_at IS NOT NULL AND expires_at <= ?`
      )
      .all(sqlTime(now)) as { id: number }[]
  ).map((r) => r.id)
  if (ids.length === 0) return []
  db.prepare(`${EXPIRE_SQL} AND id IN (SELECT value FROM json_each(?))`).run(
    reason,
    JSON.stringify(ids)
  )
  return ids.map((id) => getFeedItem(db, id) as FeedItem)
}

/** O formato do CURRENT_TIMESTAMP do SQLite (UTC), para comparar com as colunas DATETIME. */
export const sqlTime = (date: Date): string => date.toISOString().slice(0, 19).replace('T', ' ')

/** Não lidos e perguntas aguardando ficam sempre; o resto some 30 dias depois de lido/respondido. */
export function pruneFeed(db: SqliteLike): number {
  return (
    db
      .prepare(
        `DELETE FROM feed_items
         WHERE read_at IS NOT NULL
           AND COALESCE(ask_state, '') <> 'aguardando'
           AND MAX(read_at, COALESCE(answered_at, read_at)) < datetime('now', ?)`
      )
      .run(`-${FEED_RETENTION_DAYS} days`) as RunResult
  ).changes
}

export type SyncIntegration = 'Notion' | 'Jira' | 'Google'

const SETTINGS_SECTION: Record<SyncIntegration, string> = {
  Notion: 'notion',
  Jira: 'jira',
  Google: 'google'
}

/** No máximo um item por integração por hora: sem rede, cada task gravada falharia de novo. */
export function syncErrorFeedInput(
  integration: SyncIntegration,
  message: string,
  now = new Date()
): PublishFeedInput {
  return {
    origin: 'integracao',
    sub_origin: integration,
    tone: 'erro',
    title: `Erro ao sincronizar com o ${integration}`,
    body: message,
    route: `/settings?section=${SETTINGS_SECTION[integration]}`,
    dedupe_key: `sync:${integration}:${now.toISOString().slice(0, 13)}`
  }
}

/** Um aviso por dia: o backup automático tenta de hora em hora. */
export function autoBackupFailedFeedInput(message: string, now = new Date()): PublishFeedInput {
  return {
    origin: 'sistema',
    sub_origin: 'Backup',
    tone: 'erro',
    title: 'O backup automático falhou',
    body: message,
    route: '/settings?section=backup',
    dedupe_key: `backup:auto-falhou:${localDateString(now)}`
  }
}
