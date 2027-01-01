import {
  MEMORY_KINDS,
  MEMORY_ORIGINS,
  MEMORY_RATINGS,
  MEMORY_SOURCES,
  hasSecret,
  isIdle,
  type MemoryFact,
  type MemoryFactInput,
  type MemoryOldText,
  type MemoryRating
} from '@shared/memory'
import type { PMDoc } from '@shared/markdownToProsemirror'
import type { HistoryFile } from '@shared/types'
import { citedFiles } from './mcp/capsule'
import { cleanFact, flat, planFact, type FactPlan } from './memoryRules'
import { factId, readFacts } from './projectMemory'
import type { SqliteLike, SqliteParam } from './tagQueries'
import { WORK_FILE_LIMITS, filesToSave, refreshFiles } from './workFiles'
import { readRaw, writeRaw } from './workflowPrefsStore'

/** O canal da entrega; nulo na nota e nas linhas de antes da coluna. */
export const MEMORY_VIAS = ['arquivo', 'inicio', 'subagente', 'capsula'] as const
export type MemoryVia = (typeof MEMORY_VIAS)[number]

const IMPORTED_KEY = 'memory_imported_pages'
const oneOf = (values: readonly string[]): string => values.map((value) => `'${value}'`).join(', ')

const VIA_COLUMN = `via TEXT CHECK (via IN (${oneOf(MEMORY_VIAS)}))`
/** 1 na entrega que só aconteceu porque o fato nasceu numa task vizinha; `via` segue dizendo o canal. */
const NEIGHBOR_COLUMN = 'neighbor INTEGER NOT NULL DEFAULT 0'

export function ensureMemoryFactSchema(db: SqliteLike): void {
  const queue = db.prepare("PRAGMA table_info('memory_suggestions')").all() as { name: string }[]
  if (queue.length > 0 && !queue.some((column) => column.name === 'origin')) {
    db.prepare('DROP TABLE memory_suggestions').run()
  }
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
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       ${VIA_COLUMN},
       ${NEIGHBOR_COLUMN}
     )`,
    `CREATE TABLE IF NOT EXISTS memory_suggestions (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       text TEXT NOT NULL,
       words TEXT NOT NULL DEFAULT '[]',
       kind TEXT NOT NULL CHECK (kind IN (${oneOf(MEMORY_KINDS)})),
       origin TEXT NOT NULL CHECK (origin IN (${oneOf(MEMORY_ORIGINS)})),
       project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
       folder TEXT NOT NULL DEFAULT '',
       files TEXT NOT NULL DEFAULT '[]',
       task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
       concluded_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
       expires_at DATETIME NOT NULL
     )`,
    'CREATE INDEX IF NOT EXISTS idx_memory_facts_project ON memory_facts(project_id)',
    'CREATE INDEX IF NOT EXISTS idx_memory_fact_history_fact ON memory_fact_history(fact_id)',
    'CREATE INDEX IF NOT EXISTS idx_memory_fact_uses_fact ON memory_fact_uses(fact_id, kind)'
  ]) {
    db.prepare(sql).run()
  }
  const uses = db.prepare("PRAGMA table_info('memory_fact_uses')").all() as { name: string }[]
  for (const column of [VIA_COLUMN, NEIGHBOR_COLUMN]) {
    if (uses.some(({ name }) => column.startsWith(`${name} `))) continue
    db.prepare(`ALTER TABLE memory_fact_uses ADD COLUMN ${column}`).run()
  }
}

type FactRow = Omit<
  MemoryFact,
  | 'words'
  | 'files'
  | 'pinned'
  | 'history'
  | 'delivered'
  | 'last_delivered_at'
  | 'last_useful_at'
  | 'ratings'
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
      last_useful_at: count('util')?.last ?? null,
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

export type DeliverableFact = Pick<
  MemoryFact,
  'id' | 'text' | 'kind' | 'folder' | 'files' | 'task_id' | 'pinned' | 'last_useful_at'
> & {
  idle: boolean
  /** A última nota desde o último sinal de vida é 'velha' ou 'errada'. */
  disliked: boolean
  /** Só entrou por ter nascido numa task vizinha. */
  neighbor?: boolean
}

/** Os que podem chegar ao agente sem ele pedir: com prova ou do usuário, e que valem no projeto. */
export function deliverableFacts(
  db: SqliteLike,
  projectId: number | null,
  now = new Date()
): DeliverableFact[] {
  const rows = db
    .prepare(
      `SELECT id, text, kind, folder, files, task_id, pinned, updated_at,
              (SELECT MAX(created_at) FROM memory_fact_uses
               WHERE fact_id = f.id AND kind = 'util') AS last_useful_at,
              (SELECT kind FROM memory_fact_uses
               WHERE fact_id = f.id AND kind IN (${oneOf(MEMORY_RATINGS)})
                 AND created_at >= f.updated_at
               ORDER BY id DESC LIMIT 1) AS rating
       FROM memory_facts f
       WHERE source <> 'agente' AND (scope = 'todos' OR project_id = ?)
       ORDER BY pinned DESC, id DESC`
    )
    .all(projectId) as (Omit<DeliverableFact, 'files' | 'pinned' | 'idle' | 'disliked'> & {
    files: string
    pinned: number
    updated_at: string
    rating: MemoryRating | null
  })[]
  return rows.map(({ updated_at, rating, ...row }) => {
    const pinned = row.pinned === 1
    return {
      ...row,
      files: JSON.parse(row.files),
      pinned,
      idle: isIdle({ pinned, updated_at, last_useful_at: row.last_useful_at }, now),
      disliked: rating === 'velha' || rating === 'errada'
    }
  })
}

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

/** Muda só os campos dados; se o texto mudou, o antigo vai para o histórico. Texto novo ou `renew` é sinal de vida. */
export function updateMemoryFact(
  db: SqliteLike,
  id: number,
  { renew = false, ...patch }: Partial<MemoryFactInput> & { renew?: boolean },
  why?: string
): MemoryFact | undefined {
  const before = getMemoryFact(db, id)
  if (!before) return undefined
  const scope =
    patch.project_id === undefined ? before.scope : patch.project_id === null ? 'todos' : 'projeto'
  const project_id = patch.project_id === undefined ? before.project_id : patch.project_id
  const fact = cleanFact(
    {
      text: patch.text ?? before.text,
      words: patch.words ?? before.words,
      kind: patch.kind ?? before.kind,
      source: patch.source ?? before.source,
      project_id,
      folder: patch.folder ?? before.folder,
      files: patch.files ?? before.files,
      task_id: patch.task_id === undefined ? before.task_id : patch.task_id,
      pinned: patch.pinned ?? before.pinned
    },
    {
      sameText: patch.text === undefined || flat(patch.text) === before.text,
      orphan: scope === 'projeto' && project_id === null
    }
  )
  const reason = why?.replace(/\s+/g, ' ').trim() || null
  if (hasSecret(reason)) throw new Error('O motivo parece ter uma senha ou um token.')
  db.transaction(() => {
    if (before.text !== fact.text) {
      db.prepare(
        'INSERT INTO memory_fact_history (fact_id, text, source, why) VALUES (?, ?, ?, ?)'
      ).run(id, before.text, before.source, reason)
    }
    db.prepare(
      `UPDATE memory_facts
       SET text = ?, words = ?, kind = ?, source = ?, scope = ?, project_id = ?, folder = ?,
           files = ?, task_id = ?, pinned = ?,
           updated_at = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE updated_at END
       WHERE id = ?`
    ).run(
      fact.text,
      JSON.stringify(fact.words),
      fact.kind,
      fact.source,
      scope,
      fact.project_id,
      fact.folder,
      JSON.stringify(fact.files),
      fact.task_id,
      fact.pinned ? 1 : 0,
      renew || before.text !== fact.text ? 1 : 0,
      id
    )
  })()
  return getMemoryFact(db, id)
}

export function removeMemoryFact(db: SqliteLike, id: number): void {
  db.prepare('DELETE FROM memory_facts WHERE id = ?').run(id)
}

/** Apaga um fato e deixa o histórico dele em outro. */
export function absorbMemoryFact(db: SqliteLike, id: number, into: number): void {
  db.prepare('UPDATE memory_fact_history SET fact_id = ? WHERE fact_id = ?').run(into, id)
  removeMemoryFact(db, id)
}

export function recordMemoryUse(
  db: SqliteLike,
  factIds: number[],
  kind: MemoryRating | 'entrega',
  from: { session_id?: string; task_id?: number; via?: MemoryVia; neighbors?: number[] } = {}
): void {
  const insert = db.prepare(
    `INSERT INTO memory_fact_uses (fact_id, kind, session_id, task_id, via, neighbor)
     SELECT id, ?, ?, ?, ?, ? FROM memory_facts WHERE id = ?`
  )
  db.transaction(() => {
    for (const id of new Set(factIds)) {
      const neighbor = from.neighbors?.includes(id) ? 1 : 0
      insert.run(
        kind,
        from.session_id ?? null,
        from.task_id ?? null,
        from.via ?? null,
        neighbor,
        id
      )
    }
  })()
}

/** Uma nota por sessão e fato: a nova troca a anterior. */
export function rateMemoryFact(
  db: SqliteLike,
  id: number,
  rating: MemoryRating,
  from: { session_id: string; task_id?: number }
): void {
  db.prepare(
    "DELETE FROM memory_fact_uses WHERE fact_id = ? AND session_id = ? AND kind <> 'entrega'"
  ).run(id, from.session_id)
  recordMemoryUse(db, [id], rating, from)
}

export interface MemoryPageSource {
  page_id: number
  project_id: number
  /** `null` quando o corpo não dá para ler: a página fica para uma próxima vez. */
  doc: PMDoc | null
  /** A pasta do projeto, para achar os arquivos citados. */
  root?: string | null
}

/** Os arquivos citados que ficam na pasta do projeto; sem ela no disco, os de caminho relativo. */
export function filesCited(text: string, root: string | null): HistoryFile[] {
  const files = citedFiles([text]).flatMap((path) => {
    try {
      return filesToSave({ project_working_dir: root }, [{ path }])
    } catch {
      return []
    }
  })
  return refreshFiles(root, files).slice(0, WORK_FILE_LIMITS.files)
}

export interface MemoryImport {
  imported: number
  /** Páginas lidas agora. */
  done: number[]
  /** A página de cada fato que ficou de fora por parecer ter senha. */
  refused: number[]
  unread: number[]
}

/** Copia os fatos das páginas de caderno, uma vez por página, sem mexer nelas. Texto longo entra inteiro. */
export function importMemoryPages(db: SqliteLike, pages: MemoryPageSource[]): MemoryImport {
  const done = new Set((readRaw(db, IMPORTED_KEY) as number[] | null) ?? [])
  const pending = pages.filter((page) => !done.has(page.page_id))
  const result: MemoryImport = {
    imported: 0,
    done: [],
    refused: [],
    unread: pending.filter((page) => !page.doc).map((page) => page.page_id)
  }
  const taskExists = db.prepare('SELECT 1 FROM tasks WHERE id = ?')
  db.transaction(() => {
    for (const { page_id, project_id, doc, root } of pending) {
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
          result.refused.push(page_id)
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
            files: filesCited(fact.text, root ?? null),
            task_id: task,
            pinned: false
          },
          fact.date ? `${fact.date} 12:00:00` : undefined
        )
        result.imported++
      }
      result.done.push(page_id)
    }
    writeRaw(db, IMPORTED_KEY, [...done, ...result.done])
  })()
  return result
}
