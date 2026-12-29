import { useState, useCallback } from 'react'

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function readPersisted<T>(stored: string | null, initialValue: T): T {
  if (stored === null) return initialValue
  let parsed: unknown
  try {
    parsed = JSON.parse(stored)
  } catch {
    return initialValue
  }
  if (initialValue === null || initialValue === undefined) return parsed as T
  if (Array.isArray(initialValue)) return (Array.isArray(parsed) ? parsed : initialValue) as T
  if (isPlainObject(initialValue)) {
    return (isPlainObject(parsed) ? { ...initialValue, ...parsed } : initialValue) as T
  }
  return typeof parsed === typeof initialValue ? (parsed as T) : initialValue
}

/**
 * useState cujo valor é persistido em localStorage sob `key`.
 * Sobrevive a remontagens do componente e a reaberturas do app.
 * Tolerante a falhas: se o localStorage estiver indisponível, mantém o valor em memória.
 */
export function usePersistedState<T>(key: string, initialValue: T): [T, (value: T) => void] {
  const [state, setState] = useState<T>(() => {
    try {
      return readPersisted(window.localStorage.getItem(key), initialValue)
    } catch {
      return initialValue
    }
  })

  const setPersistedState = useCallback(
    (value: T) => {
      setState(value)
      try {
        window.localStorage.setItem(key, JSON.stringify(value))
      } catch {
        // localStorage indisponível — mantém apenas em memória
      }
    },
    [key]
  )

  return [state, setPersistedState]
}
