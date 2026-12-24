import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { theme } from 'antd'

interface FocusOverlayProps {
  open: boolean
  onExit: () => void
  label: string
  bar: ReactNode
  header?: ReactNode
  style?: CSSProperties
  children: ReactNode
}

export const FOCUS_BAR_HEIGHT = 48

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  )
}

export function FocusOverlay({
  open,
  onExit,
  label,
  bar,
  header,
  style,
  children
}: FocusOverlayProps): React.JSX.Element {
  const { token } = theme.useToken()
  const rootRef = useRef<HTMLDivElement>(null)
  const onExitRef = useRef(onExit)
  onExitRef.current = onExit

  useEffect(() => {
    if (!open) return
    const root = rootRef.current
    const active = document.activeElement
    const opener = active instanceof HTMLElement && active !== document.body ? active : null
    root?.focus()

    // o menu de / ou @ fecha no próprio keydown (antes da fase de bolha), então o estado vale de antes
    let popupOpen = false
    const onKeyDownCapture = (event: KeyboardEvent): void => {
      if (event.key === 'Escape')
        popupOpen = document.querySelector('[data-suggestion-popup]') !== null
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (!root) return
      if (event.key === 'Tab') {
        const items = focusables(root)
        if (items.length === 0) return
        const first = items[0]
        const last = items[items.length - 1]
        const active = document.activeElement
        if (!root.contains(active)) {
          event.preventDefault()
          first.focus()
        } else if (event.shiftKey && active === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
        return
      }
      if (event.key !== 'Escape' || popupOpen) return
      // o ProseMirror faz preventDefault em todo Esc, sem usá-lo para nada
      const fromEditor = event.target instanceof Element && !!event.target.closest('.ProseMirror')
      if (event.defaultPrevented && !fromEditor) return
      onExitRef.current()
    }
    window.addEventListener('keydown', onKeyDownCapture, true)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDownCapture, true)
      window.removeEventListener('keydown', onKeyDown)
      requestAnimationFrame(() => {
        const target = opener?.isConnected
          ? opener
          : root?.querySelector<HTMLElement>('[data-focus-opener]')
        target?.focus()
      })
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      tabIndex={open ? -1 : undefined}
      role={open ? 'dialog' : undefined}
      aria-modal={open ? true : undefined}
      aria-label={open ? label : undefined}
      style={
        open
          ? {
              position: 'fixed',
              inset: 0,
              zIndex: token.zIndexPopupBase,
              display: 'flex',
              flexDirection: 'column',
              outline: 'none',
              background: token.colorBgContainer,
              color: token.colorText
            }
          : { display: 'flex', flexDirection: 'column', minWidth: 0, ...style }
      }
    >
      {open ? (
        <div
          style={{
            height: FOCUS_BAR_HEIGHT,
            flex: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            paddingLeft: 'max(12px, env(safe-area-inset-left, 0px))',
            paddingRight: 'max(12px, env(safe-area-inset-right, 0px))',
            minWidth: 0,
            borderBottom: `1px solid ${token.colorBorderSecondary}`
          }}
        >
          {bar}
        </div>
      ) : (
        header
      )}
      {children}
    </div>
  )
}
