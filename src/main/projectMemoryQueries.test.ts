import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createNotebook,
  deleteNotebook,
  deletePage,
  ensureNotebookSchema,
  getPage,
  getSection,
  listNotebooks,
  listSections,
  movePage,
  updateNotebook,
  updatePageTitle
} from './notebookQueries'
import {
  MEMORY_NOTEBOOK_NAME,
  createMemoryPage,
  ensureProjectMemorySchema,
  getMemoryPage
} from './projectMemoryQueries'
import type { SqliteLike } from './tagQueries'
import { ensurePrefsSchema } from './workflowPrefsStore'

let raw: DatabaseSync
let db: SqliteLike
const loja = { id: 1, name: 'Loja' }
const outro = { id: 2, name: 'Outro' }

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
  ensurePrefsSchema(db)
})

describe('página da memória', () => {
  it('a migração roda duas vezes, preserva as páginas e não cria nada', () => {
    const notebook = createNotebook(db, { name: 'Antigo' })
    const problems: string[] = []
    ensureProjectMemorySchema(db, problems)
    ensureProjectMemorySchema(db, problems)
    expect(problems).toEqual([])
    expect(listNotebooks(db).map((item) => item.id)).toEqual([notebook.id])
    expect(getMemoryPage(db, 1)).toBeUndefined()
  })

  it('um caderno só, mesmo renomeado, e o vínculo sobrevive a renomear e mover a página', () => {
    ensureProjectMemorySchema(db, [])
    const page = createMemoryPage(db, loja)
    const [notebook] = listNotebooks(db)
    expect([notebook.name, getPage(db, page)?.title]).toEqual([MEMORY_NOTEBOOK_NAME, 'Loja'])
    updateNotebook(db, notebook.id, { name: 'Fatos' })
    const second = createMemoryPage(db, outro)
    expect(getSection(db, getPage(db, second)!.section_id)!.notebook_id).toBe(notebook.id)

    const away = createNotebook(db, { name: 'Outro lugar' })
    updatePageTitle(db, page, 'Coisas da loja')
    movePage(db, page, {
      section_id: listSections(db, away.id)[0].id,
      parent_page_id: null,
      index: 0
    })
    expect(getMemoryPage(db, 1)?.id).toBe(page)
  })

  it('página ou caderno apagado: o vínculo some, e a próxima criação refaz os dois', () => {
    ensureProjectMemorySchema(db, [])
    const page = createMemoryPage(db, loja)
    deletePage(db, page)
    expect(getMemoryPage(db, 1)).toBeUndefined()
    const again = createMemoryPage(db, loja)
    expect(listNotebooks(db)).toHaveLength(1)
    deleteNotebook(db, listNotebooks(db)[0].id)
    expect(getMemoryPage(db, 1)).toBeUndefined()
    expect(createMemoryPage(db, loja)).not.toBe(again)
    expect(listNotebooks(db)).toHaveLength(1)
  })

  it('projeto apagado deixa a página, sem o vínculo', () => {
    ensureProjectMemorySchema(db, [])
    const page = createMemoryPage(db, loja)
    raw.exec('DELETE FROM projects WHERE id = 1')
    expect(getPage(db, page)?.title).toBe('Loja')
    expect(getMemoryPage(db, 1)).toBeUndefined()
  })
})
