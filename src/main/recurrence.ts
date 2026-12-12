import type { RecurrenceRule } from '@shared/types'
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
