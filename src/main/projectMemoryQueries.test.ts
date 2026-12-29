import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createNotebook,
  createPage,
  deletePage,
  ensureNotebookSchema,
  getPage,
  listNotebooks,
  listSections,
  updatePageNotes,
  updatePageTitle
} from './notebookQueries'
import { ensureProjectMemorySchema, listMemoryPages } from './projectMemoryQueries'
import type { SqliteLike } from './tagQueries'

let raw: DatabaseSync
let db: SqliteLike

function memoryPage(projectId: number): number {
  const notebook = createNotebook(db, { name: 'Memória dos projetos' })
  const { id } = createPage(db, { section_id: listSections(db, notebook.id)[0].id, title: 'Loja' })
  raw.prepare('UPDATE notebook_pages SET memory_project_id = ? WHERE id = ?').run(projectId, id)
  return id
}

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT);
    INSERT INTO projects VALUES (1, 'Loja'), (2, 'Outro');`)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureNotebookSchema(db)
})

describe('página da memória', () => {
  it('a migração roda duas vezes, preserva as páginas e não cria nada', () => {
    const notebook = createNotebook(db, { name: 'Antigo' })
    const problems: string[] = []
    ensureProjectMemorySchema(db, problems)
    ensureProjectMemorySchema(db, problems)
    expect(problems).toEqual([])
    expect(listNotebooks(db).map((item) => item.id)).toEqual([notebook.id])
    expect(listMemoryPages(db)).toEqual([])
  })

  it('a página é achada pelo vínculo, mesmo renomeada; apagada, some', () => {
    ensureProjectMemorySchema(db, [])
    const page = memoryPage(1)
    updatePageTitle(db, page, 'Coisas da loja')
    updatePageNotes(db, page, '{"type":"doc","content":[]}')
    expect(listMemoryPages(db)).toEqual([
      { page_id: page, project_id: 1, notes: '{"type":"doc","content":[]}' }
    ])
    deletePage(db, page)
    expect(listMemoryPages(db)).toEqual([])
  })

  it('projeto apagado deixa a página, sem o vínculo', () => {
    ensureProjectMemorySchema(db, [])
    const page = memoryPage(1)
    raw.exec('DELETE FROM projects WHERE id = 1')
    expect(getPage(db, page)?.title).toBe('Loja')
    expect(listMemoryPages(db)).toEqual([])
  })
})
