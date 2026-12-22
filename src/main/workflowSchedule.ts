import type { PublishFeedInput, Workflow, WorkflowRun, WorkflowSchedule } from '@shared/types'

type Scheduled = Pick<Workflow, 'id' | 'schedule' | 'schedule_enabled' | 'last_scheduled_at'>

/**
 * Se houve hora marcada em (after, now]. Várias horas perdidas contam como uma só: quem chama
 * grava `now` como a última vez, então o app reaberto roda uma vez, não uma por atraso.
 */
export function isScheduleDue(schedule: WorkflowSchedule, after: Date, now: Date): boolean {
  if (now <= after) return false
  if (schedule.type === 'intervalo') {
    return now.getTime() - after.getTime() >= schedule.minutes * 60_000
  }
  const [hour, minute] = schedule.time.split(':').map(Number)
  for (let back = 0; back <= 7; back++) {
    const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, hour, minute)
    if (slot > now) continue
    if (slot <= after) return false
    if (schedule.type === 'diario' || schedule.days.includes(slot.getDay())) return true
  }
  return false
}

export interface ScheduleTick {
  /** Recebem `now` em last_scheduled_at: os que vencem e os sem marca ainda. */
  stamp: number[]
  run: number[]
  /** Venceram, mas tinham execução ativa. */
  skipped: number[]
}

/**
 * `busy`: workflows com execução ativa; a vez deles é pulada, para não empilhar na fila. Marca no
 * futuro (relógio voltou) recomeça a contagem de agora, como a falta de marca.
 */
export function scheduleTick(
  workflows: readonly Scheduled[],
  now: Date,
  busy: ReadonlySet<number> = new Set()
): ScheduleTick {
  const tick: ScheduleTick = { stamp: [], run: [], skipped: [] }
  for (const w of workflows) {
    if (!w.schedule_enabled || !w.schedule) continue
    if (!w.last_scheduled_at || new Date(w.last_scheduled_at) > now) {
      tick.stamp.push(w.id)
      continue
    }
    if (!isScheduleDue(w.schedule, new Date(w.last_scheduled_at), now)) continue
    tick.stamp.push(w.id)
    if (busy.has(w.id)) tick.skipped.push(w.id)
    else tick.run.push(w.id)
  }
  return tick
}

/** Ligar a agenda ou mudar o horário recomeça a contagem de agora: nada atrasado dispara. */
export function scheduleRestarts(
  before: Pick<Workflow, 'schedule' | 'schedule_enabled'>,
  patch: { schedule?: WorkflowSchedule | null; schedule_enabled?: boolean }
): boolean {
  const enabled = patch.schedule_enabled ?? before.schedule_enabled
  const schedule = patch.schedule === undefined ? before.schedule : patch.schedule
  if (!enabled || !schedule) return false
  return !before.schedule_enabled || JSON.stringify(schedule) !== JSON.stringify(before.schedule)
}

/** O aviso fica no banco (dedupe_key): reabrir o app não repete o da mesma execução. */
export function scheduleSkipNotice(
  workflow: Pick<Workflow, 'id' | 'name'>,
  body: string,
  blocking?: Pick<WorkflowRun, 'id'>
): PublishFeedInput {
  return {
    origin: 'workflow',
    tone: 'aviso',
    title: `Workflow "${workflow.name}" não rodou na agenda`,
    body,
    workflow_id: workflow.id,
    dedupe_key: blocking ? `agenda:pulada:${workflow.id}:${blocking.id}` : undefined
  }
}
