import { useEffect, useRef } from 'react'

export function useWindowFocus(callback: (() => void) | null): void {
  const latest = useRef(callback)
  latest.current = callback
  const active = callback !== null
  useEffect(() => {
    if (!active) return
    const onFocus = (): void => latest.current?.()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [active])
}
