export const LIVE_RELOAD_MS = 150

export interface Debounced {
  call: () => void
  cancel: () => void
}

export function debounce(fn: () => void, ms = LIVE_RELOAD_MS): Debounced {
  let timer: ReturnType<typeof setTimeout> | null = null
  const cancel = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
  }
  return {
    call: () => {
      cancel()
      timer = setTimeout(() => {
        timer = null
        fn()
      }, ms)
    },
    cancel
  }
}

export interface ReloaderOptions<T> {
  load: () => Promise<T>
  apply: (value: T) => void
  fail: (error: unknown, first: boolean) => void
}

export interface Reloader<T> {
  now: () => void
  put: (value: T) => void
  dispose: () => void
}

export function createReloader<T>({ load, apply, fail }: ReloaderOptions<T>): Reloader<T> {
  let seq = 0
  let loaded = false
  let disposed = false
  return {
    now: () => {
      if (disposed) return
      const mine = ++seq
      const current = (): boolean => !disposed && mine === seq
      new Promise<T>((resolve) => resolve(load())).then(
        (value) => {
          if (!current()) return
          loaded = true
          apply(value)
        },
        (error: unknown) => {
          if (current()) fail(error, !loaded)
        }
      )
    },
    put: (value) => {
      if (disposed) return
      seq++
      loaded = true
      apply(value)
    },
    dispose: () => {
      disposed = true
    }
  }
}

export function runEventConcerns(
  event: { run_id: number },
  open: { id: number; queued: boolean; related: number[] }
): boolean {
  return open.queued || event.run_id === open.id || open.related.includes(event.run_id)
}
