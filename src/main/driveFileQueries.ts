import type { SqliteLike } from './tagQueries'

export interface DriveFileRow {
  driveId: string
  md5: string | null
}

export function ensureDriveSchema(db: SqliteLike): void {
  db.prepare(
    `CREATE TABLE IF NOT EXISTS drive_files (
      scope TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      drive_id TEXT NOT NULL,
      md5 TEXT,
      PRIMARY KEY (scope, rel_path)
    )`
  ).run()
  db.prepare(
    `CREATE TRIGGER IF NOT EXISTS drive_files_forget_task AFTER DELETE ON tasks
     BEGIN DELETE FROM drive_files WHERE scope = 'task:' || OLD.id; END`
  ).run()
  db.prepare(
    `CREATE TRIGGER IF NOT EXISTS drive_files_forget_notebook AFTER DELETE ON notebooks
     BEGIN DELETE FROM drive_files WHERE scope = 'notebook:' || OLD.id; END`
  ).run()
}

export function listDriveFiles(db: SqliteLike, scope: string): Map<string, DriveFileRow> {
  const rows = db
    .prepare('SELECT rel_path, drive_id, md5 FROM drive_files WHERE scope = ?')
    .all(scope) as { rel_path: string; drive_id: string; md5: string | null }[]
  return new Map(rows.map((r) => [r.rel_path, { driveId: r.drive_id, md5: r.md5 }]))
}

export function getDriveFile(db: SqliteLike, scope: string, relPath: string): DriveFileRow | null {
  const row = db
    .prepare('SELECT drive_id, md5 FROM drive_files WHERE scope = ? AND rel_path = ?')
    .get(scope, relPath) as { drive_id: string; md5: string | null } | undefined
  return row ? { driveId: row.drive_id, md5: row.md5 } : null
}

export function upsertDriveFile(
  db: SqliteLike,
  scope: string,
  relPath: string,
  driveId: string,
  md5: string | null
): void {
  db.prepare(
    `INSERT INTO drive_files (scope, rel_path, drive_id, md5) VALUES (?, ?, ?, ?)
     ON CONFLICT (scope, rel_path) DO UPDATE SET drive_id = excluded.drive_id, md5 = excluded.md5`
  ).run(scope, relPath, driveId, md5)
}

export function removeDriveFiles(db: SqliteLike, scope: string, relPaths: string[]): void {
  const stmt = db.prepare('DELETE FROM drive_files WHERE scope = ? AND rel_path = ?')
  db.transaction(() => {
    for (const relPath of relPaths) stmt.run(scope, relPath)
  })()
}

export function clearDriveScope(db: SqliteLike, scope: string): void {
  db.prepare('DELETE FROM drive_files WHERE scope = ?').run(scope)
}
