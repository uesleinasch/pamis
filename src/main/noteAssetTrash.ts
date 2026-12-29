import type { SqliteLike } from './tagQueries'

export function ensureNoteAssetTrash(db: SqliteLike): void {
  db.prepare('CREATE TABLE IF NOT EXISTS note_asset_trash (filename TEXT PRIMARY KEY)').run()
  db.prepare(
    `CREATE TRIGGER IF NOT EXISTS note_assets_to_trash AFTER DELETE ON note_assets
     WHEN old.filename IS NOT NULL
     BEGIN
       INSERT OR IGNORE INTO note_asset_trash (filename) VALUES (old.filename);
     END`
  ).run()
}

export function listTrashedAssets(db: SqliteLike): string[] {
  return (db.prepare('SELECT filename FROM note_asset_trash').all() as { filename: string }[]).map(
    (row) => row.filename
  )
}

export function clearTrashedAssets(db: SqliteLike, filenames: string[]): void {
  const stmt = db.prepare('DELETE FROM note_asset_trash WHERE filename = ?')
  for (const name of filenames) stmt.run(name)
}
