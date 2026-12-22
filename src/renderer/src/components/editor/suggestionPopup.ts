import { createRoot, type Root } from 'react-dom/client'
import { createElement, type ComponentType } from 'react'
import { flushSync } from 'react-dom'
import type { SuggestionProps, SuggestionKeyDownProps } from '@tiptap/suggestion'
import { placePopup } from './popupPlacement'

export interface PopupComponentProps<T, S = T> extends SuggestionProps<T, S> {
  registerKeyHandler: (fn: (e: KeyboardEvent) => boolean) => void
}

/** Cria os callbacks render() do Suggestion, renderizando `Component` num popup posicionado. */
export function createSuggestionRenderer<T, S = T>(
  Component: ComponentType<PopupComponentProps<T, S>>
) {
  return () => {
    let el: HTMLDivElement | null = null
    let root: Root | null = null
    let resize: ResizeObserver | null = null
    let anchor: DOMRect | null = null
    let keyHandler: ((e: KeyboardEvent) => boolean) | null = null

    const position = (rect: DOMRect | null): void => {
      if (rect) anchor = rect
      if (!el || !anchor) return
      const place = placePopup(anchor, el.offsetWidth, {
        width: window.innerWidth,
        height: window.innerHeight
      })
      el.style.left = `${place.left}px`
      el.style.top = place.top === null ? '' : `${place.top}px`
      el.style.bottom = place.bottom === null ? '' : `${place.bottom}px`
      el.style.setProperty('--ct-popup-max-h', `${place.maxHeight}px`)
    }

    const render = (props: SuggestionProps<T, S>): void => {
      if (!root || !el) return
      const target = root
      // síncrono: a tecla chega pelo ProseMirror, fora do React, e tem de achar a lista que está na
      // tela com o handler dela, não a da busca anterior
      flushSync(() =>
        target.render(
          createElement(Component, {
            ...props,
            registerKeyHandler: (fn) => {
              keyHandler = fn
            }
          })
        )
      )
      position(props.clientRect?.() ?? null)
    }

    return {
      onStart: (props: SuggestionProps<T, S>) => {
        el = document.createElement('div')
        // marcador lido por FocusOverlay e NotebooksPage: com o popup aberto, Esc não sai do modo foco
        el.dataset.suggestionPopup = 'true'
        el.style.position = 'fixed'
        el.style.zIndex = '9999'
        const host = props.editor.view.dom.closest('[data-popup-root]') ?? document.body
        host.appendChild(el)
        root = createRoot(el)
        resize = new ResizeObserver(() => position(null))
        resize.observe(el)
        render(props)
      },
      onUpdate: (props: SuggestionProps<T, S>) => render(props),
      onKeyDown: (props: SuggestionKeyDownProps) => {
        if (props.event.key === 'Escape') return false
        return keyHandler ? keyHandler(props.event) : false
      },
      onExit: () => {
        resize?.disconnect()
        resize = null
        anchor = null
        root?.unmount()
        el?.remove()
        el = null
        root = null
        keyHandler = null
      }
    }
  }
}
