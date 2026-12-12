import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { SqliteLike } from './tagQueries'
import {
  CUT_TASK_STATUS,
  MAX_SILENCE_SECONDS,
  movesAfterCut,
  cutOpenSessions,
  ensureTimerSchema,
  recordHeartbeat,
  timerCutFeedInput
} from './timerSessions'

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

const T0 = Date.parse('2026-12-10T12:00:00.000Z')
let raw: DatabaseSync
let db: SqliteLike

const entry = (id: number): Record<string, unknown> =>
  raw.prepare('SELECT * FROM time_entries WHERE id = ?').get(id) as Record<string, unknown>
const task = (id: number): Record<string, unknown> =>
  raw.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Record<string, unknown>
const open = (taskId: number, startMs: number): number =>
  Number(
    raw
      .prepare('INSERT INTO time_entries (task_id, start_time) VALUES (?, ?)')
      .run(taskId, new Date(startMs).toISOString()).lastInsertRowid
  )

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, name TEXT, status TEXT, is_running INTEGER DEFAULT 0,
      total_seconds INTEGER DEFAULT 0, updated_at TEXT);
    CREATE TABLE time_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL,
      start_time TEXT NOT NULL, end_time TEXT, duration_seconds INTEGER);
    INSERT INTO tasks (id, name, status, is_running, total_seconds) VALUES
      (1, 'Escrever proposta', 'executando', 1, 600), (2, 'Revisar PR', 'aguardando', 1, 0);
  `)
  db = adapt(raw)
  ensureTimerSchema(db)
})

describe('ensureTimerSchema', () => {
  it('é idempotente e fecha sessões abertas repetidas, ficando com a mais nova', () => {
    raw.exec('DROP INDEX idx_time_entries_one_open')
    const older = open(1, T0)
    const newer = open(1, T0 + 1000)
    ensureTimerSchema(db)
    ensureTimerSchema(db)
    expect(entry(older)).toMatchObject({ duration_seconds: 0, end_time: entry(older).start_time })
    expect(entry(newer).end_time).toBeNull()
    expect(() => open(1, T0 + 2000)).toThrow()
  })
})

describe('cutOpenSessions', () => {
  it('fecha no último heartbeat, soma só o tempo visto e mede o cortado', () => {
    const id = open(1, T0)
    recordHeartbeat(db, T0 + 90_000)
    const cuts = cutOpenSessions(db, T0 + 15 * 3600_000)
    expect(cuts).toEqual([
      {
        entryId: id,
        taskId: 1,
        taskName: 'Escrever proposta',
        taskStatus: 'executando',
        endIso: new Date(T0 + 90_000).toISOString(),
        cutSeconds: 15 * 3600 - 90
      }
    ])
    expect(entry(id)).toMatchObject({ duration_seconds: 90 })
    expect(task(1)).toMatchObject({ is_running: 0, total_seconds: 690 })
  })

  it('sessão sem heartbeat fecha no início com zero segundos', () => {
    const id = open(2, T0)
    cutOpenSessions(db, T0 + 5000)
    expect(entry(id)).toMatchObject({
      end_time: new Date(T0).toISOString(),
      duration_seconds: 0
    })
    expect(task(2)).toMatchObject({ is_running: 0, total_seconds: 0 })
  })

  it('sem sessão aberta não faz nada', () => {
    expect(cutOpenSessions(db, T0)).toEqual([])
  })
})

describe('recordHeartbeat', () => {
  it('avança o tempo visto sem fechar enquanto o app segue vivo', () => {
    const id = open(1, T0)
    for (let s = 30; s <= 300; s += 30) expect(recordHeartbeat(db, T0 + s * 1000)).toEqual([])
    expect(entry(id)).toMatchObject({ alive_seconds: 300, end_time: null })
  })

  it('silêncio maior que o limite (suspensão) corta no último sinal de vida', () => {
    const id = open(1, T0)
    recordHeartbeat(db, T0 + 60_000)
    const resumeAt = T0 + 60_000 + (MAX_SILENCE_SECONDS + 1) * 1000
    const cuts = recordHeartbeat(db, resumeAt)
    expect(cuts.map((c) => c.entryId)).toEqual([id])
    expect(entry(id)).toMatchObject({ duration_seconds: 60 })
    expect(task(1)).toMatchObject({ is_running: 0, total_seconds: 660 })
  })

  it('relógio atrasado não encolhe o tempo já visto', () => {
    const id = open(1, T0)
    recordHeartbeat(db, T0 + 60_000)
    expect(recordHeartbeat(db, T0 + 10_000)).toEqual([])
    expect(entry(id).alive_seconds).toBe(60)
  })
})

describe('timerCutFeedInput', () => {
  it('aviso do sistema ligado à tarefa, com o horário e o tempo cortado', () => {
    const input = timerCutFeedInput(
      {
        entryId: 7,
        taskId: 1,
        taskName: 'Escrever proposta',
        taskStatus: 'executando',
        endIso: '2026-12-10T21:05:00.000Z',
        cutSeconds: 15 * 3600 + 120
      },
      'America/Sao_Paulo'
    )
    expect(input).toMatchObject({
      origin: 'sistema',
      tone: 'aviso',
      task_id: 1,
      dedupe_key: 'timer-cut:7',
      title: 'Timer parado: Escrever proposta'
    })
    expect(input.body).toContain('10/12, 18:05')
    expect(input.body).toContain('15 h 02 min')
    expect(input.body).toContain('A tarefa voltou para Próximas.')
  })

  it('só a task em executando sai dela, para Próximas', () => {
    open(1, T0)
    open(2, T0)
    const cuts = cutOpenSessions(db, T0 + 1000)
    expect(cuts.filter(movesAfterCut).map((c) => c.taskId)).toEqual([1])
    expect(CUT_TASK_STATUS).toBe('proximas')
    expect(timerCutFeedInput(cuts[1]).body).not.toContain('Próximas')
  })

  it('tempo cortado curto sai em minutos ou segundos', () => {
    const base = {
      entryId: 1,
      taskId: 1,
      taskName: 'x',
      taskStatus: 'executando' as const,
      endIso: new Date(T0).toISOString()
    }
    expect(timerCutFeedInput({ ...base, cutSeconds: 300 }).body).toContain(' 5 min depois')
    expect(timerCutFeedInput({ ...base, cutSeconds: 12 }).body).toContain(' 12 s depois')
  })
})
