import { describe, expect, it } from 'vitest'
import type { WorkflowSchedule } from '@shared/types'
import {
  isScheduleDue,
  scheduleRestarts,
  scheduleSkipNotice,
  scheduleTick
} from './workflowSchedule'

const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 11, day, hour, minute)
const daily: WorkflowSchedule = { type: 'diario', time: '06:00' }

describe('isScheduleDue', () => {
  it('diário vence quando passa da hora desde a última vez', () => {
    expect(isScheduleDue(daily, at(5, 5, 59), at(5, 6, 0))).toBe(true)
    expect(isScheduleDue(daily, at(5, 6, 0), at(5, 6, 1))).toBe(false)
    expect(isScheduleDue(daily, at(5, 7), at(5, 23, 59))).toBe(false)
  })

  it('vira o dia', () => {
    expect(isScheduleDue(daily, at(4, 6, 0), at(5, 5, 59))).toBe(false)
    expect(isScheduleDue(daily, at(4, 23, 30), at(5, 6, 0))).toBe(true)
    expect(isScheduleDue({ type: 'diario', time: '00:00' }, at(4, 23, 59), at(5, 0, 0))).toBe(true)
  })

  it('dias da semana só nos dias marcados', () => {
    const weekdays: WorkflowSchedule = { type: 'semanal', days: [1, 2, 3, 4, 5], time: '08:30' }
    // 2026-12-05 é sábado; 07 é segunda.
    expect(isScheduleDue(weekdays, at(5, 8), at(5, 9))).toBe(false)
    expect(isScheduleDue(weekdays, at(5, 9), at(6, 23))).toBe(false)
    expect(isScheduleDue(weekdays, at(6, 23), at(7, 8, 30))).toBe(true)
    expect(isScheduleDue(weekdays, at(4, 9), at(7, 8, 29))).toBe(false)
  })

  it('intervalo conta a partir da última vez', () => {
    const every2h: WorkflowSchedule = { type: 'intervalo', minutes: 120 }
    expect(isScheduleDue(every2h, at(5, 6), at(5, 7, 59))).toBe(false)
    expect(isScheduleDue(every2h, at(5, 6), at(5, 8))).toBe(true)
  })

  it('app fechado na hora marcada: vários atrasos valem uma vez só', () => {
    const last = at(1, 6)
    const reopened = at(5, 10)
    expect(isScheduleDue(daily, last, reopened)).toBe(true)
    const tick = scheduleTick(
      [{ id: 1, schedule: daily, schedule_enabled: true, last_scheduled_at: last.toISOString() }],
      reopened
    )
    expect(tick.run).toEqual([1])
    expect(isScheduleDue(daily, reopened, at(5, 10, 1))).toBe(false)
  })
})

describe('scheduleTick', () => {
  const now = at(5, 6)
  const base = { schedule: daily, schedule_enabled: true }

  it('ignora agenda desligada ou vazia e só marca quem nunca contou', () => {
    const tick = scheduleTick(
      [
        { id: 1, ...base, schedule_enabled: false, last_scheduled_at: null },
        { id: 2, ...base, schedule: null, last_scheduled_at: null },
        { id: 3, ...base, last_scheduled_at: null }
      ],
      now
    )
    expect(tick).toEqual({ stamp: [3], run: [], skipped: [] })
  })

  it('pula a vez de quem já tem execução ativa, mas marca', () => {
    const last = at(4, 7).toISOString()
    const tick = scheduleTick(
      [
        { id: 1, ...base, last_scheduled_at: last },
        { id: 2, ...base, last_scheduled_at: last }
      ],
      now,
      new Set([2])
    )
    expect(tick).toEqual({ stamp: [1, 2], run: [1], skipped: [2] })
  })

  it('relógio para trás: marca no futuro recomeça a contagem de agora, sem rodar', () => {
    const future = at(6, 7).toISOString()
    expect(scheduleTick([{ id: 1, ...base, last_scheduled_at: future }], now)).toEqual({
      stamp: [1],
      run: [],
      skipped: []
    })
  })
})

describe('scheduleRestarts', () => {
  const off = { schedule: daily, schedule_enabled: false }
  const on = { schedule: daily, schedule_enabled: true }

  it('recomeça ao ligar ou mudar o horário', () => {
    expect(scheduleRestarts(off, { schedule_enabled: true })).toBe(true)
    expect(scheduleRestarts(on, { schedule: { type: 'diario', time: '07:00' } })).toBe(true)
    expect(scheduleRestarts({ schedule: null, schedule_enabled: false }, { ...on })).toBe(true)
  })

  it('não recomeça quando nada da agenda muda ou ela fica desligada', () => {
    expect(scheduleRestarts(on, { schedule: daily, schedule_enabled: true })).toBe(false)
    expect(scheduleRestarts(on, {})).toBe(false)
    expect(scheduleRestarts(on, { schedule_enabled: false })).toBe(false)
    expect(scheduleRestarts(off, { schedule: { type: 'diario', time: '07:00' } })).toBe(false)
  })
})

describe('scheduleSkipNotice', () => {
  const wf = { id: 4, name: 'Resumo' }

  it('a vez pulada por execução parada avisa uma vez por execução, também depois de reabrir', () => {
    const first = scheduleSkipNotice(wf, 'Vez pulada.', { id: 9 })
    expect(first).toMatchObject({
      origin: 'workflow',
      tone: 'aviso',
      title: 'Workflow "Resumo" não rodou na agenda',
      body: 'Vez pulada.',
      workflow_id: 4
    })
    expect(scheduleSkipNotice(wf, 'Outra.', { id: 9 }).dedupe_key).toBe(first.dedupe_key)
    expect(scheduleSkipNotice(wf, 'Vez pulada.', { id: 10 }).dedupe_key).not.toBe(first.dedupe_key)
    expect(scheduleSkipNotice({ id: 5, name: 'X' }, 'Vez pulada.', { id: 9 }).dedupe_key).not.toBe(
      first.dedupe_key
    )
  })

  it('o grafo com erro avisa a cada vez pulada', () => {
    expect(scheduleSkipNotice(wf, 'Vez pulada: erro.').dedupe_key).toBeUndefined()
  })
})
