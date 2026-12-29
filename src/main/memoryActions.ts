import type { PMDoc, PMNode } from '@shared/markdownToProsemirror'
import type {
  MemoryAcceptOptions,
  MemoryEdit,
  MemoryFact,
  MemoryFactInput,
  MemoryFactView,
  MemorySaveOptions,
  MemorySuggestion,
  MemorySuggestionView
} from '@shared/memory'
import type { HistoryFile } from '@shared/types'
import {
  absorbMemoryFact,
  addMemoryFact,
  factsForProject,
  filesCited,
  getMemoryFact,
  importMemoryPages,
  updateMemoryFact,
  type AddResult,
  type MemoryImport
} from './memoryFactQueries'
import { FACT_LIMITS, cleanFact, fileState, flat, planFact } from './memoryRules'
import { chooseSuggestions, type Conclusion, type QueuedText } from './memorySuggestions'
import { updatePageNotes } from './notebookQueries'
import { detectNotesDialect } from './notionBlocks'
import { factId, readFacts } from './projectMemory'
import { listMemoryPages } from './projectMemoryQueries'
import type { SqliteLike } from './tagQueries'
import { fileNow, filesToSave, refreshFiles, type FileNow } from './workFiles'

/** A pasta de trabalho de um projeto, ou `null`. */
export type FolderOf = (projectId: number | null) => string | null

export type FactDraft = Omit<MemoryFactInput, 'files'> & {
  files?: Array<{ path: string; why?: string }>
}

export type SaveOutcome =
  | AddResult
  | { kind: 'replace' | 'merge'; id: number }
  | { kind: 'missing' | 'global' }

export const FULL_MESSAGE = `Já são ${FACT_LIMITS.facts} fatos aqui: troque ou apague um antes.`

const mustGet = (db: SqliteLike, id: number): MemoryFact => {
  const fact = getMemoryFact(db, id)
  if (!fact) throw new Error('Este fato não existe mais.')
  return fact
}

/** As versões gravadas ficam enquanto o texto e o projeto forem os mesmos. */
function filesAfter(
  folderOf: FolderOf,
  before: MemoryFact,
  change: Partial<FactDraft>
): HistoryFile[] {
  const projectId = change.project_id === undefined ? before.project_id : change.project_id
  const root = folderOf(projectId)
  const rewritten = change.text !== undefined && flat(change.text) !== before.text
  const known = projectId === before.project_id ? before.files : []
  return filesToSave({ project_working_dir: root }, change.files ?? before.files).flatMap(
    (file) => {
      const old = known.find((item) => item.path === file.path)
      if (!old) return [file]
      return rewritten ? refreshFiles(root, [old]) : [old]
    }
  )
}

const said = <T>(list?: T[]): T[] | undefined => (list?.length ? list : undefined)

/**
 * Grava um fato novo ou, com `replaces`, põe o texto no lugar de outro. O que valia para todos os projetos
 * segue valendo para todos; com `ownOnly`, ele não é trocado. Lista ou pasta vazia não apaga a do antigo.
 */
export function saveFact(
  db: SqliteLike,
  folderOf: FolderOf,
  draft: FactDraft,
  { replaces, distinct, why, ownOnly }: MemorySaveOptions & { why?: string; ownOnly?: boolean } = {}
): SaveOutcome {
  if (replaces === undefined) {
    const files = filesToSave({ project_working_dir: folderOf(draft.project_id) }, draft.files)
    return addMemoryFact(db, { ...draft, files }, { distinct })
  }
  const facts = factsForProject(db, draft.project_id)
  const old = facts.find((fact) => fact.id === replaces)
  if (!old) return { kind: 'missing' }
  if (ownOnly && old.scope === 'todos') return { kind: 'global' }
  const same = facts.find((fact) => factId(fact.text) === factId(draft.text))
  if (same?.id === old.id) return { kind: 'same', fact: same }
  const forAll = old.scope === 'todos'
  if (same && (!forAll || same.scope === 'todos')) {
    db.transaction(() => {
      if (old.pinned && !(ownOnly && same.scope === 'todos')) pinFact(db, same.id, true)
      absorbMemoryFact(db, old.id, same.id)
    })()
    return { kind: 'merge', id: same.id }
  }
  const next = forAll
    ? { ...draft, words: said(draft.words), project_id: null, folder: '', files: [] }
    : {
        ...draft,
        words: said(draft.words),
        folder: draft.folder?.trim() || undefined,
        files: said(draft.files)
      }
  db.transaction(() => {
    if (same) absorbMemoryFact(db, same.id, old.id)
    updateMemoryFact(
      db,
      old.id,
      {
        ...next,
        files: filesAfter(folderOf, old, next),
        task_id: draft.task_id ?? undefined,
        pinned: old.pinned || same?.pinned || draft.pinned
      },
      why
    )
  })()
  return { kind: 'replace', id: old.id }
}

export function editFact(
  db: SqliteLike,
  folderOf: FolderOf,
  id: number,
  { why, files, ...edit }: MemoryEdit
): void {
  const before = mustGet(db, id)
  const rewritten = edit.text !== undefined && flat(edit.text) !== before.text
  const moved =
    edit.project_id !== undefined &&
    (edit.project_id !== before.project_id ||
      before.scope !== (edit.project_id ? 'projeto' : 'todos'))
  const change = { ...edit, ...(files && { files: files.map((path) => ({ path })) }) }
  if (rewritten || moved) {
    const project_id = moved ? (edit.project_id ?? null) : before.project_id
    const others = factsForProject(db, project_id).filter((fact) => fact.id !== id)
    const plan = planFact(others, { text: edit.text ?? before.text, project_id }, true)
    if (plan.kind === 'same') throw new Error('Já existe um fato igual a este.')
    if (plan.kind === 'full' && moved) throw new Error(FULL_MESSAGE)
  }
  updateMemoryFact(
    db,
    id,
    {
      ...change,
      files: filesAfter(folderOf, before, change),
      source: rewritten ? 'usuario' : before.source
    },
    why
  )
}

export function pinFact(db: SqliteLike, id: number, pinned: boolean): void {
  mustGet(db, id)
  updateMemoryFact(db, id, { pinned })
}

const confirmed = ({ source }: MemoryFact): MemoryFact['source'] =>
  source === 'agente' ? 'usuario' : source

export function confirmFact(db: SqliteLike, id: number): void {
  updateMemoryFact(db, id, { source: confirmed(mustGet(db, id)), renew: true })
}

/** "Ainda vale": os arquivos passam a contar a partir da versão de agora. */
export function keepFact(db: SqliteLike, folderOf: FolderOf, id: number): void {
  const fact = mustGet(db, id)
  updateMemoryFact(db, id, {
    source: confirmed(fact),
    renew: true,
    files: refreshFiles(folderOf(fact.project_id), fact.files)
  })
}

/** Cada arquivo distinto é lido uma vez, e `pause` devolve a vez ao processo entre um e outro. */
export async function withFileStates(
  facts: MemoryFact[],
  folderOf: FolderOf,
  pause: () => Promise<unknown>
): Promise<MemoryFactView[]> {
  const roots = new Map(
    [...new Set(facts.map((fact) => fact.project_id))].map((id) => [id, folderOf(id)] as const)
  )
  const read = new Map<string, FileNow>()
  const key = (fact: MemoryFact, path: string): string =>
    `${roots.get(fact.project_id) ?? ''}\0${path}`
  for (const fact of facts) {
    for (const { path } of fact.files) {
      if (read.has(key(fact, path))) continue
      read.set(key(fact, path), fileNow(roots.get(fact.project_id) ?? null, path))
      await pause()
    }
  }
  return facts.map((fact) => ({
    ...fact,
    files: fact.files.map((file) => ({
      ...file,
      state: fileState(file, read.get(key(fact, file.path)) ?? null)
    }))
  }))
}

const NOT_EXPIRED = 'datetime(expires_at) > CURRENT_TIMESTAMP'

type SuggestionRow = Omit<MemorySuggestion, 'words' | 'files'> & { words: string; files: string }

const suggestionOf = (row: SuggestionRow): MemorySuggestion => ({
  ...row,
  words: JSON.parse(row.words),
  files: JSON.parse(row.files)
})

export function countSuggestions(db: SqliteLike): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS total FROM memory_suggestions WHERE ${NOT_EXPIRED}`)
    .get() as { total: number }
  return row.total
}

export function listSuggestions(db: SqliteLike): MemorySuggestionView[] {
  const rows = db
    .prepare(`SELECT * FROM memory_suggestions WHERE ${NOT_EXPIRED} ORDER BY id DESC`)
    .all() as SuggestionRow[]
  const facts = new Map(
    [...new Set(rows.map((row) => row.project_id))].map(
      (id) => [id, factsForProject(db, id)] as const
    )
  )
  return rows.map((row) => {
    const plan = planFact(facts.get(row.project_id) ?? [], row)
    const near = plan.kind === 'same' ? plan.fact : plan.kind === 'similar' ? plan.facts[0] : null
    return {
      ...suggestionOf(row),
      similar: near && { id: near.id, text: near.text, scope: near.scope }
    }
  })
}

/** Sem `edit`, guarda mesmo havendo parecido: a tela já mostrou qual é. */
export function acceptSuggestion(
  db: SqliteLike,
  folderOf: FolderOf,
  id: number,
  { edit, replaces, distinct = !edit }: MemoryAcceptOptions = {}
): SaveOutcome {
  const row = db
    .prepare(`SELECT * FROM memory_suggestions WHERE id = ? AND ${NOT_EXPIRED}`)
    .get(id) as SuggestionRow | undefined
  if (!row) throw new Error('Esta sugestão não existe mais.')
  const suggestion = suggestionOf(row)
  const root = folderOf(suggestion.project_id)
  const gone = new Set(
    suggestion.files
      .filter((file) => fileNow(root, file.path)?.exists === false)
      .map((file) => file.path)
  )
  const { files, ...changes } = edit ?? {}
  const rewritten = changes.text !== undefined && flat(changes.text) !== suggestion.text
  const draft: FactDraft = {
    text: changes.text ?? suggestion.text,
    words: changes.words ?? suggestion.words,
    kind: changes.kind ?? suggestion.kind,
    source: !rewritten && suggestion.origin === 'achado' ? 'comprovado' : 'usuario',
    project_id: changes.project_id === undefined ? suggestion.project_id : changes.project_id,
    folder: changes.folder ?? suggestion.folder,
    files: (files?.map((path) => ({ path })) ?? suggestion.files).filter(
      (file) => !gone.has(file.path)
    ),
    task_id: suggestion.task_id,
    pinned: changes.pinned
  }
  let outcome!: SaveOutcome
  db.transaction(() => {
    outcome = saveFact(db, folderOf, draft, { replaces, distinct, why: 'Trocado na revisão.' })
    if (['add', 'replace', 'merge', 'same'].includes(outcome.kind)) refuseSuggestion(db, id)
  })()
  return outcome
}

/** A linha fica, já expirada: é por ela que o mesmo texto não é sugerido de novo. */
export function refuseSuggestion(db: SqliteLike, id: number): void {
  db.prepare('UPDATE memory_suggestions SET expires_at = CURRENT_TIMESTAMP WHERE id = ?').run(id)
}

/** Põe na fila o que a conclusão tem de novo e devolve quantas sugestões entraram. */
export function suggestFacts(
  db: SqliteLike,
  folderOf: FolderOf,
  conclusion: Omit<Conclusion, 'queue' | 'textsIn'>
): number {
  const chosen = chooseSuggestions({
    ...conclusion,
    queue: db
      .prepare('SELECT text, task_id, concluded_id FROM memory_suggestions')
      .all() as QueuedText[],
    textsIn: (projectId) =>
      factsForProject(db, projectId).flatMap((fact) => [
        fact.text,
        ...fact.history.map((old) => old.text)
      ])
  })
  const insert = db.prepare(
    `INSERT INTO memory_suggestions
       (text, kind, origin, project_id, files, task_id, concluded_id, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', '+30 days'))`
  )
  db.transaction(() => {
    for (const { text, kind, origin, project_id, files, task_id } of chosen) {
      insert.run(
        text,
        kind,
        origin,
        project_id,
        JSON.stringify(files ?? filesCited(text, folderOf(project_id))),
        task_id,
        conclusion.concluded
      )
    }
  })()
  return chosen.length
}

export type WordsTarget = { id: number } | { suggestion_id: number }

/** Só preenche o que está vazio. Não mexe em `updated_at`: sinônimo não é edição nem renova o fato. */
export function fillWords(
  db: SqliteLike,
  target: WordsTarget,
  given: string[]
): { kind: 'filled' | 'taken'; words: string[] } | { kind: 'missing' } {
  const [table, open, id] =
    'id' in target
      ? ['memory_facts', "(scope = 'todos' OR project_id IS NOT NULL)", target.id]
      : ['memory_suggestions', NOT_EXPIRED, target.suggestion_id]
  const row = db.prepare(`SELECT text, words FROM ${table} WHERE id = ? AND ${open}`).get(id) as
    | { text: string; words: string }
    | undefined
  if (!row) return { kind: 'missing' }
  const old: string[] = JSON.parse(row.words)
  if (old.length > 0) return { kind: 'taken', words: old }
  const { words } = cleanFact(
    { text: row.text, words: given, source: 'usuario', project_id: null },
    { sameText: true }
  )
  if (words.length === 0) throw new Error('Informe ao menos um sinônimo em words.')
  db.prepare(`UPDATE ${table} SET words = ? WHERE id = ?`).run(JSON.stringify(words), id)
  return { kind: 'filled', words }
}

export type Wordless = WordsTarget & { text: string }

/** As sugestões abertas da conclusão e, depois, os fatos do projeto: os fixados e os mais entregues antes. */
export function withoutWords(
  db: SqliteLike,
  { concluded, projectId, limit }: { concluded: number; projectId: number | null; limit: number }
): Wordless[] {
  const suggestions = db
    .prepare(
      `SELECT id AS suggestion_id, text FROM memory_suggestions
       WHERE concluded_id = ? AND words = '[]' AND ${NOT_EXPIRED} ORDER BY id LIMIT ?`
    )
    .all(concluded, limit) as Wordless[]
  const facts = db
    .prepare(
      `SELECT f.id, f.text FROM memory_facts f
       WHERE f.words = '[]' AND (f.scope = 'todos' OR f.project_id = ?)
       ORDER BY f.pinned DESC,
         (SELECT COUNT(*) FROM memory_fact_uses u WHERE u.fact_id = f.id AND u.kind = 'entrega') DESC,
         f.id DESC
       LIMIT ?`
    )
    .all(projectId, limit) as Wordless[]
  return [...suggestions, ...facts].slice(0, limit)
}

const PAGE_NOTICE: PMNode = {
  type: 'paragraph',
  content: [
    {
      type: 'text',
      marks: [{ type: 'bold' }],
      text: 'Esta página não vale mais. Os fatos agora ficam em Memória.'
    }
  ]
}

function readableDoc(notes: string | null): PMDoc | null {
  if (!notes) return { type: 'doc', content: [] }
  if (detectNotesDialect(notes) !== 'doc') return null
  try {
    const doc = JSON.parse(notes) as PMDoc
    readFacts(doc)
    return doc
  } catch {
    return null
  }
}

/** Leva os fatos das páginas antigas para a tabela e põe o aviso no topo de cada página lida. */
export function importMemory(db: SqliteLike, folderOf: FolderOf): MemoryImport {
  const pages = listMemoryPages(db).map(({ page_id, project_id, notes }) => ({
    page_id,
    project_id,
    doc: readableDoc(notes),
    root: folderOf(project_id)
  }))
  let result!: MemoryImport
  db.transaction(() => {
    result = importMemoryPages(db, pages)
    for (const { page_id, doc } of pages) {
      if (!doc || !result.done.includes(page_id)) continue
      const next = { ...doc, content: [PAGE_NOTICE, ...doc.content] }
      updatePageNotes(db, page_id, JSON.stringify(next))
    }
  })()
  return result
}
