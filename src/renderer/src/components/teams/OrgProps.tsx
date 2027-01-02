import {
  Alert,
  Button,
  Collapse,
  Divider,
  Dropdown,
  Flex,
  Form,
  Input,
  Select,
  Switch,
  Tag,
  Tooltip,
  Typography,
  theme
} from 'antd'
import {
  Bot,
  Crown,
  ExternalLink,
  FileText,
  Info,
  Keyboard,
  Lock,
  Network,
  Plus,
  SlidersHorizontal,
  Spline,
  Trash2,
  Unplug,
  UserRound,
  X
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { UseClaudeAgentsReturn } from '@renderer/hooks/useClaudeAgents'
import type { Agent, MemberSupportAgent, Workflow } from '@shared/types'
import { MAX_SUPPORT_AGENTS, MAX_WHEN_TO_USE, memberIdentity } from '@shared/teamTree'
import { agentHandle } from '@shared/claudeAgents'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { KeyCombo } from '@renderer/components/shell/Kbd'
import {
  CLAUDE_AGENT,
  catalogRoute,
  claudeAgentOptions,
  type AgentOption
} from '@renderer/components/workflow/catalog'
import { F, Head } from '@renderer/components/workflow/WfProps'
import { formatUsd } from '@renderer/components/workflow/workflowCentral'
import {
  teamWorkflowOptions,
  teamWorkflowProblem
} from '@renderer/components/workflow/sharedWorkflow'
import { WorkflowProblem } from './WorkflowProblem'
import type { Selection } from '@renderer/components/workflow/workflowEditor'
import {
  memberOfEdge,
  memberOfNode,
  orgLevels,
  reportsOf,
  roleOf,
  withMainAgent,
  type OrgDraft,
  type Patch
} from './orgChart'
import type { OrgView } from './OrgNode'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const SHORTCUTS: [string, string][] = [
  ['Delete', 'Apaga a seleção'],
  ['Ctrl+Z', 'Desfaz'],
  ['Ctrl+Shift+Z', 'Refaz'],
  ['Ctrl+S', 'Salva agora'],
  ['Shift+1', 'Ajusta à tela'],
  ['Esc', 'Limpa a seleção']
]

export interface OrgPropsProps {
  view: OrgView
  claude: UseClaudeAgentsReturn
  workflows: Workflow[]
  selection: Selection
  savedId: (id: number) => number
  onUpdate: (id: number, patch: Patch | ((member: OrgDraft) => Patch), key?: string) => void
  onLink: (bossId: number, memberId: number) => void
  onLeader: (id: number) => void
  onUnlink: (id: number) => void
  onRemove: (id: number) => void
}

function Summary({ view }: { view: OrgView }): React.JSX.Element {
  const leaders = view.members.filter((m) => view.leaderIds.includes(m.id))
  const names = leaders.map(roleOf).join(', ')
  return (
    <>
      <Head icon={Network} title="Organograma" />
      <div className="ct-wf-panel-body">
        <Flex vertical gap={18}>
          <Section icon={SlidersHorizontal} title="Resumo">
            <Field label={leaders.length > 1 ? 'Líderes' : 'Líder'}>
              {leaders.length ? (
                <Flex gap={6} align="center" style={{ minWidth: 0 }}>
                  <Crown {...ICON} style={{ flex: 'none' }} />
                  <Typography.Text ellipsis={{ tooltip: names }}>{names}</Typography.Text>
                </Flex>
              ) : (
                <Typography.Text type="secondary">Nenhum</Typography.Text>
              )}
            </Field>
            <Field label="Membros">
              <span className="ct-wf-mono">{view.members.length}</span>
            </Field>
            <Field label="Níveis">
              <span>
                <span className="ct-wf-mono">{orgLevels(view.members)}</span> abaixo do líder{' '}
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  · delegação vai até {view.team.max_delegation_depth}
                </Typography.Text>
              </span>
            </Field>
          </Section>
          <Section icon={Info} title="Regras">
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              Quem não responde a ninguém é líder, no topo do seu ramo; Tornar líder junta os ramos
              sob um só. Cada membro responde a um chefe; ligação que fecha ciclo é recusada. Na
              delegação livre, cada um passa trabalho só a quem está logo abaixo dele. No workflow,
              o nó Membro chama qualquer membro, em qualquer ordem.
            </Typography.Text>
          </Section>
          <Section icon={Keyboard} title="Atalhos">
            {SHORTCUTS.map(([keys, text]) => (
              <Flex key={keys} justify="space-between" align="center" gap={8}>
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  {text}
                </Typography.Text>
                <KeyCombo keys={keys.split('+')} />
              </Flex>
            ))}
          </Section>
        </Flex>
      </div>
    </>
  )
}

export function OrgProps(props: OrgPropsProps): React.JSX.Element | null {
  const {
    view,
    claude,
    workflows,
    selection,
    savedId,
    onUpdate,
    onLink,
    onLeader,
    onUnlink,
    onRemove
  } = props
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const { team, members, agents } = view
  if (!selection || selection.kind === 'nodes') return <Summary view={view} />

  if (selection.kind === 'edge') {
    const member = memberOfEdge(members, selection.id)
    const boss = members.find((m) => m.id === member?.reports_to_member_id)
    if (!member || !boss) return <Summary view={view} />
    return (
      <>
        <Head icon={Spline} title="Reporta a" />
        <div className="ct-wf-panel-body">
          <Flex vertical gap={14}>
            <Typography.Paragraph style={{ margin: 0, overflowWrap: 'anywhere' }}>
              <b>{roleOf(member)}</b> <Typography.Text type="secondary">responde a</Typography.Text>{' '}
              <b>{roleOf(boss)}</b>
            </Typography.Paragraph>
            <Typography.Text type="secondary">
              Para trocar o chefe, puxe a base de outro membro até este, ou escolha no painel do
              membro. Desligado, ele vira líder do próprio ramo e leva quem está abaixo dele.
            </Typography.Text>
            <Tooltip title="Delete">
              <Button
                danger
                icon={<Unplug {...ICON} />}
                onClick={() => onUnlink(member.id)}
                style={{ alignSelf: 'start' }}
              >
                Desligar
              </Button>
            </Tooltip>
          </Flex>
        </div>
      </>
    )
  }

  const member = memberOfNode(members, selection.id)
  if (!member) return <Summary view={view} />
  const leader = view.leaderIds.includes(member.id)
  const soleLeader = leader && view.leaderIds.length === 1
  const boss = members.find((m) => m.id === member.reports_to_member_id) ?? null
  const subs = reportsOf(members, member.id)
  const below = new Set<number>()
  const walk = (id: number): void =>
    reportsOf(members, id).forEach((s) => {
      below.add(s.id)
      walk(s.id)
    })
  walk(member.id)
  const agent = agents.find((a) => a.id === member.agent_id)
  const issues = view.issues.filter((i) => i.node_id === selection.id)
  const set = (patch: Patch | ((m: OrgDraft) => Patch), key?: string): void =>
    onUpdate(member.id, patch, key)
  const title = roleOf(member)

  const option = (a: Agent): AgentOption => ({ value: a.id, label: a.name })
  const allGroups = [
    {
      label: `Do time ${team.name}`,
      options: agents.filter((a) => a.team_id === team.id && a.source !== 'claude').map(option)
    },
    {
      label: 'Globais',
      options: agents.filter((a) => a.team_id === null && a.source !== 'claude').map(option)
    },
    {
      label: 'Do Claude Code',
      options: claudeAgentOptions(
        agents.filter(
          (a) => a.source === 'claude' && (a.team_id === null || a.team_id === team.id)
        ),
        claude.pending
      )
    }
  ]
  const groupsWhere = (keep: (v: number | string) => boolean): typeof allGroups =>
    allGroups
      .map((g) => ({ ...g, options: g.options.filter((o) => keep(o.value)) }))
      .filter((g) => g.options.length)
  const agentGroups = groupsWhere(() => true)
  const pick = (v: number | string, then: (id: number) => void): void => {
    if (typeof v === 'number') return then(v)
    void claude.adopt(v.slice(CLAUDE_AGENT.length)).then((picked) => picked && then(picked.id))
  }
  const support = member.support_agents
  const supportIds = support.map((s) => s.agent_id)
  const free = (v: number | string): boolean =>
    typeof v !== 'number' || (v !== member.agent_id && !supportIds.includes(v))
  const setSupport = (list: MemberSupportAgent[], key?: string): void =>
    set({ support_agents: list }, key)
  const addGroups = groupsWhere(free)
  const blocked =
    support.length >= MAX_SUPPORT_AGENTS
      ? `Limite de ${MAX_SUPPORT_AGENTS} agentes de apoio por membro. Tire um para pôr outro.`
      : addGroups.length
        ? null
        : 'Todos os agentes que o time enxerga já estão neste membro.'
  const optionIcon = (v: number | string): React.JSX.Element =>
    typeof v === 'string' || agents.find((a) => a.id === v)?.source === 'claude' ? (
      <Lock {...ICON} />
    ) : (
      <Bot {...ICON} />
    )
  const workflowOptions = teamWorkflowOptions(workflows, team.id, member.workflow_ids)
  const workflowProblems = workflows.flatMap((w) => {
    const problem = member.workflow_ids.includes(w.id) ? teamWorkflowProblem(w, team.id) : null
    return problem ? [{ id: w.id, name: w.name, problem }] : []
  })
  const delegate = member.can_delegate && subs.length > 0
  const identity = memberIdentity(
    {
      member: { ...member, id: savedId(member.id), role: member.role.trim() || '<cargo>' },
      teamName: team.name,
      boss,
      reports: subs.map((s) => ({ ...s, id: savedId(s.id) })),
      support: support.flatMap((s) => {
        const a = agents.find((x) => x.id === s.agent_id)
        const handle = a && agentHandle(a)
        return a && handle ? [{ handle, name: a.name, whenToUse: s.when_to_use }] : []
      })
    },
    delegate
  )

  return (
    <>
      <Head icon={leader ? Crown : UserRound} title={`${leader ? 'Líder' : 'Membro'} · ${title}`} />
      <div className="ct-wf-panel-body">
        {issues.map((issue) => (
          <Alert
            key={issue.message}
            type={issue.level === 'erro' ? 'error' : 'warning'}
            showIcon
            title={issue.message}
            style={{ marginBottom: 8, overflowWrap: 'anywhere' }}
          />
        ))}
        <Form layout="vertical" component="div">
          <F label="Cargo">
            <Input
              value={member.role}
              status={member.role.trim() ? undefined : 'error'}
              placeholder="Ex.: Engenheiro de backend"
              aria-label="Cargo"
              maxLength={200}
              onChange={(e) => set({ role: e.target.value }, `role:${member.id}`)}
            />
          </F>
          <F label="Responsabilidade" extra="É o que o chefe lê para escolher a quem delegar.">
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 4 }}
              value={member.responsibility}
              placeholder="Uma ou duas frases"
              aria-label="Responsabilidade"
              maxLength={4000}
              onChange={(e) => set({ responsibility: e.target.value }, `resp:${member.id}`)}
            />
          </F>
          <F
            label="Agente principal"
            extra="Conduz o passo. Instruções, modelo, ferramentas e skills vêm do agente; o membro dá o cargo e o lugar na árvore."
          >
            <Select
              showSearch={{ optionFilterProp: 'label' }}
              placeholder="Escolha o agente"
              aria-label="Agente principal"
              value={agent?.id}
              status={agent ? undefined : 'error'}
              loading={claude.busy}
              disabled={claude.busy}
              options={agentGroups}
              onChange={(v: number | string) => pick(v, (id) => set((m) => withMainAgent(m, id)))}
              style={{ width: '100%' }}
            />
            {agent && (
              <Button
                type="link"
                size="small"
                icon={<ExternalLink {...ICON} size={12} />}
                onClick={() => void navigate(catalogRoute('agents', agent))}
                style={{ paddingInline: 0, marginTop: 4 }}
              >
                Abrir agente{agent.source === 'claude' ? ' (só leitura)' : ''}
              </Button>
            )}
          </F>
          <Form.Item
            style={{ marginBottom: 14 }}
            label={
              <span>
                Agentes de apoio
                <Typography.Text
                  type="secondary"
                  className="ct-wf-mono"
                  style={{ color: token.colorTextTertiary, marginInlineStart: 4 }}
                >
                  {support.length} de {MAX_SUPPORT_AGENTS}
                </Typography.Text>
              </span>
            }
            extra="O membro decide sozinho quando chamar cada um. Ferramentas e skills deles somam às do principal."
          >
            <div className="ct-sup-list">
              {support.length ? (
                support.map((s, i) => {
                  const sa = agents.find((a) => a.id === s.agent_id)
                  const name = sa?.name ?? 'agente'
                  const whenId = `sup-when-${member.id}-${s.agent_id}`
                  const replace = (patch: Partial<MemberSupportAgent>, key?: string): void =>
                    setSupport(
                      support.map((y, j) => (j === i ? { ...y, ...patch } : y)),
                      key
                    )
                  return (
                    <div key={s.agent_id} className="ct-sup-row">
                      <Flex align="center" gap={4} style={{ minWidth: 0 }}>
                        <Select
                          showSearch={{ optionFilterProp: 'label' }}
                          value={s.agent_id}
                          aria-label={`Agente de apoio ${i + 1}`}
                          loading={claude.busy}
                          disabled={claude.busy}
                          options={groupsWhere((v) => v === s.agent_id || free(v))}
                          onChange={(v: number | string) =>
                            pick(v, (id) =>
                              set((m) => ({
                                support_agents: m.support_agents.map((y) =>
                                  y.agent_id === s.agent_id ? { ...y, agent_id: id } : y
                                )
                              }))
                            )
                          }
                          style={{ flex: 1, minWidth: 0 }}
                        />
                        <Tooltip
                          title={`Abrir ${name}${sa?.source === 'claude' ? ' (só leitura)' : ''}`}
                        >
                          <Button
                            type="text"
                            size="small"
                            icon={<ExternalLink {...ICON} />}
                            aria-label={`Abrir agente ${name}`}
                            disabled={!sa}
                            onClick={() => sa && void navigate(catalogRoute('agents', sa))}
                          />
                        </Tooltip>
                        <Tooltip title="Tirar dos agentes de apoio">
                          <Button
                            type="text"
                            size="small"
                            icon={<X {...ICON} />}
                            aria-label={`Tirar ${name} dos agentes de apoio`}
                            onClick={() => setSupport(support.filter((_, j) => j !== i))}
                          />
                        </Tooltip>
                      </Flex>
                      <label className="ct-sup-when-label" htmlFor={whenId}>
                        Quando usar
                      </label>
                      <Input.TextArea
                        id={whenId}
                        autoSize={{ minRows: 1, maxRows: 4 }}
                        maxLength={MAX_WHEN_TO_USE}
                        showCount={s.when_to_use.length > MAX_WHEN_TO_USE - 60}
                        status={s.when_to_use.trim() ? undefined : 'warning'}
                        placeholder="Ex.: antes de entregar, para revisar o próprio diff"
                        value={s.when_to_use}
                        onChange={(e) =>
                          replace({ when_to_use: e.target.value }, `when:${member.id}:${i}`)
                        }
                      />
                    </div>
                  )
                })
              ) : (
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  Nenhum. O agente principal faz tudo sozinho.
                </Typography.Text>
              )}
              <Tooltip title={blocked}>
                <span style={{ alignSelf: 'start', display: 'inline-flex' }}>
                  <Dropdown
                    trigger={['click']}
                    disabled={!!blocked || claude.busy}
                    menu={{
                      items: addGroups.map((g) => ({
                        type: 'group' as const,
                        key: g.label,
                        label: g.label,
                        children: g.options.map((o) => ({
                          key: String(o.value),
                          icon: optionIcon(o.value),
                          label: (
                            <span
                              className="ct-ellipsis"
                              style={{ display: 'block', maxWidth: 240 }}
                              title={o.label}
                            >
                              {o.label}
                            </span>
                          )
                        }))
                      })),
                      style: { maxHeight: 320, overflowY: 'auto' },
                      onClick: ({ key }) =>
                        pick(/^\d+$/.test(key) ? Number(key) : key, (id) =>
                          set((m) => ({
                            support_agents: [...m.support_agents, { agent_id: id, when_to_use: '' }]
                          }))
                        )
                    }}
                  >
                    <Button icon={<Plus {...ICON} />} disabled={!!blocked} loading={claude.busy}>
                      Adicionar agente de apoio
                    </Button>
                  </Dropdown>
                </span>
              </Tooltip>
              {blocked && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {blocked}
                </Typography.Text>
              )}
            </div>
          </Form.Item>
          <F
            label="Reporta a"
            extra={soleLeader ? undefined : 'Quem está abaixo dele não aparece: fecharia um ciclo.'}
          >
            {soleLeader ? (
              <Typography.Text type="secondary">
                <Crown {...ICON} style={{ verticalAlign: -2 }} /> Líder do time: fica no topo e não
                responde a ninguém.
              </Typography.Text>
            ) : (
              <Select
                placeholder={leader ? 'Ninguém: lidera o próprio ramo' : 'Escolha o chefe'}
                aria-label="Reporta a"
                value={boss?.id}
                options={members
                  .filter((m) => m.id !== member.id && !below.has(m.id))
                  .map((m) => ({ value: m.id, label: roleOf(m) }))}
                onChange={(v: number) => onLink(v, member.id)}
                style={{ width: '100%' }}
              />
            )}
          </F>
          <F label="Abaixo dele">
            {subs.length ? (
              <Flex gap={4} wrap="wrap">
                {subs.map((s) => (
                  <Tooltip key={s.id} title={roleOf(s)}>
                    <Tag
                      variant="filled"
                      icon={<UserRound {...ICON} size={12} />}
                      style={{
                        margin: 0,
                        maxWidth: '100%',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4
                      }}
                    >
                      <span className="ct-ellipsis">{roleOf(s)}</span>
                    </Tag>
                  </Tooltip>
                ))}
              </Flex>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                Ninguém
              </Typography.Text>
            )}
          </F>
          <F
            label="Pode delegar"
            extra={
              subs.length
                ? `Só a quem está logo abaixo: ${subs.map(roleOf).join(', ')}. Limites do time: até ${team.max_delegation_depth} níveis, ${team.max_delegations_per_run} delegações e ${team.run_budget_usd > 0 ? `${formatUsd(team.run_budget_usd)} por execução` : 'sem teto de gasto'}.`
                : 'Sem ninguém abaixo, não há a quem delegar.'
            }
          >
            <Switch
              checked={member.can_delegate}
              disabled={!subs.length && !member.can_delegate}
              onChange={(v) => set({ can_delegate: v })}
              aria-label="Pode delegar"
            />
          </F>
          <F
            label="Modo iterativo"
            extra={
              member.iterative
                ? 'Ligado: quando faltar uma decisão sua, ele pergunta pela tool ask_user. A pergunta chega no Feed e o passo espera a resposta, sem contar no limite de tempo.'
                : 'Desligado (padrão): o membro trabalha sozinho até o fim. Ligue para ele poder parar e perguntar a você quando faltar uma decisão.'
            }
          >
            <Switch
              checked={member.iterative}
              onChange={(v) => set({ iterative: v })}
              aria-label="Modo iterativo"
            />
          </F>
          <F
            label="Workflows que dispara"
            extra="Ele pode rodar estes sozinho, pela tool run_workflow. Viram sub-execuções e contam nos limites do time."
          >
            <Select
              mode="multiple"
              allowClear
              placeholder="Nenhum"
              value={member.workflow_ids}
              options={workflowOptions}
              showSearch={{ optionFilterProp: 'label' }}
              maxTagTextLength={24}
              onChange={(v: number[]) => set({ workflow_ids: v })}
              style={{ width: '100%' }}
              aria-label="Workflows que dispara"
            />
            {workflowProblems.map((p) => (
              <WorkflowProblem key={p.id} name={p.name} problem={p.problem} />
            ))}
          </F>
        </Form>
        <Collapse
          size="small"
          ghost
          items={[
            {
              key: 'id',
              label: (
                <span style={{ fontSize: 13 }}>
                  <FileText {...ICON} style={{ verticalAlign: -2 }} /> O que o Claude Code recebe
                </span>
              ),
              children: <div className="ct-wf-log prose">{identity}</div>
            }
          ]}
        />
        <Divider style={{ margin: '8px 0 12px' }} />
        <Flex gap={8} wrap="wrap">
          {!soleLeader && (
            <Button icon={<Crown {...ICON} />} onClick={() => onLeader(member.id)}>
              Tornar líder
            </Button>
          )}
          {boss && (
            <Button icon={<Unplug {...ICON} />} onClick={() => onUnlink(member.id)}>
              Desligar do chefe
            </Button>
          )}
          <Tooltip title="Delete">
            <Button danger icon={<Trash2 {...ICON} />} onClick={() => onRemove(member.id)}>
              Apagar membro
            </Button>
          </Tooltip>
        </Flex>
      </div>
    </>
  )
}
