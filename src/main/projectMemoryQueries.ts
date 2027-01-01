import { runMigration } from './schemaMigration'
import type { SqliteLike } from './tagQueries'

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

export function listMemoryPages(
  db: SqliteLike
): { page_id: number; project_id: number; notes: string | null }[] {
  return db
    .prepare(
      `SELECT id AS page_id, memory_project_id AS project_id, notes
       FROM notebook_pages WHERE memory_project_id IS NOT NULL ORDER BY id`
    )
    .all() as { page_id: number; project_id: number; notes: string | null }[]
}
