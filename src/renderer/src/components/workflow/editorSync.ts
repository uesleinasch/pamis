export type SaveState = 'saved' | 'dirty' | 'saving'

export interface SaveTracker {
  begin: () => void
  end: (ok: boolean) => void
  edit: () => void
  reset: () => void
}

export function createSaveTracker(set: (state: SaveState) => void): SaveTracker {
  let pending = 0
  let edited = false
  return {
    begin: () => {
      pending += 1
      edited = false
      set('saving')
    },
    end: (ok) => {
      pending -= 1
      if (!ok) edited = true
      if (!ok || pending === 0) set(edited ? 'dirty' : 'saved')
    },
    edit: () => {
      edited = true
      set('dirty')
    },
    reset: () => {
      edited = false
      if (pending === 0) set('saved')
    }
  }
}

export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  return (
    ka.length === kb.length &&
    ka.every((k) => sameData((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
  )
}

export const changedFields = <T extends object>(base: T, next: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(next).filter(([key, value]) => !sameData(value, base[key as keyof T]))
  ) as Partial<T>

const withoutStamps = (item: object): object => ({
  ...item,
  created_at: undefined,
  updated_at: undefined
})

export const sameCatalogItem = (a: object, b: object): boolean =>
  sameData(withoutStamps(a), withoutStamps(b))

export type RemoteDecision = 'nada' | 'recarregar' | 'conflito' | 'sumiu'

export function remoteDecision<T>(
  base: T,
  remote: T | null,
  pending: boolean,
  same: (a: T, b: T) => boolean
): RemoteDecision {
  if (remote === null) return 'sumiu'
  if (same(base, remote)) return 'nada'
  return pending ? 'conflito' : 'recarregar'
}

// acoplado ao texto de required() em src/main/workflowService.ts
export const notFoundAsNull = <T>(read: Promise<T>): Promise<T | null> =>
  read.catch((error: unknown) => {
    if (/não encontrad/.test(String(error))) return null
    throw error
  })
