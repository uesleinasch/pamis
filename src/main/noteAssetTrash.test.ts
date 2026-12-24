import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import { clearTrashedAssets, ensureNoteAssetTrash, listTrashedAssets } from './noteAssetTrash'
import { deleteTaskTrees } from './taskTreeQueries'

let db: SqliteLike

beforeEach(() => {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, parent_task_id INTEGER);
    CREATE TABLE notebook_pages (id INTEGER PRIMARY KEY);
    CREATE TABLE note_assets (
      id INTEGER PRIMARY KEY,
      task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
      page_id INTEGER REFERENCES notebook_pages(id) ON DELETE CASCADE,
      filename TEXT
    );
    INSERT INTO tasks VALUES (1, NULL), (2, 1), (3, NULL);
    INSERT INTO notebook_pages VALUES (7);
    INSERT INTO note_assets (task_id, page_id, filename) VALUES
      (1, NULL, 'pai.png'), (2, NULL, 'filha.png'), (3, NULL, 'outra.png'), (NULL, 7, 'pagina.png');
  `)
  db = raw as unknown as SqliteLike
  ensureNoteAssetTrash(db)
  ensureNoteAssetTrash(db)
})

describe('note_asset_trash', () => {
  it('a exclusão em cascata da task e da subtarefa manda os arquivos para a lixeira', () => {
    deleteTaskTrees(db, [1])
    expect(listTrashedAssets(db).sort()).toEqual(['filha.png', 'pai.png'])
  })

  it('a página apagada também', () => {
    db.prepare('DELETE FROM notebook_pages WHERE id = 7').run()
    expect(listTrashedAssets(db)).toEqual(['pagina.png'])
  })

  it('limpar tira só os arquivos já apagados do disco', () => {
    deleteTaskTrees(db, [1, 3])
    clearTrashedAssets(db, ['pai.png', 'outra.png'])
    expect(listTrashedAssets(db)).toEqual(['filha.png'])
  })
})
