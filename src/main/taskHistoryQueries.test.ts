import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import { ensureStatusChangedAt } from './healthQueries'
import {
  TASK_HISTORY_TEXT_LIMIT,
  SESSION_OPENED_SUMMARY,
  addTaskHistoryEntry,
  ensureNotesChangedAt,
  ensureTaskHistorySchema,
  getLastCheckpoint,
  listLessons,
  getLastSession,
  lastCheckpointsFor,
  listSessionOpenings,
  listSessionTasks,
  listTaskHistory
} from './taskHistoryQueries'

let raw: DatabaseSync
let db: SqliteLike

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec('PRAGMA foreign_keys = ON')
  raw.exec(`
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY, name TEXT, status TEXT, parent_task_id INTEGER,
      is_archived INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `)
  db = {
    prepare: (sql) => raw.prepare(sql) as unknown as ReturnType<SqliteLike['prepare']>,
    transaction: (fn) => fn
  }
  ensureStatusChangedAt(db)
  ensureTaskHistorySchema(db)
  ensureTaskHistorySchema(db)
  raw.exec(`
    INSERT INTO tasks (id, name, status) VALUES (1, 'Épico', 'proximas');
    INSERT INTO tasks (id, name, status, parent_task_id) VALUES (2, 'Parte A', 'proximas', 1);
    INSERT INTO tasks (id, name, status) VALUES (3, 'Outra', 'inbox');
    UPDATE task_status_events SET changed_at = '2026-11-20 10:00:00';
  `)
})

function stamp(id: number, at: string): void {
  raw.prepare('UPDATE task_history SET created_at = ? WHERE id = ?').run(at, id)
}

describe('addTaskHistoryEntry', () => {
  it('grava checkpoint por padrão com o status da task naquele momento', () => {
    raw.exec("UPDATE tasks SET status = 'executando' WHERE id = 1")
    const id = addTaskHistoryEntry(
      db,
      { task_id: 1, summary: '  metade feita ', done: 'schema', remaining: 'tool' },
      'mcp'
    )
    const row = raw.prepare('SELECT * FROM task_history WHERE id = ?').get(id)
    expect(row).toMatchObject({
      task_id: 1,
      kind: 'checkpoint',
      origin: 'mcp',
      summary: 'metade feita',
      done: 'schema',
      remaining: 'tool',
      task_status: 'executando'
    })
  })

  it('recusa resumo vazio e task inexistente', () => {
    expect(() => addTaskHistoryEntry(db, { task_id: 1, summary: '   ' }, 'mcp')).toThrow()
    expect(() => addTaskHistoryEntry(db, { task_id: 99, summary: 'x' }, 'mcp')).toThrow(
      'Task 99 não existe.'
    )
  })

  it('corta texto acima do limite e guarda campo em branco como nulo', () => {
    const id = addTaskHistoryEntry(
      db,
      { task_id: 1, summary: 'a'.repeat(TASK_HISTORY_TEXT_LIMIT + 10), done: '  ' },
      'app'
    )
    const row = raw.prepare('SELECT summary, done FROM task_history WHERE id = ?').get(id) as {
      summary: string
      done: string | null
    }
    expect(row.summary).toHaveLength(TASK_HISTORY_TEXT_LIMIT)
    expect(row.done).toBeNull()
  })

  it('apaga o histórico junto com a task', () => {
    addTaskHistoryEntry(db, { task_id: 3, summary: 'x' }, 'mcp')
    raw.exec('DELETE FROM tasks WHERE id = 3')
    expect(raw.prepare('SELECT COUNT(*) AS n FROM task_history').get()).toEqual({ n: 0 })
  })
})

describe('arquivos e decisões', () => {
  const files = [{ path: 'src/a.ts', why: 'falta o teste', version: 'abc' }, { path: 'b.md' }]

  it('grava e devolve nas leituras; entrada sem os campos vem sem as chaves', () => {
    addTaskHistoryEntry(
      db,
      { task_id: 1, summary: 'com', files, decisions: [' Só  UTF-8 ', '', 'Só UTF-8'] },
      'mcp'
    )
    const saved = { files, decisions: ['Só UTF-8'] }
    expect(getLastCheckpoint(db, 1)).toMatchObject(saved)
    expect(listTaskHistory(db, { taskId: 1 })[0]).toMatchObject(saved)

    const plain = addTaskHistoryEntry(
      db,
      { task_id: 1, summary: 'sem', files: [], decisions: [' '] },
      'mcp'
    )
    const row = raw.prepare('SELECT files, decisions FROM task_history WHERE id = ?').get(plain)
    expect({ ...row }).toEqual({ files: null, decisions: null })
    const last = getLastCheckpoint(db, 1)!
    expect(last.summary).toBe('sem')
    expect(last).not.toHaveProperty('files')
    expect(last).not.toHaveProperty('decisions')
    expect(getLastCheckpoint(db, 1, false, 'files')?.summary).toBe('com')
    expect(getLastCheckpoint(db, 1, false, 'decisions')?.summary).toBe('com')
  })

  it('correções seguem as decisões, e listLessons junta as duas das tasks pedidas', () => {
    addTaskHistoryEntry(db, { task_id: 1, summary: 'um', decisions: ['Só UTF-8'] }, 'mcp')
    addTaskHistoryEntry(
      db,
      { task_id: 1, summary: 'dois', corrections: [' Um  por vez ', ''] },
      'mcp'
    )
    addTaskHistoryEntry(db, { task_id: 1, summary: 'três' }, 'mcp')
    expect(getLastCheckpoint(db, 1, false, 'corrections')).toMatchObject({
      summary: 'dois',
      corrections: ['Um por vez']
    })
    expect(listTaskHistory(db, { taskId: 1 })[0]).not.toHaveProperty('corrections')
    expect(listLessons(db, [1])).toEqual([
      { task_id: 1, decisions: [], corrections: ['Um por vez'] },
      { task_id: 1, decisions: ['Só UTF-8'], corrections: [] }
    ])
    expect(listLessons(db, [2])).toEqual([])
  })

  it('banco antigo ganha as colunas sem perder entradas', () => {
    raw.exec(`
      DROP TABLE task_history;
      CREATE TABLE task_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, kind TEXT NOT NULL,
        origin TEXT NOT NULL, summary TEXT NOT NULL, done TEXT, remaining TEXT, task_status TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP, session_id TEXT, body TEXT
      );
      INSERT INTO task_history (task_id, kind, origin, summary) VALUES (1, 'checkpoint', 'mcp', 'antiga');
    `)
    ensureTaskHistorySchema(db)
    ensureTaskHistorySchema(db)
    expect(getLastCheckpoint(db, 1)?.summary).toBe('antiga')
    addTaskHistoryEntry(db, { task_id: 1, summary: 'nova', files }, 'mcp')
    expect(getLastCheckpoint(db, 1, false, 'files')).toMatchObject({ summary: 'nova', files })
  })

  it.each(['{quebrado', '"texto"', 'null', '[1, null, {"why": "x"}, {"path": 3}]'])(
    'JSON inválido (%s) vira entrada sem os campos',
    (json) => {
      const id = addTaskHistoryEntry(db, { task_id: 1, summary: 'x' }, 'mcp')
      raw
        .prepare('UPDATE task_history SET files = ?, decisions = ? WHERE id = ?')
        .run(json, json, id)
      for (const item of [getLastCheckpoint(db, 1), listTaskHistory(db, { taskId: 1 })[0]]) {
        expect(item?.summary).toBe('x')
        expect(item).not.toHaveProperty('files')
        expect(item).not.toHaveProperty('decisions')
      }
    }
  )
})

describe('listTaskHistory', () => {
  it('junta mudanças de status e entradas, da mais nova para a mais antiga', () => {
    raw.exec("UPDATE tasks SET status = 'executando' WHERE id = 1")
    raw.exec(
      "UPDATE task_status_events SET changed_at = '2026-11-20 11:00:00' WHERE from_status = 'proximas'"
    )
    stamp(addTaskHistoryEntry(db, { task_id: 1, summary: 'começou' }, 'mcp'), '2026-11-20 11:00:00')
    stamp(
      addTaskHistoryEntry(db, { task_id: 1, kind: 'note', summary: 'lembrete' }, 'app'),
      '2026-11-20 12:00:00'
    )

    const items = listTaskHistory(db, { taskId: 1 })
    expect(
      items.map((item) => [item.kind, item.summary, item.from_status, item.to_status])
    ).toEqual([
      ['note', 'lembrete', null, 'executando'],
      ['checkpoint', 'começou', null, 'executando'],
      ['status', null, 'proximas', 'executando'],
      ['status', null, null, 'proximas']
    ])
    expect(items[0]).toMatchObject({ task_id: 1, task_name: 'Épico', origin: 'app' })
    expect(items[2].origin).toBeNull()
  })

  it('só devolve o corpo formatado quando pedido', () => {
    addTaskHistoryEntry(
      db,
      { task_id: 1, kind: 'note', summary: '**nota**', body: '{"type":"doc"}' },
      'app'
    )
    const [plain] = listTaskHistory(db, { taskId: 1 })
    expect(plain).not.toHaveProperty('body')
    const items = listTaskHistory(db, { taskId: 1, withBody: true })
    expect(items[0]).toMatchObject({ summary: '**nota**', body: '{"type":"doc"}' })
    expect(items.find((item) => item.kind === 'status')?.body).toBeNull()
  })

  it('só traz subtarefas quando pedido', () => {
    stamp(addTaskHistoryEntry(db, { task_id: 2, summary: 'parte A' }, 'mcp'), '2026-11-20 11:00:00')
    stamp(addTaskHistoryEntry(db, { task_id: 3, summary: 'alheia' }, 'mcp'), '2026-11-20 11:00:00')

    expect(listTaskHistory(db, { taskId: 1 }).map((item) => item.task_id)).toEqual([1])
    const withSubtasks = listTaskHistory(db, { taskId: 1, includeSubtasks: true })
    expect(withSubtasks.map((item) => item.task_id).sort()).toEqual([1, 2, 2])
    expect(withSubtasks[0]).toMatchObject({ summary: 'parte A', task_name: 'Parte A' })
  })

  it('pagina com limit e before', () => {
    for (let hour = 11; hour <= 14; hour++) {
      stamp(
        addTaskHistoryEntry(db, { task_id: 1, summary: `h${hour}` }, 'mcp'),
        `2026-11-20 ${hour}:00:00`
      )
    }
    const first = listTaskHistory(db, { taskId: 1, limit: 2 })
    expect(first.map((item) => item.summary)).toEqual(['h14', 'h13'])
    const second = listTaskHistory(db, { taskId: 1, limit: 2, before: first[1].created_at })
    expect(second.map((item) => item.summary)).toEqual(['h12', 'h11'])
  })
})

describe('getLastCheckpoint', () => {
  it('ignora notas e operações e respeita o escopo', () => {
    expect(getLastCheckpoint(db, 1)).toBeNull()
    stamp(addTaskHistoryEntry(db, { task_id: 1, summary: 'pai' }, 'mcp'), '2026-11-20 11:00:00')
    stamp(addTaskHistoryEntry(db, { task_id: 2, summary: 'filha' }, 'mcp'), '2026-11-20 12:00:00')
    stamp(
      addTaskHistoryEntry(db, { task_id: 1, kind: 'operation', summary: 'op' }, 'mcp'),
      '2026-11-20 13:00:00'
    )

    expect(getLastCheckpoint(db, 1)?.summary).toBe('pai')
    expect(getLastCheckpoint(db, 1, true)?.summary).toBe('filha')
  })
})

describe('lastCheckpointsFor', () => {
  it('devolve o checkpoint mais recente de cada task numa consulta só', () => {
    const old = addTaskHistoryEntry(db, { task_id: 1, summary: 'antigo' }, 'mcp')
    const recent = addTaskHistoryEntry(db, { task_id: 1, summary: 'recente' }, 'mcp')
    const note = addTaskHistoryEntry(db, { task_id: 1, summary: 'nota', kind: 'note' }, 'app')
    const other = addTaskHistoryEntry(db, { task_id: 2, summary: 'da parte A' }, 'mcp')
    stamp(old, '2026-11-20 10:00:00')
    stamp(recent, '2026-11-20 11:00:00')
    stamp(note, '2026-11-20 12:00:00')
    stamp(other, '2026-11-20 09:00:00')

    const result = lastCheckpointsFor(db, [1, 2, 3, 1])
    expect([...result.keys()].sort()).toEqual([1, 2])
    expect(result.get(1)).toMatchObject({
      summary: 'recente',
      kind: 'checkpoint',
      task_name: 'Épico'
    })
    expect(result.get(2)?.summary).toBe('da parte A')
  })

  it('lista vazia não consulta nada', () => {
    expect(lastCheckpointsFor(db, []).size).toBe(0)
  })
})

describe('sessão do cliente no histórico', () => {
  it('a migração da coluna session_id é idempotente e serve banco antigo', () => {
    raw.exec('ALTER TABLE task_history DROP COLUMN session_id')
    ensureTaskHistorySchema(db)
    ensureTaskHistorySchema(db)
    const columns = raw.prepare("PRAGMA table_info('task_history')").all() as { name: string }[]
    expect(columns.filter((column) => column.name === 'session_id')).toHaveLength(1)
  })

  it('grava a sessão na entrada e devolve na leitura', () => {
    addTaskHistoryEntry(db, { task_id: 1, summary: 'com sessão', session_id: ' abc-123 ' }, 'mcp')
    addTaskHistoryEntry(db, { task_id: 1, summary: 'sem sessão' }, 'mcp')
    const entries = listTaskHistory(db, { taskId: 1 }).filter((entry) => entry.kind !== 'status')
    expect(entries.map((entry) => entry.session_id).sort()).toEqual([null, 'abc-123'].sort())
    expect(
      listTaskHistory(db, { taskId: 1 }).find((entry) => entry.kind === 'status')?.session_id
    ).toBeNull()
  })

  it('getLastSession pega a sessão mais recente, da task ou das subtarefas', () => {
    expect(getLastSession(db, 1)).toBeNull()
    const old = addTaskHistoryEntry(db, { task_id: 1, summary: 'a', session_id: 'antiga' }, 'mcp')
    const child = addTaskHistoryEntry(db, { task_id: 2, summary: 'b', session_id: 'filha' }, 'mcp')
    const none = addTaskHistoryEntry(db, { task_id: 1, summary: 'c' }, 'mcp')
    stamp(old, '2026-11-20 10:00:00')
    stamp(child, '2026-11-20 11:00:00')
    stamp(none, '2026-11-20 12:00:00')

    expect(getLastSession(db, 1)).toMatchObject({ session_id: 'antiga', task_id: 1 })
    expect(getLastSession(db, 1, true)).toMatchObject({ session_id: 'filha', task_id: 2 })
  })
})

describe('ensureNotesChangedAt', () => {
  const changedAt = (): string | null =>
    (
      raw.prepare('SELECT notes_changed_at AS v FROM tasks WHERE id = 1').get() as {
        v: string | null
      }
    ).v

  it('marca só quando o valor das notas muda, também ao limpar', () => {
    raw.exec('ALTER TABLE tasks ADD COLUMN notes TEXT')
    raw.exec("UPDATE tasks SET notes = 'a'")
    ensureNotesChangedAt(db)
    ensureNotesChangedAt(db)
    expect(changedAt()).toBeNull()
    raw.exec("UPDATE tasks SET notes = 'a', name = 'x' WHERE id = 1")
    expect(changedAt()).toBeNull()
    raw.exec("UPDATE tasks SET notes = 'b' WHERE id = 1")
    expect(changedAt()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    raw.exec('UPDATE tasks SET notes_changed_at = NULL')
    raw.exec('UPDATE tasks SET notes = NULL WHERE id = 1')
    expect(changedAt()).not.toBeNull()
  })

  it('volta depois de a tabela ser recriada sem o trigger', () => {
    raw.exec('ALTER TABLE tasks ADD COLUMN notes TEXT')
    ensureNotesChangedAt(db)
    raw.exec('DROP TRIGGER tasks_notes_changed_at')
    ensureNotesChangedAt(db)
    raw.exec("UPDATE tasks SET notes = 'b' WHERE id = 1")
    expect(changedAt()).not.toBeNull()
  })
})

describe('listSessionOpenings', () => {
  const open = (task_id: number, session_id: string, at: string): void =>
    stamp(
      addTaskHistoryEntry(
        db,
        { task_id, kind: 'operation', summary: SESSION_OPENED_SUMMARY, session_id },
        'mcp'
      ),
      at
    )

  it('traz a última abertura na task, na pai e nas subtarefas, só da sessão pedida', () => {
    open(1, 's', '2026-11-20 10:00:00')
    open(1, 's', '2026-11-20 11:00:00')
    open(2, 's', '2026-11-20 12:00:00')
    open(3, 's', '2026-11-20 13:00:00')
    open(1, 'outra', '2026-11-20 14:00:00')
    const both = [
      { task_id: 1, opened_at: '2026-11-20 11:00:00' },
      { task_id: 2, opened_at: '2026-11-20 12:00:00' }
    ]
    expect(listSessionOpenings(db, 1, 's')).toEqual(both)
    expect(listSessionOpenings(db, 2, 's')).toEqual(both)
    expect(listSessionOpenings(db, 1, 'nova')).toEqual([])
  })

  it('checkpoint com session_id não conta como abertura', () => {
    addTaskHistoryEntry(db, { task_id: 1, summary: 'x', session_id: 's' }, 'mcp')
    expect(listSessionOpenings(db, 1, 's')).toEqual([])
    expect(listSessionTasks(db, 's')).toEqual([])
  })

  it('listSessionTasks traz cada task aberta pela sessão, sem finalizada nem arquivada', () => {
    open(1, 's', '2026-11-20 10:00:00')
    open(2, 's', '2026-11-20 11:00:00')
    open(2, 's', '2026-11-20 12:00:00')
    open(3, 'outra', '2026-11-20 13:00:00')
    const part = { id: 2, name: 'Parte A', status: 'proximas', parent_task_id: 1 }
    expect(listSessionTasks(db, 's')).toEqual([
      { id: 1, name: 'Épico', status: 'proximas', parent_task_id: null },
      part
    ])
    raw.exec('UPDATE tasks SET is_archived = 1 WHERE id = 1')
    expect(listSessionTasks(db, 's')).toEqual([part])
    raw.exec("UPDATE tasks SET status = 'finalizada' WHERE id = 2")
    expect(listSessionTasks(db, 's')).toEqual([])
  })
})
