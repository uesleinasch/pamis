import { useCallback, useEffect, useRef, useState } from 'react'
import { App } from 'antd'
import { useErrorBoundary } from 'react-error-boundary'
import type { WorkflowRunEvent } from '@shared/types'
import { createReloader, debounce, type Reloader } from '@renderer/lib/liveReload'

export interface LiveSources {
  tasks?: boolean
  workflows?: boolean
  feed?: boolean
  runs?: boolean | ((event: WorkflowRunEvent) => boolean)
}

export function subscribeLive(sources: LiveSources, callback: () => void): () => void {
  const later = debounce(callback)
  const { runs } = sources
  const offs = [
    sources.tasks ? window.api.onTasksRefresh(later.call) : null,
    sources.workflows ? window.api.onWorkflowsRefresh(later.call) : null,
    sources.feed ? window.api.onFeedRefresh(later.call) : null,
    runs
      ? window.api.onWorkflowRunEvent((event) => {
          if (event.text === undefined && (runs === true || runs(event))) later.call()
        })
      : null
  ]
  return () => {
    for (const off of offs) off?.()
    later.cancel()
  }
}

export interface LiveLoadOptions {
  what: string
  on: LiveSources
  firstError?: 'boundary' | 'state'
}

export interface LiveLoad<T> {
  data: T | undefined
  error: unknown
  reload: () => void
  mutate: (value: T) => void
}

export function useLiveLoad<T>(
  key: string | null,
  load: () => Promise<T>,
  options: LiveLoadOptions
): LiveLoad<T> {
  const { message } = App.useApp()
  const { showBoundary } = useErrorBoundary()
  const [state, setState] = useState<{ key: string | null; data?: T; error?: unknown }>({ key })
  const latest = useRef({ load, options, message, showBoundary })
  latest.current = { load, options, message, showBoundary }
  const reloader = useRef<Reloader<T> | null>(null)

  useEffect(() => {
    setState({ key })
    if (key === null) return
    const r = createReloader<T>({
      load: () => latest.current.load(),
      apply: (data) => setState({ key, data }),
      fail: (error, first) => {
        const current = latest.current
        const { what, firstError = 'boundary' } = current.options
        console.error(`Falha ao carregar ${what}:`, error)
        if (!first)
          void current.message.warning({
            key: `live:${what}`,
            content: `Não deu para atualizar ${what}. A tela mostra o último dado carregado.`
          })
        else if (firstError === 'boundary') current.showBoundary(error)
        else setState({ key, error })
      }
    })
    reloader.current = r
    r.now()
    const off = subscribeLive(latest.current.options.on, r.now)
    return () => {
      off()
      r.dispose()
      reloader.current = null
    }
  }, [key])

  const reload = useCallback(() => {
    setState((s) => (s.error === undefined ? s : { key: s.key }))
    reloader.current?.now()
  }, [])
  const mutate = useCallback((value: T) => reloader.current?.put(value), [])
  const fresh = state.key === key
  return {
    data: fresh ? state.data : undefined,
    error: fresh ? state.error : undefined,
    reload,
    mutate
  }
}
