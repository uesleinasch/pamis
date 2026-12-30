import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { APIErrorCode, APIResponseError } from '@notionhq/client'
import type { NotionConfig } from './notion'
import {
  createNotebook,
  ensureNotebookSchema,
  getNotionPageId,
  setNotionPageId
} from './notebookQueries'
import type { SqliteLike } from './tagQueries'

const h = vi.hoisted(() => ({
  db: null as unknown,
  client: null as unknown,
  config: null as unknown
}))

vi.mock('./database', () => ({ notebookDb: () => h.db }))
vi.mock('./notion', () => ({
  getNotionClient: () => h.client,
  getNotionConfig: () => h.config,
  saveNotionConfig: (config: unknown) => {
    h.config = config
  },
  isPageAccessible: vi.fn(async () => true),
  findAccessibleParentPage: vi.fn(async () => 'outra-pagina'),
  replacePageBody: vi.fn()
}))

const { syncNotebookTarget } = await import('./notionNotebooks')

const apiError = (code: APIErrorCode, status: number): APIResponseError =>
  new APIResponseError({ code, status, message: code, headers: {}, rawBodyText: '' })

const remote = (id: string, parent: string): Record<string, unknown> => ({
  id,
  object: 'page',
  archived: false,
  in_trash: false,
  parent: { type: 'page_id', page_id: parent },
  properties: { title: { type: 'title', title: [{ plain_text: id }] } }
})

let db: SqliteLike
let notebookId: number
let pages: {
  retrieve: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
}

beforeEach(() => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY);
    CREATE TABLE note_assets (
      id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, asset_id TEXT NOT NULL UNIQUE,
      filename TEXT, mime TEXT, content_hash TEXT, notion_file_upload_id TEXT,
      notion_uploaded_at INTEGER, created_at INTEGER NOT NULL
    );
  `)
  db = {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => fn()
  }
  h.db = db
  ensureNotebookSchema(db)
  notebookId = createNotebook(db, { name: 'Estudos' }).id
  setNotionPageId(db, 'notebook', notebookId, 'pg-estudos')
  h.config = { apiKey: 'secret', autoSync: true, notebooksRootPageId: 'raiz' } as NotionConfig
  const known = [remote('raiz', 'app'), remote('pg-estudos', 'raiz')]
  pages = {
    retrieve: vi.fn(async ({ page_id }: { page_id: string }) => {
      const found = known.find((page) => page.id === page_id)
      if (!found) throw apiError(APIErrorCode.ObjectNotFound, 404)
      return found
    }),
    create: vi.fn(async () => ({ id: 'pg-nova' })),
    update: vi.fn(async () => ({}))
  }
  h.client = { pages, search: vi.fn(async () => ({ results: [] })) }
})

const sync = (): Promise<void> => syncNotebookTarget({ kind: 'notebook', id: notebookId })

describe('vínculo dos cadernos com o Notion', () => {
  it.each([
    [APIErrorCode.RestrictedResource, 403],
    [APIErrorCode.RateLimited, 429],
    [APIErrorCode.InternalServerError, 500]
  ])('erro %s ao ler a página não cria outra nem troca o vínculo', async (code, status) => {
    pages.retrieve
      .mockImplementationOnce(async () => remote('raiz', 'app'))
      .mockRejectedValueOnce(apiError(code, status))
    await expect(sync()).rejects.toThrow(code)
    expect(pages.create).not.toHaveBeenCalled()
    expect(getNotionPageId(db, 'notebook', notebookId)).toBe('pg-estudos')
  })

  it('config sem a raiz: acha a raiz pelo caderno já vinculado, sem recriar nada', async () => {
    h.config = { apiKey: 'secret', autoSync: true }
    await sync()
    expect(h.config).toMatchObject({ notebooksRootPageId: 'raiz' })
    expect(pages.create).not.toHaveBeenCalled()
    expect(getNotionPageId(db, 'notebook', notebookId)).toBe('pg-estudos')
  })

  it('página apagada no Notion (404) continua sendo recriada', async () => {
    setNotionPageId(db, 'notebook', notebookId, 'pg-apagada')
    await sync()
    expect(getNotionPageId(db, 'notebook', notebookId)).toBe('pg-nova')
  })
})
