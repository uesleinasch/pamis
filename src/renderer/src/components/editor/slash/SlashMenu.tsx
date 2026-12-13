import { useLayoutEffect, useState } from 'react'
import type { Editor, Range } from '@tiptap/core'
import type { PopupComponentProps } from '../suggestionPopup'

export interface SlashItem {
  title: string
  command: (props: { editor: Editor; range: Range }) => void
}

export function SlashMenu(props: PopupComponentProps<SlashItem>): React.JSX.Element {
  const { items, command, registerKeyHandler } = props
  const [view, setView] = useState({ items, index: 0 })
  if (view.items !== items) setView({ items, index: 0 })
  const index = view.items === items ? view.index : 0
  const setIndex = (i: number): void => setView((v) => ({ ...v, index: i }))

  useLayoutEffect(() => {
    registerKeyHandler((e) => {
      if (!items.length) return false
      if (e.key === 'ArrowDown') {
        setIndex((index + 1) % items.length)
        return true
      }
      if (e.key === 'ArrowUp') {
        setIndex((index - 1 + items.length) % items.length)
        return true
      }
      if (e.key === 'Enter') {
        const it = items[index]
        if (it) command(it)
        return true
      }
      return false
    })
  })

  if (!items.length) {
    return (
      <div className="ct-popup">
        <span className="ct-popup-muted" style={{ padding: '4px 8px', display: 'block' }}>
          Nenhum comando
        </span>
      </div>
    )
  }
  return (
    <div className="ct-popup" style={{ width: 224 }}>
      {items.map((it, i) => (
        <button
          key={it.title}
          ref={i === index ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
          className={i === index ? 'ct-popup-item active' : 'ct-popup-item'}
          onMouseEnter={() => setIndex(i)}
          onClick={() => command(it)}
        >
          {it.title}
        </button>
      ))}
    </div>
  )
}
