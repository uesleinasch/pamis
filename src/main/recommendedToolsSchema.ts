import { runMigration } from './schemaMigration'
import type { SqliteLike } from './tagQueries'

export function ensureRecommendedToolsSchema(db: SqliteLike, problems: string[]): void {
  runMigration(db, 'ALTER TABLE tasks ADD COLUMN recommended_tools TEXT', problems)
  runMigration(db, 'ALTER TABLE projects ADD COLUMN recommended_tools TEXT', problems)
}
