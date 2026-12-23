import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  App,
  Button,
  ConfigProvider,
  Grid,
  Input,
  Modal,
  Tooltip,
  theme,
  type InputRef
} from 'antd'
import {
  ChevronDown,
  Columns2,
  FolderKanban,
  FolderOpen,
  ListTodo,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
  SquareTerminal,
  X
} from 'lucide-react'
import type { TerminalSession } from '@shared/types'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import {
  TERMINAL_HEIGHT_KEY,
  TERMINAL_ZOOM_KEY,
  TERMINAL_ZOOM_MAX,
  TERMINAL_ZOOM_MIN,
  TERMINAL_ZOOM_STEP,
  clampTerminalZoom
} from '@renderer/lib/terminalPrefs'
import { sameOwner, useTerminalStore } from '@renderer/stores/terminalStore'
import { groupOf } from '@renderer/stores/terminalPanes'
import { buildTheme } from '@renderer/theme/buildTheme'
import { TERMINAL } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { TAB_ICON_COMPONENTS } from './tabIcons'
import { TerminalSessionMenu } from './TerminalSessionMenu'
import { TerminalView } from './TerminalView'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import {
  TERMINAL_MAXIMIZE_SHORTCUT_LABEL,
  TERMINAL_SHORTCUT_LABEL,
  terminalShortcut
} from './terminalKeys'
import { registerTerminalNotifier, terminalNotice } from './terminalNotices'

const MIN_HEIGHT = 120
const BASE_FONT_SIZE = 13
const MIN_PANE_SHARE = 0.1
const BUSY_POLL_MS = 2000
const TERMINAL_CSS_VAR_KEY = 'ct-term-theme'

const TERMINAL_VARS = {
  '--ct-term-bg': TERMINAL.background,
  '--ct-term-border': TERMINAL.border,
  '--ct-term-hover': TERMINAL.hover,
  '--ct-term-text': TERMINAL.text,
  '--ct-term-text2': TERMINAL.text2,
  '--ct-term-meta': TERMINAL.meta,
  '--ct-term-accent': TERMINAL.accent
} as React.CSSProperties

function clampHeight(height: number): number {
  return Math.round(Math.min(Math.max(height, MIN_HEIGHT), window.innerHeight * 0.7))
}

function defaultTabLabels(sessions: TerminalSession[]): Map<string, string> {
  const labels = new Map<string, string>()
  const seen = new Map<string, number>()
  for (const session of sessions) {
    const key = `${session.owner.kind}:${session.owner.id}`
    const count = sessions.filter((s) => sameOwner(s.owner, session.owner)).length
    const index = (seen.get(key) ?? 0) + 1
    seen.set(key, index)
    labels.set(session.id, count > 1 ? `${session.ownerName} (${index})` : session.ownerName)
  }
  return labels
}

function TabTitleInput({
  initial,
  onDone
}: {
  initial: string
  onDone: (value: string | null) => void
}): React.JSX.Element {
  const ref = useRef<InputRef>(null)
  const done = useRef(false)

  useEffect(() => {
    const frame = requestAnimationFrame(() => ref.current?.select())
    return () => cancelAnimationFrame(frame)
  }, [])

  const finish = (value: string | null): void => {
    if (done.current) return
    done.current = true
    onDone(value)
  }

  return (
    <Input
      ref={ref}
      size="small"
      autoFocus
      defaultValue={initial}
      maxLength={60}
      aria-label="Nome do terminal"
      style={{ width: 160 }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') finish(event.currentTarget.value)
        if (event.key === 'Escape') finish(null)
      }}
      onBlur={(event) => finish(event.currentTarget.value)}
    />
  )
}

function SessionIcon({
  session,
  size
}: {
  session: TerminalSession
  size: number
}): React.JSX.Element {
  const Icon = session.icon ? TAB_ICON_COMPONENTS[session.icon] : SquareTerminal
  return (
    <Icon
      size={size}
      strokeWidth={1.75}
      aria-hidden
      style={{ flex: 'none', color: session.color ?? undefined }}
    />
  )
}

function BusyDot({ session }: { session: TerminalSession }): React.JSX.Element | null {
  if (!session.busy) return null
  return (
    <span
      role="img"
      aria-label="Processo em execução"
      title="Processo em execução"
      style={{
        width: 6,
        height: 6,
        borderRadius: '50%',
        flex: 'none',
        background: TERMINAL.accent
      }}
    />
  )
}

function connectorFor(index: number, size: number): string {
  if (size < 2) return ''
  if (index === 0) return '┌'
  return index === size - 1 ? '└' : '├'
}

function BarButton({
  title,
  tooltip = title,
  icon,
  disabled,
  onClick
}: {
  title: string
  tooltip?: string
  icon: React.ReactNode
  disabled?: boolean
  onClick: (event: React.MouseEvent<HTMLElement>) => void
}): React.JSX.Element {
  return (
    <Tooltip title={tooltip}>
      <Button
        type="text"
        size="small"
        aria-label={title}
        icon={icon}
        disabled={disabled}
        onClick={onClick}
      />
    </Tooltip>
  )
}

export function TerminalPanel(): React.JSX.Element | null {
  const { density } = useThemeSettings()
  const { notification } = App.useApp()
  useEffect(() => {
    registerTerminalNotifier(notification)
    return () => registerTerminalNotifier(null)
  }, [notification])
  const terminalTheme = useMemo(() => buildTheme('dark', density, TERMINAL_CSS_VAR_KEY), [density])
  return (
    <ConfigProvider theme={terminalTheme}>
      <TerminalPanelBody />
    </ConfigProvider>
  )
}

function TerminalPanelBody(): React.JSX.Element | null {
  const { token } = theme.useToken()
  const narrow = Grid.useBreakpoint().sm === false
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const sessions = useTerminalStore((s) => s.sessions)
  const groups = useTerminalStore((s) => s.groups)
  const activeId = useTerminalStore((s) => s.activeId)
  const open = useTerminalStore((s) => s.open)
  const maximized = useTerminalStore((s) => s.maximized)
  const [weights, setWeights] = useState<Record<string, number>>({})
  const panesRef = useRef<HTMLDivElement>(null)
  const [height, setHeight] = usePersistedState(TERMINAL_HEIGHT_KEY, 280)
  const [storedZoom, setStoredZoom] = usePersistedState(TERMINAL_ZOOM_KEY, 100)
  const zoom = clampTerminalZoom(storedZoom)
  const zoomResetRef = useRef<HTMLButtonElement>(null)
  const stepZoom = (event: React.MouseEvent<HTMLElement>, step: number): void => {
    const next = clampTerminalZoom(zoom + step)
    setStoredZoom(next)
    const atLimit = next === TERMINAL_ZOOM_MIN || next === TERMINAL_ZOOM_MAX
    if (atLimit && document.activeElement === event.currentTarget) zoomResetRef.current?.focus()
  }
  const [dragHeight, setDragHeight] = useState<number | null>(null)
  const [pendingClose, setPendingClose] = useState<TerminalSession | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)

  useEffect(() => {
    const store = useTerminalStore.getState()
    void store.refresh()
    const offExit = window.api.onTerminalExit((id, code) => store.markExited(id, code))
    const offRemoved = window.api.onTerminalRemoved((id) => store.forget(id))
    const onKeyDown = (event: KeyboardEvent): void => {
      const shortcut = terminalShortcut(event)
      if (!shortcut) return
      event.preventDefault()
      const state = useTerminalStore.getState()
      if (state.sessions.length === 0) return
      if (shortcut === 'toggle') state.toggle()
      else state.toggleMaximized()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      offExit()
      offRemoved()
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const interval = window.setInterval(
      () => void useTerminalStore.getState().refresh(),
      BUSY_POLL_MS
    )
    return () => window.clearInterval(interval)
  }, [open])

  const defaultLabels = useMemo(() => defaultTabLabels(sessions), [sessions])
  const byId = useMemo(() => new Map(sessions.map((s) => [s.id, s])), [sessions])
  const labelOf = (session: TerminalSession): string =>
    session.title ?? defaultLabels.get(session.id) ?? session.ownerName

  const finishRename = (session: TerminalSession, value: string | null): void => {
    setEditingId(null)
    if (value === null || value.trim() === labelOf(session)) return
    const title = value.trim() === defaultLabels.get(session.id) ? null : value
    void useTerminalStore.getState().customize(session.id, { title })
  }
  const active = activeId ? (byId.get(activeId) ?? null) : null
  const activeGroup = groupOf({ groups, activeId }, activeId) ?? []
  const split = activeGroup.length > 1

  if (!active) return null

  const requestClose = async (session: TerminalSession): Promise<void> => {
    const fresh = (await window.api.terminalList()).find((s) => s.id === session.id)
    if (fresh?.busy) {
      setPendingClose(fresh)
      setConfirmOpen(true)
    } else await useTerminalStore.getState().close(session.id)
  }

  const goToOwner = (): void => {
    const route = `/${active.owner.kind}/${active.owner.id}`
    if (maximized) useTerminalStore.getState().toggleMaximized()
    if (pathname !== route) void navigate(route)
  }

  const openDirectory = async (): Promise<void> => {
    const error = await window.api.terminalOpenDirectory(active.id)
    if (error) terminalNotice('error', error)
  }

  const weightOf = (id: string): number => weights[id] ?? 1

  const startPaneResize = (event: React.MouseEvent, index: number): void => {
    event.preventDefault()
    const container = panesRef.current
    if (!container) return
    const leftId = activeGroup[index]
    const rightId = activeGroup[index + 1]
    const total = activeGroup.reduce((sum, id) => sum + weightOf(id), 0)
    const pair = weightOf(leftId) + weightOf(rightId)
    const startLeft = weightOf(leftId)
    const startX = event.clientX
    const width = container.getBoundingClientRect().width
    const min = total * MIN_PANE_SHARE
    const onMove = (move: MouseEvent): void => {
      const delta = ((move.clientX - startX) / width) * total
      const left = Math.min(Math.max(startLeft + delta, min), pair - min)
      setWeights((prev) => ({ ...prev, [leftId]: left, [rightId]: pair - left }))
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startResize = (event: React.MouseEvent): void => {
    event.preventDefault()
    const startY = event.clientY
    const startHeight = height
    let latest = startHeight
    const onMove = (move: MouseEvent): void => {
      latest = clampHeight(startHeight + startY - move.clientY)
      setDragHeight(latest)
    }
    const onUp = (): void => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      setDragHeight(null)
      setHeight(latest)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const renderLabel = (session: TerminalSession, where: 'header' | 'list'): React.JSX.Element =>
    editingId === `${where}:${session.id}` ? (
      <TabTitleInput initial={labelOf(session)} onDone={(value) => finishRename(session, value)} />
    ) : (
      <span
        title={`${labelOf(session)} (clique duas vezes para renomear)`}
        onDoubleClick={(event) => {
          event.stopPropagation()
          setEditingId(`${where}:${session.id}`)
        }}
        className={session.exitCode !== null ? 'ct-ellipsis ct-term-exited' : 'ct-ellipsis'}
      >
        {labelOf(session)}
      </span>
    )

  const canDetach = (id: string): boolean => (groupOf({ groups, activeId }, id)?.length ?? 0) > 1
  const icon = (Icon: typeof Plus, size = 14): React.JSX.Element => (
    <Icon size={size} strokeWidth={1.75} aria-hidden />
  )

  return (
    <section
      aria-label="Terminal"
      className={`ct-term ${TERMINAL_CSS_VAR_KEY}`}
      style={{
        ...TERMINAL_VARS,
        ...(open ? {} : { display: 'none' }),
        ...(maximized
          ? { position: 'fixed', inset: 0, zIndex: 40 }
          : {
              position: 'relative',
              flex: 'none',
              borderTop: `1px solid ${TERMINAL.border}`,
              height: clampHeight(dragHeight ?? height)
            })
      }}
    >
      {!maximized && (
        <div
          onMouseDown={startResize}
          title="Arraste para redimensionar o terminal"
          className="ct-term-resize"
        />
      )}
      <div className="ct-term-bar" style={narrow ? { gap: 0 } : undefined}>
        <TerminalSessionMenu
          session={active}
          canDetach={canDetach(active.id)}
          onRename={() => setEditingId(`header:${active.id}`)}
        >
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontSize: 12
            }}
          >
            <SessionIcon session={active} size={14} />
            <BusyDot session={active} />
            {renderLabel(active, 'header')}
          </div>
        </TerminalSessionMenu>
        {!split && active.exitCode !== null && (
          <Tooltip title={narrow ? 'Reiniciar' : null}>
            <Button
              type="text"
              size="small"
              aria-label="Reiniciar"
              icon={icon(RotateCcw, 12)}
              style={{ color: token.colorPrimary }}
              onClick={() => void useTerminalStore.getState().restart(active.id)}
            >
              {narrow ? null : 'Reiniciar'}
            </Button>
          </Tooltip>
        )}
        <BarButton
          title={active.owner.kind === 'project' ? 'Ir para o projeto' : 'Ir para a task'}
          icon={icon(active.owner.kind === 'project' ? FolderKanban : ListTodo)}
          onClick={goToOwner}
        />
        <BarButton
          title="Abrir o diretório de trabalho"
          tooltip={`Abrir o diretório de trabalho: ${active.cwd}`}
          icon={icon(FolderOpen)}
          onClick={() => void openDirectory()}
        />
        <div
          role="group"
          aria-label="Tamanho da fonte"
          style={{
            display: 'flex',
            flex: 'none',
            border: '1px solid var(--ct-term-border)',
            borderRadius: token.borderRadiusSM
          }}
        >
          <BarButton
            title="Diminuir a fonte"
            icon={icon(Minus)}
            disabled={zoom === TERMINAL_ZOOM_MIN}
            onClick={(event) => stepZoom(event, -TERMINAL_ZOOM_STEP)}
          />
          <Tooltip title="Voltar a 100%">
            <Button
              type="text"
              size="small"
              ref={zoomResetRef}
              aria-label={`Tamanho da fonte ${zoom}%, voltar a 100%`}
              aria-live="polite"
              style={{
                minWidth: 44,
                padding: '0 4px',
                fontFamily: token.fontFamilyCode,
                fontSize: 12,
                fontVariantNumeric: 'tabular-nums'
              }}
              onClick={() => setStoredZoom(100)}
            >
              {zoom}%
            </Button>
          </Tooltip>
          <BarButton
            title="Aumentar a fonte"
            icon={icon(Plus)}
            disabled={zoom === TERMINAL_ZOOM_MAX}
            onClick={(event) => stepZoom(event, TERMINAL_ZOOM_STEP)}
          />
        </div>
        <BarButton
          title={
            active.owner.kind === 'project'
              ? 'Novo terminal para este projeto'
              : 'Novo terminal para esta task'
          }
          icon={icon(Plus)}
          onClick={() => void useTerminalStore.getState().createSession(active.owner)}
        />
        <BarButton
          title="Dividir: novo terminal ao lado"
          icon={icon(Columns2)}
          onClick={() => void useTerminalStore.getState().splitNew(active.owner)}
        />
        <BarButton
          title="Encerrar terminal"
          icon={icon(X)}
          onClick={() => void requestClose(active)}
        />
        <BarButton
          title={`${maximized ? 'Restaurar' : 'Tela cheia'} (${TERMINAL_MAXIMIZE_SHORTCUT_LABEL})`}
          icon={maximized ? icon(Minimize2) : icon(Maximize2)}
          onClick={() => useTerminalStore.getState().toggleMaximized()}
        />
        <BarButton
          title={`Minimizar (os processos continuam rodando) (${TERMINAL_SHORTCUT_LABEL})`}
          icon={icon(ChevronDown, 16)}
          onClick={() => useTerminalStore.getState().setOpen(false)}
        />
      </div>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'clip' }}>
        <div ref={panesRef} style={{ flex: 1, minWidth: 0, display: 'flex' }}>
          {sessions.map((session) => {
            const index = activeGroup.indexOf(session.id)
            const focused = session.id === active.id
            return (
              <div
                key={session.id}
                onMouseDownCapture={() => {
                  if (!focused) useTerminalStore.getState().activate(session.id)
                }}
                style={{
                  minWidth: 0,
                  overflow: 'clip',
                  display: index === -1 ? 'none' : 'flex',
                  flexDirection: 'column',
                  order: index * 2,
                  flexGrow: weightOf(session.id),
                  flexBasis: 0
                }}
              >
                {split && (
                  <div className={focused ? 'ct-term-pane-head focused' : 'ct-term-pane-head'}>
                    <SessionIcon session={session} size={12} />
                    <span
                      className={
                        session.exitCode !== null ? 'ct-ellipsis ct-term-exited' : 'ct-ellipsis'
                      }
                    >
                      {labelOf(session)}
                    </span>
                    {session.exitCode !== null && (
                      <Button
                        type="text"
                        size="small"
                        icon={icon(RotateCcw, 11)}
                        style={{ marginLeft: 'auto', color: token.colorPrimary, height: 24 }}
                        onClick={() => void useTerminalStore.getState().restart(session.id)}
                      >
                        Reiniciar
                      </Button>
                    )}
                  </div>
                )}
                <div style={{ flex: 1, minHeight: 0 }}>
                  <RegionBoundary region="terminal" resetKeys={[session.id]} surface>
                    <TerminalView
                      session={session}
                      visible={open && index !== -1}
                      focused={focused}
                      fontSize={(BASE_FONT_SIZE * zoom) / 100}
                    />
                  </RegionBoundary>
                </div>
              </div>
            )
          })}
          {activeGroup.slice(1).map((id, i) => (
            <div
              key={`divider-${id}`}
              onMouseDown={(event) => startPaneResize(event, i)}
              title="Arraste para redimensionar os painéis"
              className="ct-term-divider"
              style={{ order: i * 2 + 1 }}
            />
          ))}
        </div>
        {sessions.length > 1 && (
          <nav className="ct-term-list" aria-label="Terminais abertos">
            {groups.map((group) =>
              group.map((id, index) => {
                const session = byId.get(id)
                if (!session) return null
                const inActiveGroup = activeGroup.includes(id)
                const state = id === active.id ? ' active' : inActiveGroup ? ' grouped' : ''
                return (
                  <TerminalSessionMenu
                    key={id}
                    session={session}
                    canDetach={group.length > 1}
                    onRename={() => setEditingId(`list:${id}`)}
                  >
                    <div
                      className={`ct-term-item${state}`}
                      style={
                        session.color ? { boxShadow: `inset 2px 0 0 ${session.color}` } : undefined
                      }
                    >
                      {editingId === `list:${id}` ? (
                        <div className="ct-term-item-main">
                          <SessionIcon session={session} size={13} />
                          {renderLabel(session, 'list')}
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="ct-term-item-main"
                          aria-current={id === active.id ? 'true' : undefined}
                          onClick={() => useTerminalStore.getState().activate(id)}
                        >
                          <span
                            aria-hidden
                            className="font-mono"
                            style={{ width: 12, flex: 'none', textAlign: 'center', opacity: 0.6 }}
                          >
                            {connectorFor(index, group.length)}
                          </span>
                          <SessionIcon session={session} size={13} />
                          <BusyDot session={session} />
                          {renderLabel(session, 'list')}
                        </button>
                      )}
                      <Button
                        type="text"
                        size="small"
                        className="ct-term-item-close"
                        aria-label={`Encerrar ${labelOf(session)}`}
                        icon={icon(X, 12)}
                        style={{ width: 24, height: 24, minWidth: 24 }}
                        onClick={() => void requestClose(session)}
                      />
                    </div>
                  </TerminalSessionMenu>
                )
              })
            )}
          </nav>
        )}
      </div>

      <Modal
        open={confirmOpen}
        title="Encerrar terminal?"
        okText="Encerrar"
        cancelText="Cancelar"
        okButtonProps={{ danger: true }}
        onCancel={() => setConfirmOpen(false)}
        onOk={() => {
          if (pendingClose) void useTerminalStore.getState().close(pendingClose.id)
          setConfirmOpen(false)
        }}
        afterClose={() => setPendingClose(null)}
      >
        Há um processo rodando neste terminal. Encerrar mata o processo; o diretório de trabalho
        continua vinculado {pendingClose?.owner.kind === 'project' ? 'ao projeto' : 'à task'}.
      </Modal>
    </section>
  )
}
