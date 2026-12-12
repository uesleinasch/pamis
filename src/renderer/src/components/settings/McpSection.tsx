import { useEffect, useState } from 'react'
import { Alert, App, Button, Flex, Switch, Tag, Typography, theme } from 'antd'
import { KeyRound } from 'lucide-react'
import type { McpStatus } from '@shared/types'
import { useMcpRegistrationStore } from '@renderer/stores/mcpRegistrationStore'
import { SettingRow, SettingsCard } from './SettingsLayout'
import { errorMessage } from './settingsStatus'

export function McpSection({
  status,
  onStatusChange
}: {
  status: McpStatus
  onStatusChange: (status: McpStatus) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const { message, modal } = App.useApp()
  const [regenerating, setRegenerating] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchingCode, setSwitchingCode] = useState(false)
  const registration = useMcpRegistrationStore()
  const [successClosed, setSuccessClosed] = useState(false)
  const checkRegistration = registration.check

  useEffect(() => {
    void checkRegistration()
  }, [checkRegistration])

  async function migrate(): Promise<void> {
    setSuccessClosed(false)
    if (await registration.migrate()) message.success('Claude Code migrado para pamis')
  }

  async function toggle(checked: boolean): Promise<void> {
    setSwitching(true)
    try {
      onStatusChange(await window.api.mcpSetEnabled(checked))
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSwitching(false)
    }
  }

  async function toggleCodeMode(checked: boolean): Promise<void> {
    setSwitchingCode(true)
    try {
      onStatusChange(await window.api.mcpSetCodeMode(checked))
      message.success(
        `Modo código ${checked ? 'ligado' : 'desligado'}. Vale na próxima sessão do cliente.`
      )
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSwitchingCode(false)
    }
  }
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' as const }

  async function regenerate(): Promise<void> {
    setRegenerating(true)
    try {
      onStatusChange(await window.api.mcpRegenerateToken())
      message.success('Token regenerado.')
    } catch (error) {
      message.error(`Erro ao regenerar token: ${errorMessage(error)}`)
    } finally {
      setRegenerating(false)
    }
  }

  const confirmRegenerate = (): void => {
    modal.confirm({
      title: 'Regenerar o token do MCP?',
      content:
        'O token atual deixa de valer. Clientes que você configurou à mão por HTTP com ele param até receber o novo. Quem registrou com o comando acima continua funcionando, e suas tarefas não mudam.',
      okText: 'Regenerar',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: regenerate
    })
  }

  const stateText = !status.enabled ? (
    'Desligado'
  ) : status.running ? (
    <span>
      Rodando em <span style={mono}>127.0.0.1:{status.port}</span>
    </span>
  ) : (
    <Typography.Text type="danger">
      Falha ao iniciar na porta <span style={mono}>{status.port}</span>. Verifique se ela já está em
      uso.
    </Typography.Text>
  )

  const legacyNames = registration.legacy.length ? registration.legacy : ['crafytask']
  const monoList = (format: (name: string) => string): React.ReactNode =>
    legacyNames.map((name, i) => (
      <span key={name}>
        {i > 0 && ' e '}
        <span style={mono}>{format(name)}</span>
      </span>
    ))
  const retrying = registration.state === 'migrando' && registration.error !== null
  const pending =
    registration.state === 'antigo' || (registration.state === 'migrando' && !retrying)

  return (
    <Flex vertical gap={16}>
      {pending && (
        <Alert
          type="info"
          showIcon
          title="O Claude Code ainda usa o nome antigo"
          description={
            <span>
              O registro se chama {monoList((name) => name)}. Migrar regrava como{' '}
              <span style={mono}>pamis</span>, com a mesma porta e o mesmo token. Em outros clientes
              MCP, troque o nome na configuração de cada um.
            </span>
          }
          action={
            <Button
              type="primary"
              size="small"
              loading={registration.state === 'migrando'}
              onClick={() => void migrate()}
            >
              Migrar para pamis
            </Button>
          }
        />
      )}
      {(registration.state === 'erro' || retrying) && (
        <Alert
          type="error"
          showIcon
          title="Não foi possível migrar o registro"
          description={
            <span>
              {registration.error?.replace(/[.\s]*$/, '.')} No terminal, rode{' '}
              {monoList((name) => `claude mcp remove ${name} --scope user`)} e depois o comando de
              registro abaixo.
            </span>
          }
          action={
            <Button size="small" loading={retrying} onClick={() => void migrate()}>
              Tentar de novo
            </Button>
          }
        />
      )}
      {registration.state === 'migrado' && !successClosed && (
        <Alert
          type="success"
          showIcon
          closable={{ onClose: () => setSuccessClosed(true) }}
          title="Claude Code migrado para pamis"
          description="Outros clientes MCP continuam com o nome antigo até você trocar na configuração de cada um."
        />
      )}
      <SettingsCard title="Servidor">
        <SettingRow title="Servidor MCP" description={stateText}>
          <Switch
            checked={status.enabled}
            aria-label="Servidor MCP"
            loading={switching}
            onChange={(checked) => void toggle(checked)}
          />
        </SettingRow>
        <SettingRow
          title="Modo código"
          description="O assistente recebe duas ferramentas e escreve scripts que chamam as demais. Vale na próxima sessão do cliente."
        >
          <Switch
            checked={status.codeMode}
            aria-label="Modo código"
            loading={switchingCode}
            onChange={(checked) => void toggleCodeMode(checked)}
          />
        </SettingRow>
        {status.codeMode && (
          <div className="ct-setrow">
            <Alert
              type="info"
              showIcon
              style={{ flex: '1 1 100%', minWidth: 0 }}
              title="Permissões salvas por ferramenta não valem neste modo"
              description={
                <span>
                  O Claude Code passa a pedir aprovação para <span style={mono}>execute</span>, que
                  chama qualquer ferramenta da Pamis.
                </span>
              }
            />
          </div>
        )}
        <SettingRow
          title="Nome do servidor"
          description='É como o assistente chama o app: "salve na Pamis".'
        >
          <Tag variant="filled" style={{ ...mono, margin: 0 }}>
            pamis
          </Tag>
        </SettingRow>
      </SettingsCard>
      <SettingsCard title="Registrar no Claude Code">
        <SettingRow
          title="Comando de registro"
          description="Rode uma vez no terminal: registra a ponte local da Pamis no Claude Code."
          vertical
        >
          <Typography.Paragraph
            className="ct-codeblock"
            copyable={{ text: status.command, tooltips: ['Copiar', 'Copiado'] }}
          >
            {status.command}
          </Typography.Paragraph>
        </SettingRow>
        <SettingRow
          title="Regenerar token"
          description="Só param os clientes configurados à mão por HTTP com o token atual. A ponte registrada pelo comando continua valendo."
        >
          <Button
            danger
            icon={<KeyRound size={16} strokeWidth={1.75} aria-hidden />}
            loading={regenerating}
            onClick={confirmRegenerate}
          >
            Regenerar
          </Button>
        </SettingRow>
      </SettingsCard>
    </Flex>
  )
}
