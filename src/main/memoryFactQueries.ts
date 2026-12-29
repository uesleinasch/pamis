import {
  MEMORY_KINDS,
  MEMORY_RATINGS,
  MEMORY_SOURCES,
  type MemoryFact,
  type MemoryFactInput,
  type MemoryOldText,
  type MemoryRating
} from '@shared/memory'
import type { PMDoc } from '@shared/markdownToProsemirror'
import { citedFiles } from './mcp/capsule'
import { cleanFact, hasSecret, planFact, type FactPlan } from './memoryRules'
import { factId, readFacts } from './projectMemory'
import type { SqliteLike, SqliteParam } from './tagQueries'
import { readRaw, writeRaw } from './workflowPrefsStore'

const IMPORTED_KEY = 'memory_imported_pages'
const oneOf = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(', ')

export function ensureMemoryFactSchema(db: SqliteLike): void {
  for (const sql of [
    `CREATE TABLE IF NOT EXISTS memory_facts (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       text TEXT NOT NULL,
       words TEXT NOT NULL DEFAULT '[]',
       kind TEXT NOT NULL CHECK (kind IN (${oneOf(MEMORY_KINDS)})),
       source TEXT NOT NULL CHECK (source IN (${oneOf(MEMORY_SOURCES)})),
       scope TEXT NOT NULL CHECK (scope IN ('todos', 'projeto')),
       project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
       folder TEXT NOT NULL DEFAULT '',
       files TEXT NOT NULL DEFAULT '[]',
       task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
       pinned INTEGER NOT NULL DEFAULT 0,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       CHECK (scope = 'projeto' OR project_id IS NULL)
     )`,
    `CREATE TABLE IF NOT EXISTS memory_fact_history (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       fact_id INTEGER NOT NULL REFERENCES memory_facts(id) ON DELETE CASCADE,
       text TEXT NOT NULL,
       source TEXT NOT NULL,
       why TEXT,
       until DATETIME DEFAULT CURRENT_TIMESTAMP
     )`,
    `CREATE TABLE IF NOT EXISTS memory_fact_uses (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       fact_id INTEGER NOT NULL REFERENCES memory_facts(id) ON DELETE CASCADE,
       kind TEXT NOT NULL CHECK (kind IN ('entrega', ${oneOf(MEMORY_RATINGS)})),
       session_id TEXT,
       task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP
     )`,
    'CREATE INDEX IF NOT EXISTS idx_memory_facts_project ON memory_facts(project_id)',
    'CREATE INDEX IF NOT EXISTS idx_memory_fact_history_fact ON memory_fact_history(fact_id)',
    'CREATE INDEX IF NOT EXISTS idx_memory_fact_uses_fact ON memory_fact_uses(fact_id, kind)'
  ]) {
    db.prepare(sql).run()
  }
}

type FactRow = Omit<
  MemoryFact,
  'words' | 'files' | 'pinned' | 'history' | 'delivered' | 'last_delivered_at' | 'ratings'
> & { words: string; files: string; pinned: number }

function readMemory(db: SqliteLike, where: string, params: SqliteParam[]): MemoryFact[] {
  const rows = db
    .prepare(`SELECT f.* FROM memory_facts f WHERE ${where} ORDER BY f.pinned DESC, f.id DESC`)
    .all(...params) as FactRow[]
  const old = db
    .prepare(
      `SELECT h.fact_id, h.text, h.source, h.until, h.why
       FROM memory_fact_history h JOIN memory_facts f ON f.id = h.fact_id
       WHERE ${where} ORDER BY h.id DESC`
    )
    .all(...params) as (MemoryOldText & { fact_id: number })[]
  const uses = db
    .prepare(
      `SELECT u.fact_id, u.kind, COUNT(*) AS total, MAX(u.created_at) AS last
       FROM memory_fact_uses u JOIN memory_facts f ON f.id = u.fact_id
       WHERE ${where} GROUP BY u.fact_id, u.kind`
    )
    .all(...params) as {
    fact_id: number
    kind: MemoryRating | 'entrega'
    total: number
    last: string
  }[]
  const history = Map.groupBy(old, (item) => item.fact_id)
  const used = Map.groupBy(uses, (item) => item.fact_id)
  return rows.map((row) => {
    const count = (kind: MemoryRating | 'entrega'): (typeof uses)[number] | undefined =>
      used.get(row.id)?.find((item) => item.kind === kind)
    return {
      ...row,
      words: JSON.parse(row.words),
      files: JSON.parse(row.files),
      pinned: row.pinned === 1,
      history: (history.get(row.id) ?? []).map(({ text, source, until, why }) => ({
        text,
        source,
        until,
        why
      })),
      delivered: count('entrega')?.total ?? 0,
      last_delivered_at: count('entrega')?.last ?? null,
      ratings: {
        util: count('util')?.total ?? 0,
        velha: count('velha')?.total ?? 0,
        errada: count('errada')?.total ?? 0
      }
    }
  })
}

export const listMemoryFacts = (db: SqliteLike): MemoryFact[] => readMemory(db, '1 = 1', [])

/** Os que valem no projeto: os dele e os de todos. Com `null`, só os de todos. */
export const factsForProject = (db: SqliteLike, projectId: number | null): MemoryFact[] =>
  readMemory(db, "(f.scope = 'todos' OR f.project_id = ?)", [projectId])

export const getMemoryFact = (db: SqliteLike, id: number): MemoryFact | undefined =>
  readMemory(db, 'f.id = ?', [id])[0]

function insertFact(db: SqliteLike, fact: Required<MemoryFactInput>, createdAt?: string): number {
  const result = db
    .prepare(
      `INSERT INTO memory_facts
         (text, words, kind, source, scope, project_id, folder, files, task_id, pinned, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`
    )
    .run(
      fact.text,
      JSON.stringify(fact.words),
      fact.kind,
      fact.source,
      fact.project_id === null ? 'todos' : 'projeto',
      fact.project_id,
      fact.folder,
      JSON.stringify(fact.files),
      fact.task_id,
      fact.pinned ? 1 : 0,
      createdAt ?? null
    ) as { lastInsertRowid: number | bigint }
  return Number(result.lastInsertRowid)
}

export type AddResult = { kind: 'add'; id: number } | Exclude<FactPlan, { kind: 'add' }>

/** Fato igual, parecido ou acima do teto não é gravado: o resultado diz qual foi o caso. */
export function addMemoryFact(
  db: SqliteLike,
  input: MemoryFactInput,
  { distinct = false }: { distinct?: boolean } = {}
): AddResult {
  const fact = cleanFact(input)
  const plan = planFact(factsForProject(db, fact.project_id), fact, distinct)
  return plan.kind === 'add' ? { kind: 'add', id: insertFact(db, fact) } : plan
}

/** Grava o fato inteiro no lugar do atual; se o texto mudou, o antigo vai para o histórico. */
export function updateMemoryFact(
  db: SqliteLike,
  id: number,
  input: MemoryFactInput,
  why?: string
): MemoryFact | undefined {
  const fact = cleanFact(input)
  const reason = why?.replace(/\s+/g, ' ').trim() || null
  if (hasSecret(reason)) throw new Error('O motivo parece ter uma senha ou um token.')
  const before = getMemoryFact(db, id)
  if (!before) return undefined
  db.transaction(() => {
    if (before.text !== fact.text) {
      db.prepare(
        'INSERT INTO memory_fact_history (fact_id, text, source, why) VALUES (?, ?, ?, ?)'
      ).run(id, before.text, before.source, reason)
    }
    db.prepare(
      `UPDATE memory_facts
       SET text = ?, words = ?, kind = ?, source = ?, scope = ?, project_id = ?, folder = ?,
           files = ?, task_id = ?, pinned = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`
    ).run(
      fact.text,
      JSON.stringify(fact.words),
      fact.kind,
      fact.source,
      fact.project_id === null ? 'todos' : 'projeto',
      fact.project_id,
      fact.folder,
      JSON.stringify(fact.files),
      fact.task_id,
      fact.pinned ? 1 : 0,
      id
    )
  })()
  return getMemoryFact(db, id)
}

export function removeMemoryFact(db: SqliteLike, id: number): void {
  db.prepare('DELETE FROM memory_facts WHERE id = ?').run(id)
}

export function recordMemoryUse(
  db: SqliteLike,
  factIds: number[],
  kind: MemoryRating | 'entrega',
  from: { session_id?: string; task_id?: number } = {}
): void {
  const insert = db.prepare(
    `INSERT INTO memory_fact_uses (fact_id, kind, session_id, task_id)
     SELECT id, ?, ?, ? FROM memory_facts WHERE id = ?`
  )
  db.transaction(() => {
    for (const id of new Set(factIds)) {
      insert.run(kind, from.session_id ?? null, from.task_id ?? null, id)
    }
  })()
}

export interface MemoryPageSource {
  page_id: number
  project_id: number
  /** `null` quando o corpo não dá para ler: a página fica para uma próxima vez. */
  doc: PMDoc | null
}

/**
 * Copia os fatos das páginas de caderno, uma vez por página, sem mexer nelas. Texto longo entra inteiro;
 * o que parece ter senha fica só na página e volta em `refused`.
 */
export function importMemoryPages(
  db: SqliteLike,
  pages: MemoryPageSource[]
): { imported: number; refused: number; unread: number[] } {
  const done = new Set((readRaw(db, IMPORTED_KEY) as number[] | null) ?? [])
  const pending = pages.filter((page) => !done.has(page.page_id))
  const result = {
    imported: 0,
    refused: 0,
    unread: pending.filter((page) => !page.doc).map((page) => page.page_id)
  }
  const taskExists = db.prepare('SELECT 1 FROM tasks WHERE id = ?')
  db.transaction(() => {
    for (const { page_id, project_id, doc } of pending) {
      if (!doc) continue
      const known = new Set(
        factsForProject(db, project_id).flatMap((fact) =>
          [fact.text, ...fact.history.map((item) => item.text)].map(factId)
        )
      )
      for (const fact of readFacts(doc)) {
        if (known.has(fact.id)) continue
        known.add(fact.id)
        if (hasSecret(fact.text)) {
          result.refused++
          continue
        }
        const task = fact.task_id && taskExists.get(fact.task_id) ? fact.task_id : null
        insertFact(
          db,
          {
            text: fact.text,
            words: [],
            kind: 'regra',
            // Só o project_memory põe data ou task no item; o que o usuário escreve à mão vem sem elas.
            source: fact.date || fact.task_id ? 'agente' : 'usuario',
            project_id,
            folder: '',
            files: citedFiles([fact.text]).map((path) => ({ path })),
            task_id: task,
            pinned: false
          },
          fact.date ? `${fact.date} 12:00:00` : undefined
        )
        result.imported++
      }
      done.add(page_id)
    }
    writeRaw(db, IMPORTED_KEY, [...done])
  })()
  return result
}
