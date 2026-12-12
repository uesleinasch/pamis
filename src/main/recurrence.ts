import type { CreateTaskInput, RecurrenceRule, Task } from '@shared/types'
import { localDateString } from '@shared/dueState'

const DAY_MS = 86_400_000

export interface NextRecurrence {
  date: string
  rule: RecurrenceRule
}

function utcDate(date: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS)
}

function monthDay(year: number, month: number, day: number): Date {
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, lastDay)))
}

export function nextRecurrence(
  rule: RecurrenceRule,
  scheduledDate: string | null | undefined,
  now: Date
): NextRecurrence {
  const base = utcDate(scheduledDate || localDateString(now))

  switch (rule.type) {
    case 'weekly': {
      const target = rule.dayOfWeek ?? base.getUTCDay()
      const ahead = (target - base.getUTCDay() + 7) % 7 || 7
      return { date: isoDate(addDays(base, ahead)), rule }
    }
    case 'monthly': {
      const day = rule.dayOfMonth ?? base.getUTCDate()
      const year = base.getUTCFullYear()
      const month = base.getUTCMonth()
      const sameMonth = monthDay(year, month, day)
      const date = sameMonth > base ? sameMonth : monthDay(year, month + 1, day)
      return { date: isoDate(date), rule: { ...rule, dayOfMonth: day } }
    }
    default:
      return { date: isoDate(addDays(base, 1)), rule }
  }
}

type OccurrenceSource = Pick<
  Task,
  | 'id'
  | 'name'
  | 'description'
  | 'time_limit_seconds'
  | 'category'
  | 'project_id'
  | 'scheduled_date'
  | 'scheduled_time'
  | 'scheduled_end_time'
  | 'due_date'
  | 'due_time'
  | 'recurrence_rule'
  | 'energy_level'
  | 'gcal_sync'
  | 'external_url'
  | 'workflow_id'
>

function shiftDate(date: string, from: string, to: string): string {
  return isoDate(addDays(utcDate(date), (utcDate(to).getTime() - utcDate(from).getTime()) / DAY_MS))
}

export function nextOccurrenceInput(source: OccurrenceSource, now: Date): CreateTaskInput | null {
  if (!source.recurrence_rule) return null
  let rule: RecurrenceRule
  try {
    rule = JSON.parse(source.recurrence_rule)
  } catch {
    return null
  }
  const base = source.scheduled_date || localDateString(now)
  const next = nextRecurrence(rule, base, now)
  return {
    name: source.name,
    description: source.description,
    time_limit_seconds: source.time_limit_seconds,
    category: source.category,
    project_id: source.project_id || undefined,
    scheduled_date: next.date,
    scheduled_time: source.scheduled_time,
    scheduled_end_time: source.scheduled_end_time,
    due_date: source.due_date ? shiftDate(source.due_date, base, next.date) : undefined,
    due_time: source.due_date ? source.due_time : undefined,
    recurrence_rule: JSON.stringify(next.rule),
    recurrence_source_id: source.id,
    energy_level: source.energy_level,
    gcal_sync: Boolean(source.gcal_sync),
    external_url: source.external_url,
    workflow_id: source.workflow_id
  }
}
