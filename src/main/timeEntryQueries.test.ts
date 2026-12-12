import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import {
  addManualEntry,
  deleteTimeEntry,
  listTimeEntriesInRange,
  resetTaskEntries,
  sessionDuration,
  setTaskTotal,
  stopTaskEntry,
  updateTimeEntry
} from './timeEntryQueries'

// Mesmo adaptador de tagQueries.test.ts: o better-sqlite3 não carrega sob o Node do vitest.
function adapt(raw: DatabaseSync): SqliteLike {
  return {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      raw.exec('BEGIN')
      try {
        fn()
        raw.exec('COMMIT')
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    }
  }
}

let raw: DatabaseSync
let db: SqliteLike

const total = (): number =>
  (raw.prepare('SELECT total_seconds FROM tasks WHERE id = 1').get() as { total_seconds: number })
    .total_seconds

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, total_seconds INTEGER, updated_at TEXT);
    CREATE TABLE time_entries (
      id INTEGER PRIMARY KEY, task_id INTEGER, start_time TEXT, end_time TEXT,
      duration_seconds INTEGER, jira_worklog_id TEXT
    );
    INSERT INTO tasks (id, total_seconds) VALUES (1, 5400);
    INSERT INTO time_entries VALUES
      (10, 1, '2026-11-18T13:00:00.000Z', '2026-11-18T14:00:00.000Z', 3600, 'w-10'),
      (11, 1, '2026-11-18T15:00:00.000Z', '2026-11-18T15:30:00.000Z', 1800, NULL),
      (12, 1, '2026-11-18T16:00:00.000Z', NULL, NULL, NULL);
  `)
  db = adapt(raw)
})

describe('sessionDuration', () => {
  it('conta os segundos entre início e fim', () => {
    expect(sessionDuration('2026-11-18T13:00:00Z', '2026-11-18T13:45:00Z')).toBe(2700)
  })

  it('recusa fim igual ou antes do início', () => {
    expect(() => sessionDuration('2026-11-18T13:00:00Z', '2026-11-18T13:00:00Z')).toThrow(
      'O fim precisa ser depois do início.'
    )
  })

  it('recusa data inválida', () => {
    expect(() => sessionDuration('x', '2026-11-18T13:00:00Z')).toThrow('Data inválida')
  })
})

describe('updateTimeEntry', () => {
  it('troca início e fim, recalcula a duração e ajusta o total pela diferença', () => {
    const change = updateTimeEntry(db, 10, '2026-11-18T13:00:00.000Z', '2026-11-18T13:30:00.000Z')
    expect(change).toEqual({ taskId: 1, worklogId: 'w-10' })
    const row = raw.prepare('SELECT * FROM time_entries WHERE id = 10').get() as {
      duration_seconds: number
      end_time: string
    }
    expect(row.duration_seconds).toBe(1800)
    expect(row.end_time).toBe('2026-11-18T13:30:00.000Z')
    expect(total()).toBe(3600)
  })

  it('não mexe na sessão em andamento', () => {
    expect(() =>
      updateTimeEntry(db, 12, '2026-11-18T16:00:00.000Z', '2026-11-18T16:10:00.000Z')
    ).toThrow('Pare o timer')
    expect(total()).toBe(5400)
  })

  it('falha com sessão inexistente', () => {
    expect(() =>
      updateTimeEntry(db, 99, '2026-11-18T16:00:00.000Z', '2026-11-18T16:10:00.000Z')
    ).toThrow('Sessão não encontrada.')
  })
})

describe('deleteTimeEntry', () => {
  it('apaga a sessão, tira a duração do total e devolve o worklog', () => {
    expect(deleteTimeEntry(db, 10)).toEqual({ taskId: 1, worklogId: 'w-10' })
    expect(raw.prepare('SELECT COUNT(*) AS n FROM time_entries').get()).toEqual({ n: 2 })
    expect(total()).toBe(1800)
  })

  it('o total nunca fica negativo', () => {
    raw.exec('UPDATE tasks SET total_seconds = 100 WHERE id = 1')
    deleteTimeEntry(db, 11)
    expect(total()).toBe(0)
  })

  it('não apaga a sessão em andamento', () => {
    expect(() => deleteTimeEntry(db, 12)).toThrow('Pare o timer')
  })
})

describe('setTaskTotal', () => {
  const NOW = '2026-12-12T10:00:00.000Z'
  const closedSum = (): number =>
    (
      raw
        .prepare(
          'SELECT SUM(duration_seconds) AS s FROM time_entries WHERE task_id = 1 AND end_time IS NOT NULL'
        )
        .get() as { s: number }
    ).s

  it('lança a diferença como sessão manual e o total bate com a soma das sessões', () => {
    setTaskTotal(db, 1, 10800, NOW)
    expect(total()).toBe(10800)
    expect(closedSum()).toBe(10800)
    expect(raw.prepare('SELECT * FROM time_entries WHERE id > 12').all()).toEqual([
      expect.objectContaining({
        task_id: 1,
        start_time: NOW,
        end_time: NOW,
        duration_seconds: 5400,
        jira_worklog_id: null
      })
    ])
  })

  it('mede a diferença pelas sessões, não pelo total divergente', () => {
    raw.exec('UPDATE tasks SET total_seconds = 9000 WHERE id = 1')
    setTaskTotal(db, 1, 7200, NOW)
    expect(total()).toBe(7200)
    expect(closedSum()).toBe(7200)
  })

  it('total igual à soma só corrige o total, sem sessão nova', () => {
    raw.exec('UPDATE tasks SET total_seconds = 9000 WHERE id = 1')
    setTaskTotal(db, 1, 5400, NOW)
    expect(total()).toBe(5400)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM time_entries').get()).toEqual({ n: 3 })
  })

  it('recusa total menor que a soma das sessões sem mexer em nada', () => {
    expect(() => setTaskTotal(db, 1, 3600, NOW)).toThrow(
      'As sessões já somam 01:30:00. Para um total menor, edite ou exclua sessões na lista de sessões.'
    )
    expect(total()).toBe(5400)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM time_entries').get()).toEqual({ n: 3 })
  })

  it('recusa total inválido', () => {
    expect(() => setTaskTotal(db, 1, -1, NOW)).toThrow('Total inválido.')
    expect(() => setTaskTotal(db, 1, 1.5, NOW)).toThrow('Total inválido.')
  })
})

describe('listTimeEntriesInRange', () => {
  beforeEach(() => {
    raw.exec(`
      ALTER TABLE tasks ADD COLUMN name TEXT;
      ALTER TABLE tasks ADD COLUMN category TEXT;
      ALTER TABLE tasks ADD COLUMN project_id INTEGER;
      CREATE TABLE projects (id INTEGER PRIMARY KEY, color TEXT);
      INSERT INTO projects VALUES (3, '#2A62D6');
      UPDATE tasks SET name = 'Relatório', category = 'normal', project_id = 3 WHERE id = 1;
      INSERT INTO time_entries VALUES
        (13, 1, '2026-11-17T23:30:00.000Z', '2026-11-18T00:30:00.000Z', 3600, NULL),
        (14, 1, '2026-11-18T18:00:00.000Z', '2026-11-18T18:00:00.000Z', 900, NULL),
        (15, 1, '2026-11-18 19:00:00', '2026-11-18 19:20:00', 1200, NULL),
        (16, 1, '2026-11-19T10:00:00.000Z', '2026-11-19T11:00:00.000Z', 3600, NULL);
    `)
  })

  const ids = (from: string, to: string, now = '2026-11-18T17:00:00.000Z'): number[] =>
    listTimeEntriesInRange(db, from, to, now).map((e) => e.id)

  it('traz as sessões que cruzam o intervalo, com a tarefa e o projeto', () => {
    const [first] = listTimeEntriesInRange(
      db,
      '2026-11-18T00:00:00.000Z',
      '2026-11-19T00:00:00.000Z',
      '2026-11-18T17:00:00.000Z'
    )
    expect(first).toMatchObject({
      id: 13,
      task_name: 'Relatório',
      task_category: 'normal',
      project_color: '#2A62D6'
    })
    expect(ids('2026-11-18T00:00:00.000Z', '2026-11-19T00:00:00.000Z')).toEqual([
      13, 10, 11, 12, 15
    ])
  })

  it('devolve as datas em ISO UTC, inclusive as gravadas no formato antigo', () => {
    const spans = listTimeEntriesInRange(
      db,
      '2026-11-18T00:00:00.000Z',
      '2026-11-19T00:00:00.000Z',
      '2026-11-18T17:00:00.000Z'
    )
    const old = spans.find((e) => e.id === 15)
    expect(old?.start_time).toBe('2026-11-18T19:00:00.000Z')
    expect(old?.end_time).toBe('2026-11-18T19:20:00.000Z')
    expect(spans.find((e) => e.id === 12)?.end_time).toBeNull()
  })

  it('a sessão em andamento vai até agora', () => {
    expect(ids('2026-11-18T16:30:00.000Z', '2026-11-18T16:45:00.000Z')).toEqual([12])
    expect(
      ids('2026-11-18T16:30:00.000Z', '2026-11-18T16:45:00.000Z', '2026-11-18T16:10:00.000Z')
    ).toEqual([])
  })

  it('ignora o ajuste manual sem duração na grade', () => {
    expect(ids('2026-11-18T17:30:00.000Z', '2026-11-18T18:30:00.000Z')).not.toContain(14)
  })

  it('recusa intervalo inválido', () => {
    expect(() => ids('x', '2026-11-19T00:00:00.000Z')).toThrow('Intervalo inválido')
    expect(() => ids('2026-11-19T00:00:00.000Z', '2026-11-18T00:00:00.000Z')).toThrow(
      'precisa ser depois'
    )
  })
})

describe('escritas de tempo pelo escritor único do total', () => {
  const closedSum = (): number =>
    (
      raw
        .prepare(
          'SELECT COALESCE(SUM(duration_seconds), 0) AS n FROM time_entries WHERE task_id = 1 AND end_time IS NOT NULL'
        )
        .get() as { n: number }
    ).n
  const running = (): number =>
    (raw.prepare('SELECT is_running FROM tasks WHERE id = 1').get() as { is_running: number })
      .is_running

  beforeEach(() => {
    raw.exec('ALTER TABLE tasks ADD COLUMN is_running INTEGER DEFAULT 0')
    raw.exec('UPDATE tasks SET is_running = 1')
  })

  it('parar fecha a sessão aberta mais nova e soma a duração ao total', () => {
    stopTaskEntry(db, 1, '2026-11-18T16:20:00.000Z')
    expect(
      raw.prepare('SELECT end_time, duration_seconds FROM time_entries WHERE id = 12').get()
    ).toEqual({
      end_time: '2026-11-18T16:20:00.000Z',
      duration_seconds: 1200
    })
    expect(total()).toBe(6600)
    expect(running()).toBe(0)
  })

  it('parar sem sessão aberta só desliga o timer', () => {
    raw.exec('DELETE FROM time_entries WHERE id = 12')
    stopTaskEntry(db, 1, '2026-11-18T16:20:00.000Z')
    expect(total()).toBe(5400)
    expect(running()).toBe(0)
  })

  it('relógio atrasado não gera duração negativa', () => {
    stopTaskEntry(db, 1, '2026-11-18T15:59:00.000Z')
    expect(total()).toBe(5400)
  })

  it('tempo manual vira sessão fechada e soma ao total', () => {
    addManualEntry(db, 1, 900, '2026-11-18T17:00:00.000Z')
    expect(total()).toBe(6300)
  })

  it.each([0, -60, 1.5, Number.NaN])('tempo manual %s é recusado sem mexer em nada', (seconds) => {
    expect(() => addManualEntry(db, 1, seconds, '2026-11-18T17:00:00.000Z')).toThrow(
      'Tempo inválido.'
    )
    expect(total()).toBe(5400)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM time_entries').get()).toEqual({ n: 3 })
  })

  it('zerar apaga as sessões e o total, inclusive o antigo sem sessão', () => {
    raw.exec('UPDATE tasks SET total_seconds = 99999')
    resetTaskEntries(db, 1)
    expect(total()).toBe(0)
    expect(running()).toBe(0)
    expect(raw.prepare('SELECT COUNT(*) AS n FROM time_entries').get()).toEqual({ n: 0 })
  })

  it('total antigo maior que as sessões fica: as escritas só somam ou subtraem', () => {
    raw.exec('UPDATE tasks SET total_seconds = 9000')
    stopTaskEntry(db, 1, '2026-11-18T16:10:00.000Z')
    addManualEntry(db, 1, 60, '2026-11-18T17:00:00.000Z')
    deleteTimeEntry(db, 11)
    expect(total()).toBe(9000 + 600 + 60 - 1800)
    setTaskTotal(db, 1, 10_000, '2026-11-18T18:00:00.000Z')
    expect(total()).toBe(10_000)
  })

  it('sequência de escritas mantém o total igual à soma das sessões fechadas', () => {
    let clock = Date.parse('2026-11-18T16:30:00.000Z')
    const at = (): string => new Date((clock += 600_000)).toISOString()
    const ops: Array<() => void> = [
      () => stopTaskEntry(db, 1, at()),
      () => addManualEntry(db, 1, 300, at()),
      () => {
        const start = at()
        raw.prepare('INSERT INTO time_entries (task_id, start_time) VALUES (1, ?)').run(start)
        raw.exec('UPDATE tasks SET is_running = 1')
      },
      () => updateTimeEntry(db, 10, '2026-11-18T13:00:00.000Z', '2026-11-18T13:20:00.000Z'),
      () => setTaskTotal(db, 1, closedSum() + 120, at()),
      () => deleteTimeEntry(db, 11)
    ]
    for (let round = 0; round < 3; round++) {
      for (const op of ops) {
        try {
          op()
        } catch {
          // sessão já apagada ou já parada: a recusa não pode mexer no total
        }
        expect(total()).toBe(closedSum())
      }
    }
    resetTaskEntries(db, 1)
    expect(total()).toBe(0)
  })
})
