import { useMemo, useRef, useState } from 'react'
import { emptyHistory, record, redo, undo, type EditHistory, type HistoryStep } from './editHistory'

export interface EditHistoryApi<T> {
  canUndo: boolean
  canRedo: boolean
  record: (previous: T, key?: string) => void
  undo: (current: T) => T | null
  redo: (current: T) => T | null
  clear: () => void
}

export function useEditHistory<T>(): EditHistoryApi<T> {
  const ref = useRef<EditHistory<T>>(emptyHistory<T>())
  const [counts, setCounts] = useState({ past: 0, future: 0 })
  const actions = useMemo(() => {
    const commit = (next: EditHistory<T>): void => {
      ref.current = next
      setCounts({ past: next.past.length, future: next.future.length })
    }
    const step = (result: HistoryStep<T>): T | null => {
      if (!result) return null
      commit(result.history)
      return result.value
    }
    return {
      record: (previous: T, key?: string) => commit(record(ref.current, previous, Date.now(), key)),
      undo: (current: T) => step(undo(ref.current, current)),
      redo: (current: T) => step(redo(ref.current, current)),
      clear: () => commit(emptyHistory<T>())
    }
  }, [])
  return { ...actions, canUndo: counts.past > 0, canRedo: counts.future > 0 }
}
