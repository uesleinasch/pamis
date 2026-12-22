import { useEffect, useState } from 'react'
import { Grid, Tooltip, theme } from 'antd'
import { Info, Plug, Waypoints } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  activeRunCounts,
  type ActiveRunCounts
} from '@renderer/components/workflow/workflowCentral'
import { ACTIVE_RUN } from '@renderer/components/workflow/runView'
import {
  describeIntegration,
  describeMcp,
  type StatusTone,
  type StatusView
} from './integrationStatus'
import { useIntegrationStatus } from './useIntegrationStatus'
import { subscribeLive } from '@renderer/hooks/useLiveLoad'

function StatusItem({ view, dot = true }: { view: StatusView; dot?: boolean }): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const colors: Record<StatusTone, string> = {
    ok: token.colorSuccess,
    busy: token.colorInfo,
    error: token.colorError,
    off: token.colorBorder
  }
  const clickable = view.tone === 'error'
  const content = (
    <span
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? () => navigate('/settings') : undefined}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === 'Enter' || event.key === ' ') navigate('/settings')
            }
          : undefined
      }
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        cursor: clickable ? 'pointer' : 'default',
        color: view.tone === 'error' ? token.colorError : undefined
      }}
    >
      {dot && (
        <span
          aria-hidden
          className={
            view.tone === 'busy' ? 'animate-pulse-slow motion-reduce:animate-none' : undefined
          }
          style={{ width: 7, height: 7, borderRadius: 999, background: colors[view.tone] }}
        />
      )}
      {view.text}
    </span>
  )
  return view.tooltip ? <Tooltip title={view.tooltip}>{content}</Tooltip> : content
}

function RunsStatus(): React.JSX.Element | null {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const [counts, setCounts] = useState<ActiveRunCounts | null>(null)

  useEffect(() => {
    const load = (): void =>
      void window.api
        .listWorkflowRuns({ status: ACTIVE_RUN })
        .then((runs) => setCounts(activeRunCounts(runs)))
        .catch((error) => console.error('Falha ao contar as execuções:', error))
    load()
    return subscribeLive({ workflows: true, runs: true }, load)
  }, [])

  if (!counts || counts.rodando + counts.pausada + counts.aguardando + counts.fila === 0)
    return null
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' } as const
  const parts = [
    { n: counts.rodando, label: 'rodando' },
    { n: counts.pausada, label: counts.pausada === 1 ? 'pausada' : 'pausadas' },
    { n: counts.aguardando, label: 'aguardando você' },
    { n: counts.fila, label: 'na fila' }
  ].filter((p) => p.n > 0)
  const open = (): void => void navigate('/workflows?tab=runs')

  return (
    <Tooltip title="Abrir execuções">
      <span
        role="link"
        tabIndex={0}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') open()
        }}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
      >
        <Waypoints size={12} strokeWidth={1.75} aria-hidden />
        {parts.map((p, i) => (
          <span key={p.label}>
            {i > 0 && ' · '}
            <span style={mono}>{p.n}</span> {p.label}
          </span>
        ))}
      </span>
    </Tooltip>
  )
}

export function StatusBar(): React.JSX.Element {
  const { token } = theme.useToken()
  const location = useLocation()
  const screens = Grid.useBreakpoint()
  const { snapshot, now } = useIntegrationStatus(location.pathname)
  const wide = screens.md !== false

  return (
    <footer
      role="status"
      aria-label="Estado das integrações e das execuções"
      style={{
        height: 28,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        gap: 16,
        paddingInline: 12,
        fontSize: 12,
        color: token.colorTextSecondary,
        background: token.colorBgContainer,
        borderTop: `1px solid ${token.colorBorderSecondary}`,
        overflow: 'hidden',
        whiteSpace: 'nowrap'
      }}
    >
      <StatusItem view={describeIntegration('Notion', snapshot.notion, now)} />
      {wide && <StatusItem view={describeIntegration('Google Calendar', snapshot.google, now)} />}
      {wide && <StatusItem view={describeIntegration('Jira', snapshot.jira, now)} />}
      {wide && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Plug size={12} strokeWidth={1.75} aria-hidden />
          <StatusItem view={describeMcp(snapshot.mcp)} dot={false} />
        </span>
      )}
      <RunsStatus />
      {wide && (
        <Tooltip title="Para sair de vez, use Sair no ícone da bandeja.">
          <span
            style={{
              marginInlineStart: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            <Info size={12} strokeWidth={1.75} aria-hidden />
            Fechar a janela mantém a Pamis na bandeja
          </span>
        </Tooltip>
      )}
    </footer>
  )
}
