import type { HistoryFile } from '@shared/types'
import { findingKey, type Finding, type FindingCheck, type FindingCheckKind } from './findingRules'
import type { SqliteLike, SqliteParam } from './tagQueries'

export function ensureFindingSchema(db: SqliteLike): void {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS task_findings (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       task_id INTEGER NOT NULL,
       source_task_id INTEGER,
       agent TEXT NOT NULL,
       session_id TEXT,
       text TEXT NOT NULL,
       files TEXT NOT NULL,
       symbols TEXT NOT NULL,
       snippet TEXT,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
       FOREIGN KEY (source_task_id) REFERENCES tasks(id) ON DELETE SET NULL
     )`
  ).run()
  db.prepare(
    `CREATE TABLE IF NOT EXISTS task_finding_checks (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       finding_id INTEGER NOT NULL,
       kind TEXT NOT NULL CHECK (kind IN ('proved', 'checked', 'contradicted')),
       agent TEXT NOT NULL,
       session_id TEXT,
       proof TEXT,
       files TEXT NOT NULL,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       FOREIGN KEY (finding_id) REFERENCES task_findings(id) ON DELETE CASCADE
     )`
  ).run()
  for (const [table, column] of [
    ['task_findings', 'task_id'],
    ['task_findings', 'source_task_id'],
    ['task_finding_checks', 'finding_id']
  ]) {
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_${table}_${column} ON ${table}(${column})`).run()
  }
}

type Row<T, K extends keyof T> = Omit<T, K> & Record<K, string>

const FAMILY = 'SELECT id FROM tasks WHERE id = ? OR parent_task_id = ?'

/**
 * Os achados da task pai: os gravados nela, os que uma subtarefa trouxe de quando era task solta e os
 * feitos a partir de uma task da família, mesmo gravados numa pai antiga. Mudar de pai não esconde nada.
 */
export function listFindings(db: SqliteLike, rootId: number): Finding[] {
  return readFindings(db, `f.task_id IN (${FAMILY}) OR f.source_task_id IN (${FAMILY})`, [
    rootId,
    rootId,
    rootId,
    rootId
  ])
}

export function getFindingById(db: SqliteLike, id: number): Finding | undefined {
  return readFindings(db, 'f.id = ?', [id])[0]
}

/** De qualquer task: o caminho é relativo, então quem chama filtra pela pasta ou pelo projeto. */
export function listFileFindings(db: SqliteLike, path: string): Finding[] {
  return readFindings(
    db,
    `EXISTS (SELECT 1 FROM json_each(f.files) j WHERE json_extract(j.value, '$.path') = ?)`,
    [path]
  )
}

function readFindings(db: SqliteLike, where: string, params: SqliteParam[]): Finding[] {
  const rows = db
    .prepare(`SELECT f.* FROM task_findings f WHERE ${where} ORDER BY f.id`)
    .all(...params) as Row<Omit<Finding, 'checks'>, 'files' | 'symbols'>[]
  const checks = db
    .prepare(
      `SELECT c.* FROM task_finding_checks c JOIN task_findings f ON f.id = c.finding_id
       WHERE ${where}
       ORDER BY c.id`
    )
    .all(...params) as (Row<FindingCheck, 'files'> & { finding_id: number })[]
  const byFinding = new Map<number, FindingCheck[]>()
  for (const { finding_id, kind, agent, session_id, proof, files, created_at } of checks) {
    const check = { kind, agent, session_id, proof, files: JSON.parse(files), created_at }
    byFinding.set(finding_id, [...(byFinding.get(finding_id) ?? []), check])
  }
  return rows.map((row) => ({
    ...row,
    files: JSON.parse(row.files),
    symbols: JSON.parse(row.symbols),
    checks: byFinding.get(row.id) ?? []
  }))
}

export interface NewFinding {
  task_id: number
  source_task_id: number
  agent: string
  session_id?: string
  text: string
  files: HistoryFile[]
  symbols?: string[]
  snippet?: string
}

export function addFinding(db: SqliteLike, input: NewFinding): { id: number; created: boolean } {
  const key = findingKey(input.text, input.files)
  const same = listFindings(db, input.task_id).find(
    (finding) => findingKey(finding.text, finding.files) === key
  )
  if (same) return { id: same.id, created: false }
  const result = db
    .prepare(
      `INSERT INTO task_findings
         (task_id, source_task_id, agent, session_id, text, files, symbols, snippet)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.task_id,
      input.source_task_id,
      input.agent,
      input.session_id ?? null,
      input.text,
      JSON.stringify(input.files),
      JSON.stringify(input.symbols ?? []),
      input.snippet || null
    ) as { lastInsertRowid: number | bigint }
  return { id: Number(result.lastInsertRowid), created: true }
}

export interface NewFindingCheck {
  finding_id: number
  kind: FindingCheckKind
  agent: string
  session_id?: string
  proof?: string
  files: HistoryFile[]
}

export function addFindingCheck(db: SqliteLike, input: NewFindingCheck): void {
  db.prepare(
    `INSERT INTO task_finding_checks (finding_id, kind, agent, session_id, proof, files)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    input.finding_id,
    input.kind,
    input.agent,
    input.session_id ?? null,
    input.proof || null,
    JSON.stringify(input.files)
  )
}
