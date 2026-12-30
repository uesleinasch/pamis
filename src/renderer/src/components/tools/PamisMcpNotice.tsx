import { useState } from 'react'
import { Alert, App, Button, Flex, Typography, theme } from 'antd'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useClaudeStatus } from '@renderer/hooks/useWorkflows'
import type { PamisMcpGap } from './toolView'

const TEXT = {
  missing: {
    title: 'O MCP da Pamis não está instalado',
    body: 'Sem ele, o Claude Code não acessa suas tarefas.',
    button: 'Instalar',
    done: 'MCP da Pamis instalado'
  },
  legacy: {
    title: 'O Claude Code ainda usa o nome antigo da Pamis',
    body: 'Migre para ele usar pamis.',
    button: 'Migrar para pamis',
    done: 'Claude Code migrado para pamis'
  }
}

async function install(): Promise<{ reason: string; command: string | null } | null> {
  const result = await window.api
    .mcpMigrateRegistration()
    .catch((error: unknown) => ({ ok: false as const, error: errorMessage(error) }))
  if (result.ok) return null
  const status = await window.api.mcpGetStatus().catch(() => null)
  return { reason: result.error, command: status?.command ?? null }
}

export function PamisMcpNotice({
  gap,
  onInstalled
}: {
  gap: NonNullable<PamisMcpGap>
  onInstalled: () => void
}): React.JSX.Element | null {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const navigate = useNavigate()
  const claude = useClaudeStatus()
  const [state, setState] = useState<'idle' | 'installing' | 'done'>('idle')
  const [failure, setFailure] = useState<Awaited<ReturnType<typeof install>>>(null)
  const text = TEXT[gap]
  if (state === 'done') return null

  const run = async (): Promise<void> => {
    setState('installing')
    const failed = await install()
    setFailure(failed)
    setState(failed ? 'idle' : 'done')
    if (failed) return
    message.success(text.done)
    onInstalled()
  }

  const absent = claude.status !== null && !claude.status.binary
  return (
    <Alert
      type="warning"
      showIcon
      title={text.title}
      description={
        <Flex vertical gap={8} align="start" style={{ minWidth: 0 }}>
          <span>{absent ? 'O Claude Code não foi encontrado nesta máquina.' : text.body}</span>
          {!absent && failure && (
            <>
              <Typography.Text type="danger" style={{ overflowWrap: 'anywhere' }}>
                {failure.reason}
              </Typography.Text>
              {failure.command && (
                <Typography.Text
                  copyable={{ text: failure.command, tooltips: ['Copiar comando', 'Copiado'] }}
                  style={{
                    fontFamily: token.fontFamilyCode,
                    fontSize: 12,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {failure.command}
                </Typography.Text>
              )}
            </>
          )}
          {absent ? (
            <Button size="small" onClick={() => void navigate('/workflows')}>
              Ver em Workflows
            </Button>
          ) : (
            !claude.checking && (
              <Button
                size="small"
                type="primary"
                loading={state === 'installing'}
                onClick={() => void run()}
              >
                {failure ? 'Tentar de novo' : text.button}
              </Button>
            )
          )}
        </Flex>
      }
    />
  )
}
