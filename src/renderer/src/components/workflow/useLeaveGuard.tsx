import { useEffect, useRef } from 'react'
import { App, Flex, Typography, theme } from 'antd'
import { TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { createLeaveGuard, createPopDispatcher, hashRoute } from './leaveGuard'

type HistoryWrite = History['pushState']

// Registrado no import, antes do HashRouter: no window os ouvintes de popstate rodam na ordem de
// registro, e o do router desmontaria a tela antes de o guard reverter a volta.
const popGuards = createPopDispatcher<PopStateEvent>()
window.addEventListener('popstate', popGuards.dispatch, true)

function historyIdx(state: unknown): unknown {
  return (state as { idx?: unknown } | null)?.idx
}

export interface LeaveTexts {
  title: string
  text: string
}

export function useLeaveGuard(active: boolean, subject: string | LeaveTexts): void {
  const { modal } = App.useApp()
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate

  useEffect(() => {
    if (!active) return
    const { history } = window
    const original = { pushState: history.pushState, replaceState: history.replaceState }
    const guard = createLeaveGuard(window.location.hash, historyIdx(history.state))
    let released = false

    const confirm = (leave: () => void): void => {
      modal.confirm({
        title: typeof subject === 'string' ? 'Sair sem salvar?' : subject.title,
        focusable: { autoFocusButton: 'cancel' },
        icon: (
          <TriangleAlert
            size={22}
            strokeWidth={1.75}
            aria-hidden
            color={token.colorWarning}
            style={{ marginInlineEnd: 12, flexShrink: 0 }}
          />
        ),
        content:
          typeof subject === 'string' ? (
            <Flex vertical gap={8} style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span>
                {subject} mudou fora desta tela e as suas mudanças ainda não foram salvas. Se sair
                agora, elas se perdem e fica a versão nova.
              </span>
              <Typography.Text type="secondary">
                Para guardar as suas, fique e escolha Manter as minhas no aviso.
              </Typography.Text>
            </Flex>
          ) : (
            <span style={{ overflowWrap: 'anywhere' }}>{subject.text}</span>
          ),
        okText: 'Descartar',
        okButtonProps: { danger: true },
        cancelText: 'Ficar',
        onOk: () => {
          release()
          leave()
        },
        onCancel: () => guard.settle()
      })
    }

    const intercept = (method: 'pushState' | 'replaceState'): HistoryWrite =>
      function (data, unused, url) {
        const decision = guard.navigate(url)
        if (decision === 'pass') {
          original[method].call(history, data, unused, url)
          guard.moved(historyIdx(history.state))
        } else if (decision === 'ask')
          confirm(
            () =>
              void navigateRef.current(hashRoute(String(url)), {
                replace: method === 'replaceState',
                state: (data as { usr?: unknown } | null)?.usr
              })
          )
      }
    const pushState = intercept('pushState')
    const replaceState = intercept('replaceState')

    const onPop = (event: PopStateEvent): void => {
      const decision = guard.pop(window.location.hash, historyIdx(event.state))
      if (decision.kind === 'pass') return
      event.stopImmediatePropagation()
      if (decision.kind === 'swallow') return
      history.go(-decision.delta)
      if (decision.ask) confirm(() => history.go(decision.delta))
    }

    const onClick = (event: MouseEvent): void => {
      if (event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const link = (event.target as Element | null)?.closest?.('a[href^="#"]')
      const href = link?.getAttribute('href')
      if (!href || (link?.getAttribute('target') ?? '_self') !== '_self') return
      const decision = guard.navigate(href)
      if (decision === 'pass') return
      event.preventDefault()
      if (decision === 'ask') confirm(() => void navigateRef.current(hashRoute(href)))
    }

    const release = (): void => {
      if (released) return
      released = true
      if (history.pushState === pushState) history.pushState = original.pushState
      if (history.replaceState === replaceState) history.replaceState = original.replaceState
      popGuards.delete(onPop)
      document.removeEventListener('click', onClick, true)
    }

    history.pushState = pushState
    history.replaceState = replaceState
    popGuards.add(onPop)
    document.addEventListener('click', onClick, true)
    return release
  }, [active, subject, modal, token.colorWarning])
}
