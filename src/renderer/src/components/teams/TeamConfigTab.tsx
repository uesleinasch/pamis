import { ModelField } from '@renderer/components/tasks/ModelField'
import { modelHint } from '@renderer/components/tasks/modelHint'
import type { ReactNode } from 'react'
import {
  Alert,
  App,
  Button,
  Card,
  Flex,
  Form,
  Input,
  InputNumber,
  Space,
  Tooltip,
  Typography,
  theme
} from 'antd'
import {
  FolderOpen,
  Gauge,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UsersRound,
  type LucideIcon
} from 'lucide-react'
import type { Team, UpdateTeamInput } from '@shared/types'
import { TEAM_DEFAULT_LIMITS } from '@shared/teamTree'
import { ColorSwatches } from '@renderer/components/color/ColorSwatches'
import { OptCard } from '@renderer/components/workflow/WfOptions'
import { F } from '@renderer/components/workflow/WfProps'
import { isFactoryLimits } from './teamMeta'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export function CardTitle({
  icon: Icon,
  children
}: {
  icon: LucideIcon
  children: string
}): ReactNode {
  const { token } = theme.useToken()
  return (
    <Flex align="center" gap={8}>
      <Icon {...ICON} style={{ color: token.colorTextTertiary }} />
      {children}
    </Flex>
  )
}

export function TeamConfigTab({
  team,
  onChange,
  onDelete
}: {
  team: Team
  onChange: (patch: UpdateTeamInput) => void
  onDelete: () => void
}): React.JSX.Element {
  const { message, modal } = App.useApp()
  const { token } = theme.useToken()
  const total = team.permission_mode === 'total'

  const askTotal = (): void => {
    modal.confirm({
      title: 'Dar acesso total ao time?',
      icon: (
        <ShieldAlert
          size={22}
          strokeWidth={1.75}
          aria-hidden
          color={token.colorWarning}
          style={{ marginInlineEnd: 12 }}
        />
      ),
      content:
        'Workflows novos do time e os membros, quando delegam, passam a rodar com --dangerously-skip-permissions: podem alterar e apagar qualquer arquivo e rodar qualquer comando, sem perguntar.',
      okText: 'Dar acesso total',
      cancelText: 'Manter restrita',
      onOk: () => onChange({ permission_mode: 'total' })
    })
  }

  return (
    <Form layout="vertical" component="div">
      <Flex vertical gap={16}>
        <Card size="small" title={<CardTitle icon={UsersRound}>Geral</CardTitle>}>
          <F label="Nome">
            <Input
              value={team.name}
              maxLength={200}
              status={team.name.trim() ? undefined : 'error'}
              onChange={(e) => onChange({ name: e.target.value })}
              style={{ maxWidth: 360 }}
            />
          </F>
          <F label="Cor">
            <ColorSwatches value={team.color ?? ''} onChange={(color) => onChange({ color })} />
          </F>
          <F
            label="Pasta de trabalho"
            extra="Vale para os workflows do time sem pasta nem projeto. Rodando por uma tarefa, vale a pasta da tarefa."
          >
            <Space.Compact style={{ width: '100%', maxWidth: 480 }}>
              <Input
                aria-label="Pasta de trabalho"
                className="ct-wf-mono"
                value={team.working_dir ?? ''}
                placeholder="~/Code/…"
                title={team.working_dir ?? undefined}
                onChange={(e) =>
                  onChange({ working_dir: e.target.value.trim() ? e.target.value : null })
                }
              />
              <Tooltip title="Escolher pasta">
                <Button
                  aria-label="Escolher pasta"
                  icon={<FolderOpen {...ICON} />}
                  onClick={() =>
                    void window.api
                      .pickWorkflowDirectory(team.working_dir)
                      .then((dir) => dir && onChange({ working_dir: dir }))
                      .catch(() => message.error('Não consegui abrir o seletor de pasta.'))
                  }
                />
              </Tooltip>
            </Space.Compact>
          </F>
          <F
            label="Modelo padrão"
            extra={
              team.default_model ? (
                modelHint(
                  team.default_model,
                  'Vale para todo membro sem modelo próprio. O workflow, a tarefa, o agente e o nó podem trocar.'
                )
              ) : (
                <Typography.Text type="warning" style={{ fontSize: 'inherit' }}>
                  Sem modelo, o time não começa execução nova.
                </Typography.Text>
              )
            }
          >
            <ModelField
              value={team.default_model}
              placeholder="Escolha o modelo"
              width={240}
              onCommit={(default_model) =>
                default_model
                  ? onChange({ default_model })
                  : message.error('O time precisa de um modelo. Escolha outro no lugar.')
              }
            />
          </F>
        </Card>

        <Card size="small" title={<CardTitle icon={Shield}>Permissões</CardTitle>}>
          <Flex
            vertical
            gap={8}
            role="radiogroup"
            aria-label="Permissões"
            style={{ maxWidth: 560 }}
          >
            <OptCard
              on={!total}
              icon={ShieldCheck}
              title="Restrita (padrão)"
              desc="Cada membro só usa as ferramentas do agente dele e o MCP da Pamis."
              onClick={() => onChange({ permission_mode: 'restrito' })}
            />
            <OptCard
              on={total}
              icon={ShieldAlert}
              warning
              title="Acesso total"
              desc="Sem limite de ferramentas: os membros agem em qualquer lugar da máquina."
              onClick={() => {
                if (!total) askTotal()
              }}
            />
            {total && (
              <Alert
                type="warning"
                showIcon
                icon={<ShieldAlert {...ICON} />}
                title="Este time roda com acesso total"
                description="Workflows novos do time e as delegações rodam sem perguntar. Use só com pastas em que você confia."
              />
            )}
          </Flex>
        </Card>

        <Card
          size="small"
          title={<CardTitle icon={Gauge}>Limites por execução</CardTitle>}
          extra={
            isFactoryLimits(team) ? (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Valores de fábrica
              </Typography.Text>
            ) : (
              <Button
                size="small"
                icon={<RotateCcw {...ICON} />}
                onClick={() => onChange({ ...TEAM_DEFAULT_LIMITS })}
              >
                Voltar aos de fábrica
              </Button>
            )
          }
        >
          <Flex gap={16} wrap="wrap">
            <F
              label="Profundidade máxima"
              extra="Saltos abaixo do membro chamado pelo nó. No último nível, o membro roda sem a tool de delegação."
            >
              <InputNumber
                min={1}
                max={5}
                precision={0}
                value={team.max_delegation_depth}
                suffix="níveis"
                style={{ width: 150 }}
                onChange={(v) => onChange({ max_delegation_depth: Number(v) || 1 })}
              />
            </F>
            <F
              label="Delegações"
              extra="Soma todos os níveis e todas as voltas do laço. Tentar de novo conta."
            >
              <InputNumber
                min={1}
                max={50}
                precision={0}
                value={team.max_delegations_per_run}
                suffix="por execução"
                style={{ width: 190 }}
                onChange={(v) => onChange({ max_delegations_per_run: Number(v) || 1 })}
              />
            </F>
            <F
              label="Teto de gasto"
              extra={
                team.run_budget_usd > 0
                  ? 'Aviso a partir de 80%. Vazio, sem teto.'
                  : 'Sem teto, a execução não para por gasto. O tempo limite do passo e os limites de delegação continuam valendo.'
              }
            >
              <InputNumber
                min={0.5}
                max={100}
                step={0.5}
                precision={2}
                decimalSeparator=","
                value={team.run_budget_usd || null}
                placeholder="Sem teto"
                prefix="US$"
                suffix="por execução"
                style={{ width: 260 }}
                onChange={(v) => onChange({ run_budget_usd: Number(v) || 0 })}
              />
            </F>
            <F
              label="Limite de turnos por passo"
              extra={
                team.max_step_turns
                  ? 'Vale para cada membro, também quando recebe uma delegação. O limite do nó vem antes.'
                  : 'Vazio, sem limite.'
              }
            >
              <InputNumber
                min={1}
                max={500}
                precision={0}
                value={team.max_step_turns}
                placeholder="Sem limite"
                suffix="turnos"
                style={{ width: 180 }}
                onChange={(v) => onChange({ max_step_turns: Number(v) || null })}
              />
            </F>
          </Flex>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            No limite de níveis, de delegações ou de gasto, a delegação é recusada com o motivo e o
            membro entrega o que tem. A execução não cai. No limite de turnos, o passo para e conta
            como falhou; numa delegação, quem delegou decide como seguir.
          </Typography.Text>
        </Card>

        <Card size="small" title={<CardTitle icon={Trash2}>Excluir</CardTitle>}>
          <Flex align="center" gap={12} wrap="wrap">
            <Typography.Text type="secondary" style={{ flex: '1 1 280px' }}>
              O time só sai sem tarefas atreladas e sem workflows dele. Agentes e skills continuam
              no catálogo.
            </Typography.Text>
            <Button danger icon={<Trash2 {...ICON} />} onClick={onDelete}>
              Excluir time
            </Button>
          </Flex>
        </Card>
      </Flex>
    </Form>
  )
}
