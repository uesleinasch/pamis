import { useEffect, useId, useState } from 'react'
import { Alert, App, Button, Flex, Switch, Tag, Typography, theme } from 'antd'
import { KeyRound, Lock, ShieldCheck, Zap } from 'lucide-react'
import type { CodeModePermission, McpStatus } from '@shared/types'
import { OptCard } from '@renderer/components/workflow/WfOptions'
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
  const [switchingContext, setSwitchingContext] = useState(false)
  const [contextFailed, setContextFailed] = useState(false)
  const contextErrorId = useId()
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

  async function toggleContext(checked: boolean): Promise<void> {
    setSwitchingContext(true)
    setContextFailed(false)
    try {
      const next = await window.api.mcpSetContextHooks(checked)
      if (next) {
        onStatusChange(next)
        message.success(
          `Contexto automático ${checked ? 'ligado' : 'desligado'}. Vale na próxima sessão do Claude Code.`
        )
      } else if (checked) {
        setContextFailed(true)
      } else {
        message.error(
          'Não foi possível desligar: o arquivo de configurações do Claude Code está com erro.'
        )
      }
    } catch {
      message.error('Não foi possível mudar o arquivo de configurações do Claude Code.')
    } finally {
      setSwitchingContext(false)
    }
  }

  async function pickPermission(permission: CodeModePermission): Promise<void> {
    if (permission === status.codeModePermission) return
    try {
      onStatusChange(await window.api.mcpSetCodeModePermission(permission))
      message.success(
        `${permission === 'automatico' ? 'Automático.' : 'Pedir aprovação para mudanças.'} Vale na próxima sessão do cliente.`
      )
    } catch (error) {
      message.error(errorMessage(error))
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
          description="O assistente junta várias operações da Pamis num passo só. Vale na próxima sessão do cliente."
        >
          <Switch
            checked={status.codeMode}
            aria-label="Modo código"
            loading={switchingCode}
            onChange={(checked) => void toggleCodeMode(checked)}
          />
        </SettingRow>
        {status.codeMode && (
          <SettingRow
            title="Mudanças feitas pelo assistente"
            description="O que o assistente pode fazer sem perguntar. Vale na próxima sessão do cliente."
            vertical
          >
            <Flex vertical gap={8} role="radiogroup" aria-label="Mudanças feitas pelo assistente">
              <OptCard
                on={status.codeModePermission === 'perguntar'}
                icon={ShieldCheck}
                title="Pedir aprovação (padrão)"
                desc="O assistente consulta à vontade e pede a sua aprovação antes de criar, mudar ou apagar algo."
                onClick={() => void pickPermission('perguntar')}
              />
              <OptCard
                on={status.codeModePermission === 'automatico'}
                icon={Zap}
                title="Automático"
                desc="O assistente consulta e muda o que precisar, sem pedir a cada vez."
                onClick={() => void pickPermission('automatico')}
              />
            </Flex>
            <Flex
              gap={6}
              align="flex-start"
              style={{ marginTop: 8, color: token.colorTextSecondary, fontSize: 12 }}
            >
              <Lock
                size={12}
                strokeWidth={1.75}
                aria-hidden
                style={{ flex: 'none', marginTop: 2 }}
              />
              <span style={{ minWidth: 0 }}>
                Nos dois modos, a Pamis não aceita pasta do sistema como pasta de trabalho, e os
                workflows pedem a sua permissão antes de apagar pastas ou mexer no histórico do git.
              </span>
            </Flex>
          </SettingRow>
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
          title="Contexto automático"
          description={
            <span>
              O Claude Code já começa sabendo em qual tarefa você está e não perde o fio quando a
              conversa é resumida. Vale na próxima sessão.
              {contextFailed && (
                <Typography.Text
                  id={contextErrorId}
                  type="danger"
                  role="alert"
                  style={{ display: 'block', fontSize: 12, marginTop: 4 }}
                >
                  Não foi possível ligar: o arquivo de configurações do Claude Code está com erro.
                  Corrija o arquivo e ligue de novo.
                </Typography.Text>
              )}
            </span>
          }
        >
          <Switch
            checked={status.contextHooks}
            aria-label="Contexto automático"
            aria-describedby={contextFailed ? contextErrorId : undefined}
            loading={switchingContext}
            onChange={(checked) => void toggleContext(checked)}
          />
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
