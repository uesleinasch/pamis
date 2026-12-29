import { runMigration } from './schemaMigration'
import type { SqliteLike } from './tagQueries'

export function ensureWorkModeSchema(db: SqliteLike, problems: string[]): void {
  runMigration(db, 'ALTER TABLE tasks ADD COLUMN work_mode TEXT', problems)
  runMigration(db, 'ALTER TABLE projects ADD COLUMN work_mode TEXT', problems)
}
