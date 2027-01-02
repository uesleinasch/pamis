import type { SqliteLike } from './tagQueries'

// Subir junto com toda migração nova de initDatabase: um app antigo que abre um banco mais novo avisa.
export const SCHEMA_VERSION = 27

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function isAlreadyApplied(error: unknown): boolean {
  return /duplicate column name/i.test(errorText(error))
}

export function runMigration(db: SqliteLike, sql: string, problems: string[]): boolean {
  try {
    db.prepare(sql).run()
    return true
  } catch (error) {
    if (!isAlreadyApplied(error)) {
      console.error('[db] migração falhou:', sql, error)
      problems.push(`${sql.replace(/\s+/g, ' ').trim()} → ${errorText(error)}`)
    }
    return false
  }
}

export function stampSchemaVersion(db: SqliteLike): string | null {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as {
    user_version: number
  }
  if (current > SCHEMA_VERSION) {
    return `O banco foi gravado por uma versão mais nova da Pamis (esquema ${current}; esta conhece até o ${SCHEMA_VERSION}). Atualize a Pamis antes de continuar usando.`
  }
  if (current < SCHEMA_VERSION) db.prepare(`PRAGMA user_version = ${SCHEMA_VERSION}`).run()
  return null
}
