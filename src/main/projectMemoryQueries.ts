import {
  createNotebook,
  createPage,
  createSection,
  getNotebook,
  getPage,
  listSections,
  DEFAULT_SECTION_NAME
} from './notebookQueries'
import { runMigration } from './schemaMigration'
import type { SqliteLike } from './tagQueries'
import { readRaw, writeRaw } from './workflowPrefsStore'

export const MEMORY_NOTEBOOK_NAME = 'Memória dos projetos'
const NOTEBOOK_KEY = 'memory_notebook'

/** O vínculo mora na página: some com ela, e renomear ou mover qualquer um dos dois não o desfaz. */
export function ensureProjectMemorySchema(db: SqliteLike, problems: string[]): void {
  runMigration(
    db,
    'ALTER TABLE notebook_pages ADD COLUMN memory_project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL',
    problems
  )
  runMigration(
    db,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_notebook_pages_memory_project
       ON notebook_pages(memory_project_id) WHERE memory_project_id IS NOT NULL`,
    problems
  )
}

export function getMemoryPage(
  db: SqliteLike,
  projectId: number
): { id: number; notes: string | null } | undefined {
  const row = db
    .prepare('SELECT id FROM notebook_pages WHERE memory_project_id = ?')
    .get(projectId) as { id: number } | undefined
  const page = row && getPage(db, row.id)
  return page && { id: page.id, notes: page.notes ?? null }
}

/** Página nova do projeto no caderno da memória, criado de novo se o usuário o apagou. */
export function createMemoryPage(db: SqliteLike, project: { id: number; name: string }): number {
  const saved = Number(readRaw(db, NOTEBOOK_KEY))
  let notebook = saved ? getNotebook(db, saved) : undefined
  if (!notebook) {
    notebook = createNotebook(db, { name: MEMORY_NOTEBOOK_NAME })
    writeRaw(db, NOTEBOOK_KEY, notebook.id)
  }
  const section =
    listSections(db, notebook.id)[0] ??
    createSection(db, { notebook_id: notebook.id, name: DEFAULT_SECTION_NAME })
  const page = createPage(db, { section_id: section.id, title: project.name })
  db.prepare('UPDATE notebook_pages SET memory_project_id = ? WHERE id = ?').run(
    project.id,
    page.id
  )
  return page.id
}
