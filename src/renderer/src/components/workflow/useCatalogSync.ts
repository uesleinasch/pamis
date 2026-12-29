import { useCallback, useRef } from 'react'
import { changedFields, notFoundAsNull, sameCatalogItem } from './editorSync'
import { useRemoteChanges } from './useRemoteChanges'
import type { UseSaveState } from './useSaveState'

export interface CatalogSyncOptions<T extends { id: number | null }> {
  initial: T
  local: (base: T) => T
  get: (id: number) => Promise<T>
  update: (id: number, patch: Partial<T>) => Promise<T>
  save: UseSaveState
  reload: (remote: T) => void
  gone: () => void
}

export interface CatalogSync<T> {
  conflict: boolean
  base: () => T
  edited: () => void
  write: (patch: Partial<T>, body?: boolean) => Promise<boolean>
  settle: (flushBody?: () => Promise<void>) => Promise<boolean>
  resolve: (keep: boolean) => void
}

export function useCatalogSync<T extends { id: number | null }>(
  options: CatalogSyncOptions<T>
): CatalogSync<T> {
  const { initial, save } = options
  const opts = useRef(options)
  opts.current = options
  const base = useRef(initial)
  const bodyDirty = useRef(false)
  const replaced = useRef(false)
  const sync = useRemoteChanges<T>({
    initial,
    fetch: () =>
      initial.id === null
        ? Promise.resolve(base.current)
        : notFoundAsNull(opts.current.get(initial.id)),
    same: sameCatalogItem,
    pending: () =>
      bodyDirty.current || !sameCatalogItem(opts.current.local(base.current), base.current),
    reload: (remote) => {
      // reload remonta o editor (AgentPage/SkillPage); o que ele grava ao desmontar fica de fora.
      replaced.current = true
      opts.current.reload(remote)
    },
    gone: () => opts.current.gone()
  })
  const { run, saved, blocked } = sync
  const { track } = save

  const write = useCallback(
    (patch: Partial<T>, body = false) =>
      run(async () => {
        if (initial.id === null || blocked() || replaced.current) return false
        if (body) bodyDirty.current = false
        const ok = await track(
          opts.current.update(initial.id, patch).then((server) => (base.current = saved(server)))
        )
        if (!ok && body) bodyDirty.current = true
        return ok
      }),
    [initial.id, run, blocked, saved, track]
  )

  const settle = useCallback(
    async (flushBody?: () => Promise<void>) => {
      await run(async () => undefined)
      if (bodyDirty.current) await flushBody?.()
      return run(async () => {
        if (initial.id === null || blocked() || replaced.current || bodyDirty.current) return false
        const patch = changedFields(base.current, opts.current.local(base.current))
        if (!Object.keys(patch).length) return true
        return track(
          opts.current.update(initial.id, patch).then((server) => (base.current = saved(server)))
        )
      })
    },
    [initial.id, run, blocked, saved, track]
  )

  return {
    conflict: sync.conflict,
    base: () => base.current,
    edited: () => void (bodyDirty.current = true),
    write,
    settle,
    resolve: sync.resolve
  }
}
