import type { PublishFeedInput, TaskStatus } from '@shared/types'
import type { SqliteLike } from './tagQueries'
import { shiftTaskTotal } from './timeEntryQueries'

export const HEARTBEAT_INTERVAL_MS = 30_000
export const MAX_SILENCE_SECONDS = 120

export interface CutSession {
  entryId: number
  taskId: number
  taskName: string
  taskStatus: TaskStatus
  endIso: string
  cutSeconds: number
}

interface OpenRow {
  id: number
  task_id: number
  name: string
  status: TaskStatus
  start_time: string
  alive_seconds: number | null
}

export function ensureTimerSchema(db: SqliteLike): void {
  const columns = db.prepare("PRAGMA table_info('time_entries')").all() as { name: string }[]
  if (!columns.some((column) => column.name === 'alive_seconds')) {
    db.prepare('ALTER TABLE time_entries ADD COLUMN alive_seconds INTEGER').run()
  }
  db.prepare(
    `UPDATE time_entries SET end_time = start_time, duration_seconds = 0
     WHERE end_time IS NULL AND id NOT IN (
       SELECT MAX(id) FROM time_entries WHERE end_time IS NULL GROUP BY task_id)`
  ).run()
  db.prepare(
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_time_entries_one_open
     ON time_entries(task_id) WHERE end_time IS NULL`
  ).run()
}

function openSessions(db: SqliteLike): OpenRow[] {
  return db
    .prepare(
      `SELECT te.id, te.task_id, t.name, t.status, te.start_time, te.alive_seconds
       FROM time_entries te JOIN tasks t ON t.id = te.task_id
       WHERE te.end_time IS NULL ORDER BY te.id`
    )
    .all() as OpenRow[]
}

function cut(db: SqliteLike, row: OpenRow, nowMs: number): CutSession {
  const alive = Math.max(0, row.alive_seconds ?? 0)
  const end = Date.parse(row.start_time) + alive * 1000
  const endIso = new Date(end).toISOString()
  db.prepare('UPDATE time_entries SET end_time = ?, duration_seconds = ? WHERE id = ?').run(
    endIso,
    alive,
    row.id
  )
  db.prepare('UPDATE tasks SET is_running = 0 WHERE id = ?').run(row.task_id)
  shiftTaskTotal(db, row.task_id, alive)
  return {
    entryId: row.id,
    taskId: row.task_id,
    taskName: row.name,
    taskStatus: row.status,
    endIso,
    cutSeconds: Math.max(0, Math.round((nowMs - end) / 1000))
  }
}

/** Abertura do app ou restauração: nenhum processo viu a sessão desde o último heartbeat. */
export function cutOpenSessions(db: SqliteLike, nowMs: number): CutSession[] {
  const cuts: CutSession[] = []
  db.transaction(() => {
    for (const row of openSessions(db)) cuts.push(cut(db, row, nowMs))
  })()
  return cuts
}

/**
 * Grava quanto de cada sessão aberta o app viu passar. Silêncio maior que MAX_SILENCE_SECONDS
 * (suspensão, processo travado, relógio adiantado) corta a sessão no último sinal de vida.
 */
export function recordHeartbeat(db: SqliteLike, nowMs: number): CutSession[] {
  const cuts: CutSession[] = []
  db.transaction(() => {
    const touch = db.prepare('UPDATE time_entries SET alive_seconds = ? WHERE id = ?')
    for (const row of openSessions(db)) {
      const start = Date.parse(row.start_time)
      const alive = Math.max(0, row.alive_seconds ?? 0)
      if (nowMs - (start + alive * 1000) > MAX_SILENCE_SECONDS * 1000) {
        cuts.push(cut(db, row, nowMs))
        continue
      }
      const elapsed = Math.floor((nowMs - start) / 1000)
      if (elapsed > alive) touch.run(elapsed, row.id)
    }
  })()
  return cuts
}

function lostTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`
  if (minutes > 0) return `${minutes} min`
  return `${seconds} s`
}

export const CUT_TASK_STATUS: TaskStatus = 'proximas'

export const movesAfterCut = (cutSession: CutSession): boolean =>
  cutSession.taskStatus === 'executando'

export function timerCutFeedInput(cutSession: CutSession, timeZone?: string): PublishFeedInput {
  const at = new Date(cutSession.endIso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone
  })
  return {
    origin: 'sistema',
    tone: 'aviso',
    title: `Timer parado: ${cutSession.taskName}`,
    body: `A Pamis deixou de acompanhar o timer em ${at} (app fechado, travado ou computador suspenso). A sessão foi encerrada ali e ${lostTime(cutSession.cutSeconds)} depois disso não foram contados.${movesAfterCut(cutSession) ? ' A tarefa voltou para Próximas.' : ''} Se trabalhou nesse tempo, lance-o à mão na tarefa.`,
    task_id: cutSession.taskId,
    dedupe_key: `timer-cut:${cutSession.entryId}`
  }
}
