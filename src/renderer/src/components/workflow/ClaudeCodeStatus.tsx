import { Alert, App, Button, Descriptions, Flex, Popover, Typography, theme } from 'antd'
import { Copy, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ClaudeStatus } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { claudeState, loginDaysLeft, type ClaudeState } from './workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const INSTALL_URL = 'https://docs.claude.com/en/docs/claude-code/setup'
const INSTALL_COMMAND = 'curl -fsSL https://claude.ai/install.sh | bash'

const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

const SUMMARY: Record<ClaudeState, string> = {
  missing: 'não encontrado',
  'logged-out': 'sem login',
  expiring: 'login acabando',
  'mcp-off': 'MCP desligado',
  ok: 'pronto'
}

interface ClaudeStatusButtonProps {
  status: ClaudeStatus | null
  checking: boolean
  compact: boolean
  onRecheck: () => Promise<ClaudeStatus | null>
}

export function ClaudeStatusButton({
  status,
  checking,
  compact,
  onRecheck
}: ClaudeStatusButtonProps): React.JSX.Element {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const now = new Date()
  const state = status ? claudeState(status, now) : null
  const dot =
    state === null
      ? token.colorTextQuaternary
      : state === 'missing' || state === 'logged-out'
        ? token.colorError
        : state === 'ok'
          ? token.colorSuccess
          : token.colorWarning
  const days = status ? loginDaysLeft(status, now) : null
  const mono = { fontFamily: token.fontFamilyCode, fontSize: 12 }
  const warn = { color: token.colorWarningText }

  const login = !status?.binary ? (
    '—'
  ) : !status.logged_in ? (
    <span style={warn}>sem login</span>
  ) : status.login_expires_at && days !== null ? (
    state === 'expiring' ? (
      <span style={warn}>
        acaba em {shortDate(status.login_expires_at)}, em {days} {days === 1 ? 'dia' : 'dias'}
      </span>
    ) : (
      <span>
        válido até <span style={mono}>{shortDate(status.login_expires_at)}</span>
      </span>
    )
  ) : (
    'válido'
  )

  const recheck = async (): Promise<void> => {
    const next = await onRecheck()
    if (!next) message.error('Não consegui conferir o Claude Code.')
    else if (!next.binary) message.warning('Claude Code ainda não encontrado.')
    else
      message.success(`Claude Code ${next.version ?? ''} ${SUMMARY[claudeState(next, new Date())]}`)
  }

  const content = (
    <div style={{ width: 300, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Descriptions
        size="small"
        column={1}
        colon={false}
        styles={{ label: { width: 72 } }}
        items={[
          {
            key: 'bin',
            label: 'Binário',
            children: status?.binary ? (
              <Typography.Text style={mono} ellipsis={{ tooltip: status.binary }}>
                {status.binary}
              </Typography.Text>
            ) : (
              <Typography.Text type="danger">não encontrado</Typography.Text>
            )
          },
          {
            key: 'version',
            label: 'Versão',
            children: status?.version ? <span style={mono}>{status.version}</span> : '—'
          },
          { key: 'login', label: 'Login', children: login },
          {
            key: 'mcp',
            label: 'MCP',
            children: !status?.mcp_running ? (
              <span style={warn}>desligado</span>
            ) : status.mcp_address ? (
              <span style={mono}>{status.mcp_address}</span>
            ) : (
              'ligado'
            )
          }
        ]}
      />
      {status?.error && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {status.error}
        </Typography.Text>
      )}
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        A Pamis chama o binário direto, sem passar pelo shell.
      </Typography.Text>
      <Button
        size="small"
        icon={<RefreshCw {...ICON} />}
        loading={checking}
        onClick={() => void recheck()}
        style={{ alignSelf: 'start' }}
      >
        Verificar de novo
      </Button>
    </div>
  )

  const detail = !status ? (
    'conferindo…'
  ) : state === 'ok' && status.version ? (
    <>
      <span style={mono}>{status.version}</span>
      {status.login_expires_at && ` · login até ${shortDate(status.login_expires_at)}`}
    </>
  ) : state === 'expiring' && status.login_expires_at ? (
    `login até ${shortDate(status.login_expires_at)}`
  ) : (
    SUMMARY[state ?? 'ok']
  )

  return (
    <Popover trigger="click" placement="bottomRight" title="Claude Code" content={content}>
      <Button aria-label={`Claude Code: ${state ? SUMMARY[state] : 'conferindo'}`}>
        <span
          aria-hidden
          style={{ width: 8, height: 8, borderRadius: 999, flex: 'none', background: dot }}
        />
        {compact ? (
          'Claude Code'
        ) : (
          <span>
            Claude Code{' '}
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {detail}
            </Typography.Text>
          </span>
        )}
      </Button>
    </Popover>
  )
}

interface ClaudeStatusAlertProps {
  status: ClaudeStatus | null
  checking: boolean
  onRecheck: () => Promise<ClaudeStatus | null>
  onPickBinary: () => Promise<ClaudeStatus | null>
}

export function ClaudeStatusAlert({
  status,
  checking,
  onRecheck,
  onPickBinary
}: ClaudeStatusAlertProps): React.JSX.Element | null {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const navigate = useNavigate()
  if (!status) return null
  const now = new Date()
  const state = claudeState(status, now)
  const copy = (command: string): void => {
    void navigator.clipboard
      .writeText(command)
      .then(() => message.success(`Copiado: ${command}`))
      .catch(() => message.error('Não consegui copiar.'))
  }
  const copyButton = (command: string): React.ReactNode => (
    <Button size="small" icon={<Copy {...ICON} />} onClick={() => copy(command)}>
      Copiar comando
    </Button>
  )
  const style = { marginBottom: 12 }
  const found = (next: ClaudeStatus): string =>
    ['Claude Code', next.version, 'encontrado.'].filter(Boolean).join(' ')
  const pick = async (): Promise<void> => {
    try {
      const next = await onPickBinary()
      if (next?.binary) message.success(found(next))
    } catch (error) {
      message.error(errorMessage(error))
    }
  }
  const searchAgain = async (): Promise<void> => {
    const next = await onRecheck()
    if (!next) message.error('Não consegui conferir o Claude Code.')
    else if (!next.binary) message.warning('Claude Code ainda não encontrado.')
    else message.success(found(next))
  }

  if (state === 'missing')
    return (
      <Alert
        type="warning"
        showIcon
        style={style}
        title="Claude Code não encontrado"
        description={
          <Flex vertical gap={6} style={{ minWidth: 0 }}>
            <span>
              Instale o Claude Code e faça login: até lá, nada roda (botão, agenda e MCP).
            </span>
            <Typography.Text
              copyable={{ text: INSTALL_COMMAND, tooltips: ['Copiar comando', 'Copiado'] }}
              style={{
                fontFamily: token.fontFamilyCode,
                fontSize: 12,
                overflowWrap: 'anywhere'
              }}
            >
              {INSTALL_COMMAND}
            </Typography.Text>
          </Flex>
        }
        action={
          <Flex vertical gap={6}>
            <Button
              size="small"
              icon={<ExternalLink {...ICON} />}
              onClick={() => void window.api.appOpenExternal(INSTALL_URL)}
            >
              Como instalar
            </Button>
            <Button size="small" icon={<FolderOpen {...ICON} />} onClick={() => void pick()}>
              Procurar o binário…
            </Button>
            <Button
              size="small"
              icon={<RefreshCw {...ICON} />}
              loading={checking}
              onClick={() => void searchAgain()}
            >
              Procurar de novo
            </Button>
          </Flex>
        }
      />
    )
  if (state === 'logged-out')
    return (
      <Alert
        type="warning"
        showIcon
        style={style}
        title="Claude Code sem login"
        description="As execuções falham no primeiro passo até você entrar. Rode o comando no terminal e faça login."
        action={copyButton('claude auth login')}
      />
    )
  if (state === 'expiring') {
    const days = loginDaysLeft(status, now) ?? 0
    return (
      <Alert
        type="warning"
        showIcon
        style={style}
        title={`O login do Claude Code acaba ${days === 0 ? 'hoje' : `em ${days} ${days === 1 ? 'dia' : 'dias'}`} (${shortDate(status.login_expires_at as string)})`}
        description="Quando acabar, as execuções falham no primeiro passo, inclusive as da agenda. Para rotinas, gere um token de longa duração com claude setup-token."
        action={copyButton('claude setup-token')}
      />
    )
  }
  if (state === 'mcp-off')
    return (
      <Alert
        type="warning"
        showIcon
        style={style}
        title="Servidor MCP desligado"
        description="Sem ele, os agentes não leem nem escrevem na Pamis (tasks, notas, cadernos). Os workflows rodam, mas só agem na pasta de trabalho."
        action={
          <Button
            size="small"
            onClick={() => {
              // A seção aberta em Configurações é a preferência 'settings.section' da SettingsPage.
              window.localStorage.setItem('settings.section', JSON.stringify('mcp'))
              void navigate('/settings')
            }}
          >
            Ligar o MCP
          </Button>
        }
      />
    )
  return null
}
