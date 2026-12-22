import { useCallback, useEffect, useRef, useState } from 'react'
import { remoteDecision } from './editorSync'

export interface RemoteChangesOptions<T> {
  initial: T
  fetch: () => Promise<T | null>
  same: (a: T, b: T) => boolean
  pending: () => boolean
  reload: (remote: T) => void
  gone: () => void
}

export interface RemoteChanges<T> {
  conflict: boolean
  blocked: () => boolean
  run: <R>(job: () => Promise<R>) => Promise<R>
  saved: (server: T) => T
  resolve: (keep: boolean) => void
}

export function useRemoteChanges<T>(options: RemoteChangesOptions<T>): RemoteChanges<T> {
  const opts = useRef(options)
  opts.current = options
  const base = useRef(options.initial)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const queued = useRef(false)
  const theirs = useRef<T | null>(null)
  const [conflict, setConflict] = useState(false)

  const setTheirs = useCallback((remote: T | null) => {
    theirs.current = remote
    setConflict(remote !== null)
  }, [])

  const run = useCallback(<R>(job: () => Promise<R>): Promise<R> => {
    const next = queue.current.then(job)
    queue.current = next.catch(() => undefined)
    return next
  }, [])

  useEffect(() => {
    const check = async (): Promise<void> => {
      queued.current = false
      const o = opts.current
      const remote = await o.fetch()
      const decision = remoteDecision(base.current, remote, o.pending(), o.same)
      if (decision === 'sumiu') return o.gone()
      if (decision === 'nada') return setTheirs(null)
      if (decision === 'conflito') return setTheirs(remote)
      base.current = remote as T
      setTheirs(null)
      o.reload(remote as T)
    }
    return window.api.onWorkflowsRefresh(() => {
      if (queued.current) return
      queued.current = true
      run(check).catch((error) => console.error('Falha ao conferir mudança externa:', error))
    })
  }, [run, setTheirs])

  const blocked = useCallback(() => theirs.current !== null, [])
  const saved = useCallback((server: T) => (base.current = server), [])
  const resolve = useCallback(
    (keep: boolean) => {
      const remote = theirs.current
      if (remote === null) return
      base.current = remote
      setTheirs(null)
      if (!keep) opts.current.reload(remote)
    },
    [setTheirs]
  )
  return { conflict, blocked, run, saved, resolve }
}
