export const HISTORY_LIMIT = 50
export const COALESCE_MS = 1000

export interface EditHistory<T> {
  past: T[]
  future: T[]
  key: string | null
  at: number
}

export const emptyHistory = <T>(): EditHistory<T> => ({ past: [], future: [], key: null, at: 0 })

export function record<T>(
  history: EditHistory<T>,
  previous: T,
  now: number,
  key?: string
): EditHistory<T> {
  if (key && key === history.key && now - history.at < COALESCE_MS)
    return { ...history, future: [], at: now }
  return {
    past: [...history.past, previous].slice(-HISTORY_LIMIT),
    future: [],
    key: key ?? null,
    at: now
  }
}

export type HistoryStep<T> = { history: EditHistory<T>; value: T } | null

export function undo<T>(history: EditHistory<T>, current: T): HistoryStep<T> {
  if (history.past.length === 0) return null
  return {
    value: history.past[history.past.length - 1],
    history: {
      past: history.past.slice(0, -1),
      future: [current, ...history.future],
      key: null,
      at: 0
    }
  }
}

export function redo<T>(history: EditHistory<T>, current: T): HistoryStep<T> {
  if (history.future.length === 0) return null
  return {
    value: history.future[0],
    history: {
      past: [...history.past, current].slice(-HISTORY_LIMIT),
      future: history.future.slice(1),
      key: null,
      at: 0
    }
  }
}
