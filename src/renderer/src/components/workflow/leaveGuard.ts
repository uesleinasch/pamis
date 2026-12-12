export type LeaveDecision = 'pass' | 'ask' | 'drop'

export type PopDecision =
  | { kind: 'pass' }
  | { kind: 'swallow' }
  | { kind: 'revert'; delta: number; ask: boolean }

export interface LeaveGuard {
  navigate: (url: string | URL | null | undefined) => LeaveDecision
  pop: (hash: string, idx: unknown) => PopDecision
  moved: (idx: unknown) => void
  settle: () => void
}

export function hashRoute(url: string): string {
  const i = url.indexOf('#')
  const route = i < 0 ? '' : url.slice(i + 1)
  return route.startsWith('/') ? route : `/${route}`
}

export function routePath(url: string): string {
  return hashRoute(url).split(/[?#]/)[0]
}

export function leavesRoute(hash: string, url: string | URL | null | undefined): boolean {
  return url != null && routePath(String(url)) !== routePath(hash)
}

export function createLeaveGuard(here: string, idx: unknown): LeaveGuard {
  let at = idx
  let asking = false
  let reverting = 0
  const ask = (): LeaveDecision => {
    if (asking) return 'drop'
    asking = true
    return 'ask'
  }
  return {
    navigate: (url) => (leavesRoute(here, url) ? ask() : 'pass'),
    pop: (hash, next) => {
      if (reverting > 0) {
        reverting--
        return { kind: 'swallow' }
      }
      if (
        !leavesRoute(here, hash) ||
        typeof at !== 'number' ||
        typeof next !== 'number' ||
        next === at
      ) {
        at = next
        return { kind: 'pass' }
      }
      reverting++
      return { kind: 'revert', delta: next - at, ask: ask() === 'ask' }
    },
    moved: (next) => void (at = next),
    settle: () => void (asking = false)
  }
}

export interface PopDispatcher<E extends { cancelBubble: boolean }> {
  add: (handler: (event: E) => void) => void
  delete: (handler: (event: E) => void) => void
  dispatch: (event: E) => void
}

export function createPopDispatcher<E extends { cancelBubble: boolean }>(): PopDispatcher<E> {
  const handlers = new Set<(event: E) => void>()
  return {
    add: (handler) => void handlers.add(handler),
    delete: (handler) => void handlers.delete(handler),
    dispatch: (event) => {
      for (const handler of handlers) {
        if (event.cancelBubble) return
        handler(event)
      }
    }
  }
}
