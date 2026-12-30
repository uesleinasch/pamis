import { useState } from 'react'
import { Alert, App, Button, Flex, Typography, theme } from 'antd'
import { useNavigate } from 'react-router-dom'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useClaudeStatus } from '@renderer/hooks/useWorkflows'
import { useMcpRegistrationStore } from '@renderer/stores/mcpRegistrationStore'
import { LEGACY_MCP_NAMES } from '@shared/mcpNames'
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
    body: 'Migre para manter o acesso às suas tarefas.',
    button: 'Migrar para pamis',
    done: 'Claude Code migrado para pamis'
  }
}

type Gap = NonNullable<PamisMcpGap>
interface Failure {
  reason: string
  command: string | null
}

async function register(gap: Gap): Promise<string | null> {
  if (gap === 'legacy') {
    const migrated = await useMcpRegistrationStore.getState().migrate()
    return migrated ? null : useMcpRegistrationStore.getState().error
  }
  const result = await window.api.mcpMigrateRegistration()
  return result.ok ? null : result.error
}

/** O servidor nasce desligado: registrar sem ligar deixaria o Claude Code sem acesso. */
async function install(gap: Gap): Promise<Failure | null> {
  try {
    let status = await window.api.mcpGetStatus()
    if (!status.running) status = await window.api.mcpSetEnabled(true)
    if (!status.running) {
      const reason = `O servidor da Pamis não abriu na porta ${status.port}. Feche o programa que a usa e tente de novo.`
      return { reason, command: null }
    }
    const reason = await register(gap)
    if (reason === null) return null
    const removals = gap === 'legacy' ? LEGACY_MCP_NAMES : []
    const commands = removals.map((name) => `claude mcp remove ${name} --scope user`)
    return { reason, command: [...commands, status.command].join('; ') }
  } catch (error) {
    return { reason: errorMessage(error), command: null }
  }
}

export function PamisMcpNotice({
  gap,
  onInstalled
}: {
  gap: Gap
  onInstalled: () => void
}): React.JSX.Element | null {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const navigate = useNavigate()
  const claude = useClaudeStatus()
  const [state, setState] = useState<'idle' | 'installing' | 'done'>('idle')
  const [failure, setFailure] = useState<Failure | null>(null)
  const text = TEXT[gap]
  if (state === 'done') return null

  const run = async (): Promise<void> => {
    setState('installing')
    const failed = await install(gap)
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
      title={absent ? TEXT.missing.title : text.title}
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
            <Button
              size="small"
              type="primary"
              disabled={claude.checking}
              loading={state === 'installing'}
              onClick={() => void run()}
            >
              {failure ? 'Tentar de novo' : text.button}
            </Button>
          )}
        </Flex>
      }
    />
  )
}
