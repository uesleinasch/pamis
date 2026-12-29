import { useLayoutEffect, useRef } from 'react'

/** Onde o conteúdo do portal aparece: trocar de lugar move o DOM, sem desmontar o que está nele. */
export function MovableSlot({ host }: { host: HTMLElement }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    ref.current?.appendChild(host)
  }, [host])
  return <div ref={ref} style={{ display: 'contents' }} />
}
