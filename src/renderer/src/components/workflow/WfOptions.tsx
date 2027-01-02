import { ModelField } from '@renderer/components/tasks/ModelField'
import { modelHint } from '@renderer/components/tasks/modelHint'
import { modelLabel } from '@shared/workMode'
import type { ReactNode } from 'react'
import {
  Alert,
  App,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Popover,
  Button,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  TimePicker,
  Tooltip,
  Typography,
  theme
} from 'antd'
import dayjs from 'dayjs'
import {
  AlignLeft,
  ArrowDownToLine,
  Bot,
  BotMessageSquare,
  Cable,
  CalendarClock,
  CircleCheck,
  CircleX,
  CornerDownRight,
  Cpu,
  Feather,
  FolderOpen,
  ListTodo,
  MessagesSquare,
  MousePointerClick,
  Puzzle,
  ScrollText,
  Share2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SquarePlus,
  TriangleAlert,
  Waypoints,
  Wrench,
  Zap,
  type LucideIcon
} from 'lucide-react'
import type {
  Agent,
  AgentSkill,
  Project,
  Team,
  TeamMember,
  Workflow,
  WorkflowGraph,
  WorkflowSchedule,
  WorkflowShare
} from '@shared/types'
import { effectiveRunSettings, type WorkflowIssue } from '@shared/workflowGraph'
import { Section } from '@renderer/components/shell/SectionHeader'
import { nodeTitle } from './workflowEditor'
import { WfAllowedTools } from './WfAllowedTools'
import { WfSharedTeams } from './WfSharedTeams'
import { sharesOf } from './sharedWorkflow'
import { F } from './WfProps'
import type { TeamEntryRef } from '@renderer/components/teams/teamMeta'
import {
  DEFAULT_SCHEDULE,
  WEEKDAYS,
  inheritedDirText,
  leanItems,
  type LeanItem,
  scheduleLabel,
  toggleScheduleDay,
  withScheduleKind
} from './workflowCentral'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export type WorkflowPatch = Partial<
  Pick<
    Workflow,
    | 'name'
    | 'description'
    | 'team_id'
    | 'project_id'
    | 'working_dir'
    | 'default_model'
    | 'session_mode'
    | 'permission_mode'
    | 'step_timeout_seconds'
    | 'step_budget_usd'
    | 'schedule'
    | 'schedule_enabled'
    | 'by_task'
    | 'lean_steps'
    | 'helper_agents'
    | 'step_toolset'
    | 'short_output'
    | 'member_session_mode'
    | 'allowed_tools'
  >
>

export function OptCard({
  on,
  icon: Icon,
  title,
  desc,
  warning,
  onClick
}: {
  on: boolean
  icon: LucideIcon
  title: string
  desc: string
  warning?: boolean
  onClick: () => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <div
      className={`ct-wf-opt${on ? ' on' : ''}`}
      role="radio"
      aria-checked={on}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
    >
      <Icon
        size={18}
        strokeWidth={1.75}
        aria-hidden
        color={warning ? token.colorWarning : token.colorTextSecondary}
        style={{ flex: 'none', marginTop: 1 }}
      />
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 500 }}>{title}</div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {desc}
        </Typography.Text>
      </div>
    </div>
  )
}

const LEAN_ICONS = { mcp: Cable, agent: Bot, skill: Puzzle } as const
const LEAN_TIPS = { mcp: 'Tarefas, notas e o Feed', agent: 'Agente', skill: 'Skill' } as const

function OptSwitch({
  id,
  icon: Icon,
  title,
  desc,
  checked,
  onChange,
  children
}: {
  id: string
  icon: LucideIcon
  title: string
  desc: string
  checked: boolean
  onChange: (on: boolean) => void
  children?: ReactNode
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <Flex vertical gap={8} style={{ minWidth: 0 }}>
      <Flex gap={10} align="start" justify="space-between">
        <Flex gap={10} align="start" style={{ minWidth: 0 }}>
          <Icon {...ICON} color={token.colorTextTertiary} style={{ flex: 'none', marginTop: 3 }} />
          <div style={{ minWidth: 0 }}>
            <label htmlFor={id}>{title}</label>
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
              {desc}
            </Typography.Text>
          </div>
        </Flex>
        <Switch id={id} size="small" checked={checked} onChange={onChange} />
      </Flex>
      {children}
    </Flex>
  )
}

function LeanStep({
  on,
  items,
  onChange
}: {
  on: boolean
  items: LeanItem[]
  onChange: (on: boolean) => void
}): React.JSX.Element {
  return (
    <OptSwitch
      id="wf-lean"
      icon={Feather}
      title="Passo enxuto"
      desc="O passo não carrega seus plugins, skills e hooks pessoais. Só entra o que este workflow liga."
      checked={on}
      onChange={onChange}
    >
      {on ? (
        <div className="ct-wf-lean-list" aria-label="O que este workflow liga">
          {items.map((item) => {
            const Icon = LEAN_ICONS[item.kind]
            const tip = item.kind === 'mcp' ? LEAN_TIPS.mcp : `${LEAN_TIPS[item.kind]} ${item.name}`
            return (
              <Tooltip key={item.key} title={tip}>
                <Tag
                  variant="filled"
                  style={{
                    margin: 0,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    maxWidth: '100%'
                  }}
                >
                  <Icon {...ICON} style={{ flex: 'none' }} />
                  <span className="ct-wf-tag-text">{item.name}</span>
                </Tag>
              </Tooltip>
            )
          })}
        </div>
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12, paddingInlineStart: 26 }}>
          Desligado, o passo carrega tudo o que o seu Claude Code tem.
        </Typography.Text>
      )}
    </OptSwitch>
  )
}

const SCHEDULE_KINDS: { value: WorkflowSchedule['type']; label: string }[] = [
  { value: 'diario', label: 'Diário' },
  { value: 'semanal', label: 'Dias da semana' },
  { value: 'intervalo', label: 'Intervalo' }
]
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]

function TriggerRow({
  icon: Icon,
  title,
  desc,
  control
}: {
  icon: LucideIcon
  title: string
  desc: ReactNode
  control?: ReactNode
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <Flex gap={10} align="start" justify="space-between">
      <Flex gap={10} align="start" style={{ minWidth: 0 }}>
        <Icon {...ICON} color={token.colorTextTertiary} style={{ flex: 'none', marginTop: 4 }} />
        <div style={{ minWidth: 0 }}>
          <div>{title}</div>
          <Typography.Text type="secondary" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
            {desc}
          </Typography.Text>
        </div>
      </Flex>
      {control}
    </Flex>
  )
}

function ScheduleFields({
  schedule,
  onChange
}: {
  schedule: WorkflowSchedule
  onChange: (schedule: WorkflowSchedule) => void
}): React.JSX.Element {
  return (
    <Flex vertical gap={10} style={{ paddingInlineStart: 24 }}>
      <Segmented<WorkflowSchedule['type']>
        value={schedule.type}
        options={SCHEDULE_KINDS}
        onChange={(type) => onChange(withScheduleKind(schedule, type))}
      />
      {schedule.type === 'semanal' && (
        <Flex gap={4} wrap="wrap" role="group" aria-label="Dias da semana">
          {WEEK_ORDER.map((day) => (
            <Tag.CheckableTag
              key={day}
              checked={schedule.days.includes(day)}
              onChange={(on) =>
                onChange({ ...schedule, days: toggleScheduleDay(schedule.days, day, on) })
              }
            >
              {WEEKDAYS[day]}
            </Tag.CheckableTag>
          ))}
        </Flex>
      )}
      {schedule.type === 'intervalo' ? (
        <InputNumber
          min={1}
          max={24}
          value={Math.max(1, Math.round(schedule.minutes / 60))}
          prefix="A cada"
          suffix="h"
          aria-label="Intervalo em horas"
          style={{ width: 180 }}
          onChange={(v) => onChange({ ...schedule, minutes: Math.max(1, Number(v) || 1) * 60 })}
        />
      ) : (
        <TimePicker
          format="HH:mm"
          allowClear={false}
          needConfirm={false}
          aria-label="Hora"
          value={dayjs(`2026-01-01 ${schedule.time}`)}
          style={{ width: 120 }}
          onChange={(v) => {
            if (v) onChange({ ...schedule, time: v.format('HH:mm') })
          }}
        />
      )}
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        Só roda com a Pamis aberta (a bandeja conta). Com erro no canvas, a vez é pulada e você é
        avisado.
      </Typography.Text>
    </Flex>
  )
}

export function WfOptions({
  open,
  onClose,
  workflow: wf,
  teams,
  projects,
  entry,
  members,
  agents,
  skills,
  onChange,
  onSave,
  onShared
}: {
  open: boolean
  onClose: () => void
  workflow: Workflow
  teams: Team[]
  projects: Project[]
  entry: TeamEntryRef | null
  members: TeamMember[]
  agents: Agent[]
  skills: AgentSkill[]
  onChange: (patch: WorkflowPatch) => void
  onSave: () => Promise<boolean>
  onShared: (shares: WorkflowShare[]) => void
}): React.JSX.Element {
  const { modal, message } = App.useApp()
  const { token } = theme.useToken()
  const team = teams.find((t) => t.id === wf.team_id)
  const project = projects.find((p) => p.id === wf.project_id)
  const total = effectiveRunSettings(wf, team).fullAccess
  const inheritedDir = inheritedDirText({
    project: project?.working_dir ?? null,
    team: team?.working_dir ?? null
  })

  const askTotal = (): void => {
    modal.confirm({
      title: 'Dar acesso total a este workflow?',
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
        'O Claude Code passa a rodar com --dangerously-skip-permissions: pode ler, alterar e apagar qualquer arquivo e rodar qualquer comando, sem perguntar. Cada execução ainda pede sua confirmação.',
      okText: 'Dar acesso total',
      cancelText: 'Manter restrita',
      onOk: () => onChange({ permission_mode: 'total' })
    })
  }

  return (
    <Drawer open={open} onClose={onClose} size={460} title="Opções do workflow">
      <Form layout="vertical" component="div">
        <Flex vertical gap={20}>
          <Section icon={Waypoints} title="Geral">
            <div>
              <F label="Nome">
                <Input value={wf.name} onChange={(e) => onChange({ name: e.target.value })} />
              </F>
              <F label="Descrição">
                <Input.TextArea
                  autoSize={{ minRows: 2, maxRows: 4 }}
                  value={wf.description}
                  onChange={(e) => onChange({ description: e.target.value })}
                />
              </F>
              <F
                label="Time"
                extra={
                  wf.team_id === null
                    ? 'Workflow global só enxerga agentes e skills globais, e não usa nó Membro.'
                    : 'Enxerga o que é do time e o que é global, e pode chamar os membros. Herda pasta, modelo e permissão do time.'
                }
              >
                <Select
                  value={wf.team_id ?? 0}
                  onChange={(v: number) => onChange({ team_id: v === 0 ? null : v })}
                  style={{ width: '100%' }}
                  options={[
                    { value: 0, label: 'Global' },
                    ...teams.map((t) => ({ value: t.id, label: t.name }))
                  ]}
                />
              </F>
              <F
                label="Projeto"
                extra="Filtra a lista e dá a pasta de trabalho quando o workflow não define uma."
              >
                <Select
                  allowClear
                  showSearch={{ optionFilterProp: 'label' }}
                  placeholder="Sem projeto"
                  value={wf.project_id ?? undefined}
                  onChange={(v?: number) => onChange({ project_id: v ?? null })}
                  style={{ width: '100%' }}
                  options={projects.map((p) => ({ value: p.id, label: p.name }))}
                />
              </F>
              <F
                label="Pasta de trabalho"
                extra="Vazio herda do projeto, depois do time. Rodando pela task, vale a pasta da task."
              >
                <Space.Compact style={{ width: '100%' }}>
                  <Input
                    aria-label="Pasta de trabalho"
                    className="ct-wf-mono"
                    value={wf.working_dir ?? ''}
                    placeholder={inheritedDir}
                    title={wf.working_dir ?? inheritedDir}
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
                          .pickWorkflowDirectory(wf.working_dir ?? null)
                          .then((dir) => dir && onChange({ working_dir: dir }))
                          .catch(() => message.error('Não consegui abrir o seletor de pasta.'))
                      }
                    />
                  </Tooltip>
                </Space.Compact>
              </F>
            </div>
          </Section>
          {team && (
            <Section
              icon={Share2}
              title="Times que usam este workflow"
              extra={1 + sharesOf(wf).length}
            >
              <WfSharedTeams
                workflow={wf}
                owner={team}
                teams={teams}
                projects={projects}
                members={members}
                agents={agents}
                skills={skills}
                onSave={onSave}
                onShared={onShared}
              />
            </Section>
          )}
          <Section icon={Cpu} title="Execução">
            <div>
              <F
                label="Modelo padrão"
                extra={modelHint(wf.default_model, 'O nó, o agente e a tarefa podem trocar.')}
              >
                <ModelField
                  value={wf.default_model}
                  placeholder={
                    team?.default_model
                      ? `Herdar: ${modelLabel(team.default_model)} do time`
                      : team
                        ? 'O time está sem modelo'
                        : 'Herdar: padrão do Claude Code'
                  }
                  onCommit={(default_model) => onChange({ default_model })}
                />
              </F>
              <F
                label="Sessão padrão"
                extra="Cada nó pode trocar para Continuar, Nova sessão ou Bifurcar."
              >
                <Flex vertical gap={8} role="radiogroup" aria-label="Sessão padrão">
                  <OptCard
                    on={wf.session_mode !== 'nova'}
                    icon={MessagesSquare}
                    title="Sessão única"
                    desc="Cada passo continua a conversa do anterior. Bom para executor e revisor que precisam do mesmo contexto."
                    onClick={() => onChange({ session_mode: 'unica' })}
                  />
                  <OptCard
                    on={wf.session_mode === 'nova'}
                    icon={SquarePlus}
                    title="Nova sessão por passo"
                    desc="Cada passo começa limpo; a saída anterior chega por {{anterior}}."
                    onClick={() => onChange({ session_mode: 'nova' })}
                  />
                </Flex>
              </F>
              {wf.team_id !== null && (
                <F label="Sessão dos membros" extra="Vale para todos os nós Membro deste workflow.">
                  <Flex vertical gap={8} role="radiogroup" aria-label="Sessão dos membros">
                    <OptCard
                      on={wf.member_session_mode !== 'continuar'}
                      icon={ScrollText}
                      title="Nova, com resumo do que veio antes"
                      desc="Cada vez que o membro roda, começa limpo e recebe um resumo curto dos passos anteriores. Gasta menos por volta."
                      onClick={() => onChange({ member_session_mode: 'nova' })}
                    />
                    <OptCard
                      on={wf.member_session_mode === 'continuar'}
                      icon={CornerDownRight}
                      title="Continuar"
                      desc="Numa volta do laço, o membro continua a própria conversa. Lembra tudo, mas cada volta custa mais."
                      onClick={() => onChange({ member_session_mode: 'continuar' })}
                    />
                  </Flex>
                </F>
              )}
              <Flex gap={12} wrap="wrap">
                <F label="Tempo limite por passo">
                  <InputNumber
                    min={1}
                    max={240}
                    value={Math.round(wf.step_timeout_seconds / 60)}
                    suffix="min"
                    style={{ width: 150 }}
                    onChange={(v) =>
                      onChange({ step_timeout_seconds: Math.max(1, Number(v) || 30) * 60 })
                    }
                  />
                </F>
                <F
                  label="Teto de gasto por passo"
                  extra="--max-budget-usd: o passo para ao chegar no teto. Vazio, sem teto por passo."
                >
                  <InputNumber
                    min={0.1}
                    max={50}
                    step={0.5}
                    precision={2}
                    decimalSeparator=","
                    value={wf.step_budget_usd}
                    placeholder="Sem teto"
                    prefix="US$"
                    style={{ width: 160 }}
                    onChange={(v) => onChange({ step_budget_usd: v == null ? null : Number(v) })}
                  />
                </F>
              </Flex>
              <Flex vertical gap={16} style={{ minWidth: 0 }}>
                <LeanStep
                  on={wf.lean_steps}
                  items={leanItems(wf.graph, members, agents, skills)}
                  onChange={(lean_steps) => onChange({ lean_steps })}
                />
                <OptSwitch
                  id="wf-helpers"
                  icon={BotMessageSquare}
                  title="Agentes de apoio da Pamis"
                  desc="O passo passa a coleta e o resumo para agentes em Haiku, que custam menos."
                  checked={wf.helper_agents}
                  onChange={(helper_agents) => onChange({ helper_agents })}
                />
                <OptSwitch
                  id="wf-toolset"
                  icon={Wrench}
                  title="Ferramentas prontas"
                  desc="O passo ganha uma checagem pronta, que mostra só os erros de um teste ou build, e um diff pronto, que resume o que mudou."
                  checked={wf.step_toolset}
                  onChange={(step_toolset) => onChange({ step_toolset })}
                />
                <OptSwitch
                  id="wf-short"
                  icon={AlignLeft}
                  title="Saída curta"
                  desc="O passo responde com um resumo e deixa o material longo num arquivo da execução."
                  checked={wf.short_output}
                  onChange={(short_output) => onChange({ short_output })}
                />
              </Flex>
            </div>
          </Section>
          <Section icon={Shield} title="Permissões">
            <Flex vertical gap={8} role="radiogroup" aria-label="Permissões">
              <OptCard
                on={!total}
                icon={ShieldCheck}
                title="Restrita (padrão)"
                desc="O Claude Code só usa as ferramentas liberadas em cada agente e o MCP da Pamis. O resto é recusado, sem perguntar."
                onClick={() => onChange({ permission_mode: 'restrito' })}
              />
              <OptCard
                on={total}
                icon={ShieldAlert}
                warning
                title="Acesso total"
                desc="Sem limite de ferramentas: o agente age em qualquer lugar da máquina."
                onClick={() => {
                  if (!total) askTotal()
                }}
              />
              {total && (
                <Alert
                  type="warning"
                  showIcon
                  icon={<ShieldAlert {...ICON} />}
                  title="Este workflow roda com acesso total"
                  description="O agente pode ler, alterar e apagar qualquer arquivo e rodar qualquer comando, sem perguntar. Use só com workflows e pastas em que você confia."
                />
              )}
              <div style={{ marginTop: 4 }}>
                <WfAllowedTools
                  tools={wf.allowed_tools}
                  total={total}
                  onChange={(allowed_tools) => onChange({ allowed_tools })}
                />
              </div>
            </Flex>
          </Section>
          <Section icon={Zap} title="Gatilho">
            <Flex vertical gap={12}>
              {entry && (
                <TriggerRow
                  icon={ArrowDownToLine}
                  title="Tarefa recebida"
                  desc={`${entry.position}º na entrada do time ${entry.team.name}, ${entry.mode === 'cadeia' ? 'em cadeia' : 'isolado'}. Mude na aba Entrada do time.`}
                />
              )}
              <TriggerRow
                icon={MousePointerClick}
                title="Manual"
                desc="Sempre: botão Rodar, Ctrl+Enter e o MCP."
              />
              <TriggerRow
                icon={ListTodo}
                title="Pela task"
                desc="Aparece no campo Workflow das tarefas; a task vira a entrada."
                control={
                  <Switch
                    size="small"
                    checked={wf.by_task}
                    aria-label="Pode rodar pela task"
                    onChange={(on) => onChange({ by_task: on })}
                  />
                }
              />
              <TriggerRow
                icon={CalendarClock}
                title="Agenda"
                desc={wf.schedule_enabled && wf.schedule ? scheduleLabel(wf.schedule) : 'Desligada'}
                control={
                  <Switch
                    size="small"
                    checked={wf.schedule_enabled}
                    aria-label="Agenda"
                    onChange={(on) =>
                      onChange(
                        on
                          ? { schedule_enabled: true, schedule: wf.schedule ?? DEFAULT_SCHEDULE }
                          : { schedule_enabled: false }
                      )
                    }
                  />
                }
              />
              {wf.schedule_enabled && wf.schedule && (
                <ScheduleFields
                  schedule={wf.schedule}
                  onChange={(schedule) => onChange({ schedule })}
                />
              )}
            </Flex>
          </Section>
        </Flex>
      </Form>
    </Drawer>
  )
}

type Problem = Pick<WorkflowIssue, 'level' | 'message' | 'node_id'>

export function ProblemsButton<I extends Problem>({
  issues,
  graph,
  compact,
  onPick,
  hint = 'Erros impedem rodar. Avisos não. Clique num item para ir ao nó.',
  none = 'Nada impede rodar.'
}: {
  issues: I[]
  graph: WorkflowGraph
  compact: boolean
  onPick: (issue: I) => void
  hint?: string
  none?: string
}): React.JSX.Element {
  const { token } = theme.useToken()
  const errors = issues.filter((i) => i.level === 'erro').length
  const warnings = issues.length - errors
  const label =
    [
      errors ? `${errors} ${errors === 1 ? 'erro' : 'erros'}` : null,
      warnings ? `${warnings} ${warnings === 1 ? 'aviso' : 'avisos'}` : null
    ]
      .filter(Boolean)
      .join(' · ') || 'Sem problemas'
  const Icon = errors ? CircleX : warnings ? TriangleAlert : CircleCheck
  const content = issues.length ? (
    <div className="ct-wf-problems">
      {issues.map((issue, i) => {
        const node = graph.nodes.find((n) => n.id === issue.node_id)
        const error = issue.level === 'erro'
        return (
          <button key={i} type="button" className="ct-popup-item" onClick={() => onPick(issue)}>
            <Flex gap={8} align="start" style={{ minWidth: 0 }}>
              {error ? (
                <CircleX
                  {...ICON}
                  color={token.colorError}
                  style={{ flex: 'none', marginTop: 3 }}
                  aria-hidden={false}
                  role="img"
                  aria-label="Erro"
                />
              ) : (
                <TriangleAlert
                  {...ICON}
                  color={token.colorWarning}
                  style={{ flex: 'none', marginTop: 3 }}
                  aria-hidden={false}
                  role="img"
                  aria-label="Aviso"
                />
              )}
              <span style={{ minWidth: 0, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                {node && <b>{nodeTitle(node)} · </b>}
                {issue.message}
              </span>
            </Flex>
          </button>
        )
      })}
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
        {hint}
      </Typography.Text>
    </div>
  ) : (
    <Typography.Text type="secondary">{none}</Typography.Text>
  )
  return (
    <Popover trigger="click" placement="bottomRight" title="Problemas" content={content}>
      <Button danger={errors > 0} aria-label={`Problemas: ${label}`} icon={<Icon {...ICON} />}>
        {compact ? issues.length || null : label}
      </Button>
    </Popover>
  )
}
