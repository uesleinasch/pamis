import { useNavigate } from 'react-router-dom'
import { Alert, App, Button, Flex, Spin, Switch, Tag, theme } from 'antd'
import { Info } from 'lucide-react'
import type { FeedOrigin } from '@shared/types'
import { FEED_ORIGINS, FEED_RETENTION_DAYS } from '@shared/feed'
import type { WorkflowPrefsPatch } from '@shared/workflowPrefs'
import {
  updateWorkflowPrefs,
  useWorkflowPrefs,
  useWorkflowPrefsStatus
} from '@renderer/lib/workflowPrefs'
import { FEED_ORIGIN_LABEL } from '@renderer/lib/feedView'
import { FEED_ORIGIN_ICON } from '@renderer/components/feed/feedIcons'
import { errorMessage } from './settingsStatus'
import { SettingRow, SettingsCard } from './SettingsLayout'

const ORIGIN_DESCRIPTION: Record<FeedOrigin, string> = {
  workflow:
    'Execução terminou, falhou ou pausou, teto de gasto, vez pulada na agenda, nó Pergunta e pedido de permissão.',
  time: 'Pergunta de membro em modo iterativo, tarefa recebida e cadeia interrompida.',
  prazo: 'Na véspera, no dia, 15 minutos antes e na hora.',
  integracao: 'Erro de sincronização do Notion, do Jira e do Google.',
  mcp: 'Itens publicados pelo servidor MCP pamis (tool notify e tools do Feed): avisos e perguntas do Claude Code ou de outro serviço.',
  sistema: 'Tarefa desbloqueada, captura rápida e backup.'
}

const INFO_ICON = <Info size={12} strokeWidth={1.75} aria-hidden />

export function FeedSection(): React.JSX.Element {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const prefs = useWorkflowPrefs()
  const status = useWorkflowPrefsStatus()

  const save = (patch: WorkflowPrefsPatch): void => {
    updateWorkflowPrefs(patch).catch((error: unknown) => {
      message.error(`Não foi possível salvar: ${errorMessage(error)}`)
    })
  }

  if (status === 'loading') {
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  }
  if (status === 'error') {
    return (
      <Alert
        type="error"
        showIcon
        title="Não foi possível ler as preferências do Feed."
        description="Feche e abra Configurações de novo. Se continuar, veja o log do app."
      />
    )
  }

  return (
    <Flex vertical gap={16}>
      <SettingsCard title="Notificação do sistema por origem">
        {FEED_ORIGINS.map((origin) => {
          const Icon = FEED_ORIGIN_ICON[origin]
          return (
            <SettingRow
              key={origin}
              title={
                <Flex component="span" align="center" gap={8} style={{ display: 'inline-flex' }}>
                  <Icon
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden
                    style={{ color: token.colorTextTertiary }}
                  />
                  {FEED_ORIGIN_LABEL[origin]}
                </Flex>
              }
              description={ORIGIN_DESCRIPTION[origin]}
            >
              <Switch
                aria-label={`Notificação do sistema: ${FEED_ORIGIN_LABEL[origin]}`}
                checked={prefs.feedSystemNotices[origin]}
                onChange={(checked) => save({ feedSystemNotices: { [origin]: checked } })}
              />
            </SettingRow>
          )
        })}
        <SettingRow
          title="Sempre no Feed"
          description="Desligar uma origem só cala o aviso do sistema. O item continua no Feed, e as perguntas continuam esperando você."
        >
          <Tag variant="filled" icon={INFO_ICON} style={{ margin: 0 }}>
            Comportamento fixo
          </Tag>
        </SettingRow>
      </SettingsCard>
      <SettingsCard title="Guardar no Feed">
        <SettingRow
          title={`Lidos e respondidos somem depois de ${FEED_RETENTION_DAYS} dias`}
          description="Itens não lidos e perguntas esperando resposta ficam até você agir, mesmo com o app fechado."
        >
          <Tag variant="filled" icon={INFO_ICON} style={{ margin: 0 }}>
            {FEED_RETENTION_DAYS} dias
          </Tag>
        </SettingRow>
        <SettingRow
          title="Quais avisos de prazo existem"
          description="Véspera, no dia, 15 minutos antes e na hora ficam em Fluxo de trabalho."
        >
          <Button onClick={() => navigate('/settings?section=fluxo')}>
            Abrir Fluxo de trabalho
          </Button>
        </SettingRow>
      </SettingsCard>
    </Flex>
  )
}
