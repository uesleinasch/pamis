import { useId, useMemo, useState } from 'react'
import { Alert, App, Button, Empty, Flex, Spin, Tabs, Tooltip, Typography } from 'antd'
import {
  ArrowUpRight,
  BotMessageSquare,
  Braces,
  BotOff,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleSlash,
  CircleX,
  Copy,
  CornerDownRight,
  Forward,
  Gauge,
  Hourglass,
  Info,
  MessageCircleQuestion,
  MessageSquareText,
  Play,
  ScrollText,
  ShieldQuestion,
  SquareTerminal,
  TriangleAlert,
  UserRound,
  Waypoints,
  Wrench
} from 'lucide-react'
import { modelLabel } from '@shared/workMode'
import type { StepNoteKind } from '@shared/claudeStream'
import type {
  Agent,
  Team,
  TeamMember,
  WorkflowGraph,
  WorkflowRunDetail,
  WorkflowRunStepNode,
  WorkflowRunTimes
} from '@shared/types'
import { stepTime } from '@shared/stepTime'
import { COMMAND_TIMEOUT_DEFAULT_MINUTES, outputKey, turns } from '@shared/workflowGraph'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { useStepLog } from '@renderer/hooks/useWorkflowRun'
import { RunStateChip } from './RunStateChip'
import { StepNow, StepTimeBlock, StepUsageBlock } from './RunTime'
import { RUN_STATES, type RunChipState } from './runStateMeta'
import { NODE_ICONS } from './workflowIcons'
import { conditionText } from './workflowEditor'
import { formatUsd } from './workflowCentral'
import {
  conditionBranch,
  elapsedSeconds,
  formatSeconds,
  parseStepLog,
  clockOf,
  resumeCommand,
  stepBranch,
  stepTitle,
  type LogKind,
  type LogLine
} from './runView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

export type RunPick = { kind: 'step'; id: number } | { kind: 'node'; id: string } | null

const BRANCH_LABEL = { sim: 'Sim', nao: 'Não' } as const

function StateIcon({ state }: { state: RunChipState }): React.JSX.Element {
  const { mode } = useThemeSettings()
  const meta = RUN_STATES[state]
  return (
    <span
      className="ct-wf-step-icon"
      style={{ width: 16, justifyContent: 'center', color: meta.colors[mode].fg }}
    >
      {state === 'rodando' ? (
        <span className="ct-wf-live ct-live" aria-hidden />
      ) : (
        <meta.icon size={14} strokeWidth={2} aria-hidden />
      )}
    </span>
  )
}

function Num({ children, wide }: { children: React.ReactNode; wide?: boolean }): React.JSX.Element {
  return (
    <span className="ct-wf-step-num" style={wide ? { width: 64, textAlign: 'right' } : undefined}>
      {children}
    </span>
  )
}

interface ListProps {
  run: WorkflowRunDetail
  graph: WorkflowGraph
  members: TeamMember[]
  pick: RunPick
  onPick: (pick: RunPick) => void
  onOpenRun: (id: number) => void
  now: Date
}

export function RunStepList({
  run,
  graph,
  members,
  pick,
  onPick,
  onOpenRun,
  now
}: ListProps): React.JSX.Element {
  const [closed, setClosed] = useState<ReadonlySet<number>>(new Set())
  const toggle = (id: number): void =>
    setClosed((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const toggleSlot = (id: number | null, title: string): React.JSX.Element =>
    id === null ? (
      <span style={{ width: 24, flex: 'none' }} />
    ) : (
      <Button
        type="text"
        size="small"
        aria-expanded={!closed.has(id)}
        aria-label={closed.has(id) ? `Expandir ${title}` : `Recolher ${title}`}
        icon={closed.has(id) ? <ChevronDown {...ICON} /> : <ChevronUp {...ICON} />}
        onClick={() => toggle(id)}
      />
    )

  const row = (step: WorkflowRunStepNode, level: number): React.JSX.Element => {
    const subs = run.sub_runs.filter((r) => r.parent_step_id === step.id)
    const nested = step.children.length + subs.length > 0
    const open = !closed.has(step.id)
    const title = stepTitle(step, graph, members)
    const delegated = step.node_type === 'delegacao'
    const refused = step.status === 'recusada'
    const branch = stepBranch(step, graph)
    const by = delegated
      ? members.find((m) => m.id === step.delegated_by_member_id)?.role
      : undefined
    const on = pick?.kind === 'step' && pick.id === step.id
    const label = [
      title,
      step.iteration > 0 ? `volta ${step.iteration + 1}` : '',
      by ? `delegado por ${by}, nível ${step.depth}` : '',
      step.stop_reason === 'turns' ? 'limite de turnos' : '',
      RUN_STATES[step.status].label
    ]
      .filter(Boolean)
      .join(', ')
    return (
      <div key={step.id}>
        <Flex align="center" gap={2} style={{ paddingInlineStart: level * 18 }}>
          <button
            type="button"
            className={`ct-wf-step${on ? ' on' : ''}`}
            aria-label={label}
            aria-current={on ? 'true' : undefined}
            onClick={() => onPick({ kind: 'step', id: step.id })}
          >
            {delegated &&
              (refused ? (
                <CircleSlash {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
              ) : (
                <Forward {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
              ))}
            <StateIcon state={step.status} />
            <span className="ct-wf-step-name">
              <Typography.Text ellipsis={{ tooltip: title }} style={{ maxWidth: '100%' }}>
                {title}
                {refused && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    recusada
                  </Typography.Text>
                )}
                {step.iteration > 0 && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    volta {step.iteration + 1}
                  </Typography.Text>
                )}
                {branch && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    → {BRANCH_LABEL[branch]}
                  </Typography.Text>
                )}
                {step.stop_reason === 'turns' && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    limite de turnos
                  </Typography.Text>
                )}
                {step.exit_code != null && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    código <span className="ct-wf-mono">{step.exit_code}</span>
                  </Typography.Text>
                )}
              </Typography.Text>
            </span>
            <Num>
              {refused ? '—' : formatSeconds(elapsedSeconds(step.started_at, step.ended_at, now))}
            </Num>
            <Num wide>{step.cost_usd ? formatUsd(step.cost_usd) : '—'}</Num>
          </button>
          {toggleSlot(nested ? step.id : null, title)}
        </Flex>
        {open && (
          <>
            {step.children.map((child) => row(child, level + 1))}
            {subs.map((sub) => (
              <Flex
                key={`r${sub.id}`}
                align="center"
                gap={2}
                style={{ paddingInlineStart: (level + 1) * 18 }}
              >
                <button
                  type="button"
                  className="ct-wf-step"
                  aria-label={`Sub-execução #${sub.id}, ${sub.workflow_name}: ${RUN_STATES[sub.status].label}. Abrir`}
                  onClick={() => onOpenRun(sub.id)}
                >
                  <Waypoints {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
                  <StateIcon state={sub.status} />
                  <span className="ct-wf-step-name">
                    <Typography.Text ellipsis={{ tooltip: sub.workflow_name }}>
                      {sub.workflow_name} <span className="ct-wf-mono">#{sub.id}</span>
                    </Typography.Text>
                  </span>
                  <ArrowUpRight {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
                  <Num>{formatSeconds(elapsedSeconds(sub.started_at, sub.ended_at, now))}</Num>
                  <Num wide>{sub.cost_usd ? formatUsd(sub.cost_usd) : '—'}</Num>
                </button>
                {toggleSlot(null, '')}
              </Flex>
            ))}
          </>
        )}
      </div>
    )
  }

  if (!run.steps.length)
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          run.status === 'fila' ? 'A execução ainda não começou.' : 'Nenhum passo ainda.'
        }
      />
    )
  return (
    <div
      role="list"
      aria-label="Passos"
      style={{ display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      {run.steps.map((s) => (
        <div role="listitem" key={s.id}>
          {row(s, 0)}
        </div>
      ))}
    </div>
  )
}

const LOG_ICONS: Partial<Record<LogKind, typeof Wrench>> = {
  sys: Info,
  tool: Wrench,
  error: TriangleAlert,
  result: CornerDownRight,
  refused: BotOff
}

const NOTE_ICONS: Record<StepNoteKind, typeof Wrench> = {
  asked: MessageCircleQuestion,
  permission: ShieldQuestion,
  answered: CircleCheck,
  denied: CircleSlash,
  expired: Hourglass,
  resumed: Play
}

function SupportCallLine({ line }: { line: LogLine }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  return (
    <div className="agent">
      <div className="ct-wf-log-row">
        <BotMessageSquare size={12} strokeWidth={2} aria-hidden />
        <span>{line.text}</span>
        {line.instruction && (
          <Button
            size="small"
            type="link"
            className="ct-wf-log-toggle"
            aria-expanded={open}
            aria-controls={detailId}
            icon={open ? <ChevronUp {...ICON} /> : <ChevronDown {...ICON} />}
            iconPlacement="end"
            onClick={() => setOpen(!open)}
          >
            {open ? 'Ocultar instrução' : 'Ver instrução'}
          </Button>
        )}
      </div>
      {open && (
        <div id={detailId} className="ct-wf-log-detail">
          {line.instruction}
        </div>
      )}
    </div>
  )
}

function Field({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Flex gap={12} align="baseline" style={{ minWidth: 0 }}>
      <Typography.Text type="secondary" style={{ width: 104, flex: 'none', fontSize: 13 }}>
        {label}
      </Typography.Text>
      <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
    </Flex>
  )
}

const SESSION_TEXT = {
  nova: 'nova',
  continuar: 'continua a anterior',
  bifurcar: 'bifurcada da anterior'
} as const

interface DetailProps {
  run: WorkflowRunDetail
  step: WorkflowRunStepNode
  graph: WorkflowGraph
  members: TeamMember[]
  agents: Agent[]
  team: Team | null
  stepBudgetUsd: number | null
  times: WorkflowRunTimes
  now: Date
  paused: boolean
  tab: string
  onTab: (tab: string) => void
  workingDir: string | null
  onTerminal: (sessionId: string) => void
}

export function RunStepDetail({
  run,
  step,
  graph,
  members,
  agents,
  team,
  stepBudgetUsd,
  times,
  now,
  paused,
  tab,
  onTab,
  workingDir,
  onTerminal
}: DetailProps): React.JSX.Element {
  const { message } = App.useApp()
  const refused = step.status === 'recusada'
  const question = step.node_type === 'pergunta'
  const command = step.node_type === 'comando'
  const raw = useStepLog(run.id, refused || question || command ? null : step.id)
  const node = graph.nodes.find((n) => n.id === step.node_id)
  const delegated = step.node_type === 'delegacao'
  const member = members.find((m) => m.id === step.member_id)
  const lines = useMemo(() => (raw ? parseStepLog(raw, member, agents) : []), [raw, member, agents])
  const by = members.find((m) => m.id === step.delegated_by_member_id)
  const agentId = member ? member.agent_id : node?.agent_id
  const agent = agents.find((a) => a.id === agentId)
  const Icon = step.node_type === 'delegacao' ? UserRound : NODE_ICONS[step.node_type]
  const byRule = step.node_type === 'condicao' && node?.condition?.type !== 'ia'
  const waiting = step.status === 'aguardando'
  const noClaude =
    byRule || question || command || step.node_type === 'inicio' || step.node_type === 'fim'
  const running = step.status === 'rodando'
  const title = stepTitle(step, graph, members)
  const caps = [
    stepBudgetUsd ? `${formatUsd(stepBudgetUsd)} por passo` : null,
    team && team.run_budget_usd > 0 ? `${formatUsd(team.run_budget_usd)} por execução` : null
  ].filter(Boolean)
  const live = !noClaude && (running || waiting)
  const activity = useMemo(() => (live && raw ? stepTime(raw).now : null), [live, raw])
  const busyChild = step.children.find((c) => c.status === 'rodando' || c.status === 'aguardando')
  const model = step.model ?? times[step.id]?.model
  const modelSource = !step.model
    ? 'padrão do seu Claude Code'
    : step.model === agent?.model
      ? 'do agente'
      : step.model === team?.default_model
        ? 'do time'
        : null
  const sid = step.claude_session_id
  const sessionText = !step.session_mode
    ? null
    : delegated
      ? step.session_mode === 'continuar'
        ? 'continua a dele'
        : 'própria, nova'
      : SESSION_TEXT[step.session_mode]

  const copyResume = (): void => {
    if (!sid) return
    void navigator.clipboard
      .writeText(resumeCommand(sid, workingDir))
      .then(() => message.success('Comando copiado'))
      .catch(() => message.error('Não consegui copiar o comando.'))
  }

  const prose = (text: string): React.JSX.Element => <div className="ct-wf-log prose">{text}</div>
  const output = byRule
    ? (() => {
        const branch = conditionBranch(step.output)
        return branch ? BRANCH_LABEL[branch] : (step.error ?? 'Sem saída.')
      })()
    : (step.output ??
      (running
        ? 'Ainda sem saída.'
        : question && waiting
          ? 'Ainda sem resposta.'
          : refused
            ? 'Não rodou: a delegação foi recusada.'
            : 'Sem saída.'))

  const questionLog = (
    <div className="ct-wf-log" role="log" aria-live={waiting ? 'polite' : 'off'}>
      <div className="sys">
        <Info size={12} strokeWidth={2} aria-hidden />
        <span>
          Pergunta enviada ao Feed às {clockOf(step.started_at)}, sem chamar o Claude Code.
        </span>
      </div>
      <div className="text">
        <span>
          {waiting
            ? 'Esperando sua resposta. O app pode fechar: a pergunta fica guardada e a execução segue quando você responder.'
            : output}
        </span>
      </div>
    </div>
  )

  const exit = step.exit_code
  const next = run.steps[run.steps.findIndex((s) => s.id === step.id) + 1]
  const decidedBy = next?.node_type === 'condicao' ? conditionBranch(next.output) : null
  const exitText =
    exit === 0
      ? 'deu certo'
      : step.status === 'falhou'
        ? 'falhou e parou a execução'
        : decidedBy
          ? `falhou; a Condição seguiu por ${BRANCH_LABEL[decidedBy]}`
          : 'falhou; a Condição decide o caminho'
  const commandFields = command && (
    <>
      <Field label="Comando">
        <Tooltip title={step.instruction}>
          <span className="ct-wf-mono ct-wf-cmd-line" tabIndex={0}>
            {step.instruction}
          </span>
        </Tooltip>
      </Field>
      {exit != null && (
        <Field label="Código">
          <Flex align="center" gap={6} wrap="wrap">
            {exit === 0 ? (
              <CircleCheck {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
            ) : (
              <CircleX {...ICON} style={{ color: 'var(--ant-color-text-tertiary)' }} />
            )}
            <span className="ct-wf-mono">{exit}</span>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {exitText}
            </Typography.Text>
          </Flex>
        </Field>
      )}
      <Field label="Duração">
        <span className="ct-wf-mono">
          {formatSeconds(elapsedSeconds(step.started_at, step.ended_at, now))}
        </span>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {' '}
          de até {node?.timeout_minutes ?? COMMAND_TIMEOUT_DEFAULT_MINUTES} min
        </Typography.Text>
      </Field>
      <Field label="Custo">
        <Typography.Text type="secondary">Sem modelo, sem tokens</Typography.Text>
      </Field>
    </>
  )
  const commandLog = (
    <div className="ct-wf-log" role="log" aria-live={running ? 'polite' : 'off'}>
      <div className="sys">
        <SquareTerminal size={12} strokeWidth={2} aria-hidden />
        <span>$ {step.instruction}</span>
      </div>
      <div className="sys">
        <Info size={12} strokeWidth={2} aria-hidden />
        <span>Sem modelo. Pasta da execução: {workingDir ?? '~'}</span>
      </div>
      {step.output ? (
        <div className={exit ? 'tool' : 'text'}>
          <span>{step.output}</span>
        </div>
      ) : (
        !running && (
          <div className="text">
            <span>Sem saída.</span>
          </div>
        )
      )}
      {running && (
        <div className="sys">
          <Spin size="small" /> <span>rodando…</span>
        </div>
      )}
    </div>
  )

  const log = command ? (
    commandLog
  ) : raw === undefined ? (
    <Spin size="small" />
  ) : question ? (
    questionLog
  ) : noClaude ? (
    <Typography.Text type="secondary">Este nó não chama o Claude Code.</Typography.Text>
  ) : refused ? (
    <Typography.Text type="secondary">
      Nenhum processo foi aberto: o motivo voltou a quem pediu como resultado da tool.
    </Typography.Text>
  ) : !lines.length && !running ? (
    <Typography.Text type="secondary">
      Sem log: o passo não chegou a chamar o Claude Code ou a transcrição já foi apagada.
    </Typography.Text>
  ) : (
    <div className="ct-wf-log" role="log" aria-live={running ? 'polite' : 'off'}>
      {lines.map((l, i) => {
        if (l.kind === 'agent') return <SupportCallLine key={i} line={l} />
        const LineIcon = l.note ? NOTE_ICONS[l.note] : LOG_ICONS[l.kind]
        return (
          <div key={i} className={l.kind}>
            {LineIcon && <LineIcon size={12} strokeWidth={2} aria-hidden />}
            <span>{l.text}</span>
          </div>
        )
      })}
      {running && (
        <div className="sys">
          <Spin size="small" /> <span>trabalhando…</span>
        </div>
      )}
    </div>
  )

  return (
    <Flex vertical gap={10}>
      <Flex align="center" gap={8} style={{ minWidth: 0 }}>
        <span className={command ? 'ct-wf-ico cmd' : 'ct-wf-ico'}>
          <Icon size={16} strokeWidth={1.75} aria-hidden />
        </span>
        <Typography.Text
          strong
          ellipsis={{ tooltip: title }}
          style={{ flex: '0 1 auto', minWidth: 0 }}
        >
          {title}
        </Typography.Text>
        {step.iteration > 0 && (
          <Typography.Text type="secondary" style={{ whiteSpace: 'nowrap' }}>
            volta {step.iteration + 1}
          </Typography.Text>
        )}
        <span style={{ flex: 1 }} />
        <RunStateChip
          status={paused ? 'pausada' : step.status}
          label={paused ? 'Pausada no limite' : step.status === 'ok' ? 'Ok' : undefined}
        />
      </Flex>
      {step.stop_reason === 'turns' && step.max_turns && (
        <Flex gap={6} align="center" style={{ fontSize: 13 }}>
          <Gauge {...ICON} style={{ flex: 'none', color: 'var(--ant-color-text-tertiary)' }} />
          <Typography.Text type="secondary">
            Parou no limite de {turns(step.max_turns)}
          </Typography.Text>
        </Flex>
      )}
      <Flex vertical gap={6}>
        {delegated && by && (
          <Field label="Delegado por">
            <Typography.Text ellipsis={{ tooltip: by.role }}>
              {by.role}{' '}
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                · nível {step.depth}
                {team ? ` de ${team.max_delegation_depth}` : ''}
              </Typography.Text>
            </Typography.Text>
          </Field>
        )}
        {agent && (
          <Field label="Agente">
            <Typography.Text ellipsis={{ tooltip: agent.name }}>{agent.name}</Typography.Text>
          </Field>
        )}
        {model && !refused && (
          <Field label="Modelo">
            <span className="ct-wf-mono">{modelLabel(model)}</span>
            {modelSource && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {' '}
                · {modelSource}
              </Typography.Text>
            )}
          </Field>
        )}
        {sid && (
          <Field label="Sessão">
            <Flex align="center" gap={4} wrap="wrap" style={{ minWidth: 0 }}>
              <Typography.Text
                className="ct-wf-mono"
                ellipsis={{ tooltip: sid }}
                style={{ maxWidth: 150 }}
              >
                {sid}
              </Typography.Text>
              {sessionText && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {sessionText}
                </Typography.Text>
              )}
              <Tooltip title={`Abrir no terminal: ${resumeCommand(sid, workingDir)}`}>
                <Button
                  size="small"
                  type="text"
                  aria-label="Abrir a sessão no terminal"
                  icon={<SquareTerminal {...ICON} />}
                  onClick={() => onTerminal(sid)}
                />
              </Tooltip>
              <Tooltip title="Copiar comando">
                <Button
                  size="small"
                  type="text"
                  aria-label="Copiar o comando que retoma a sessão"
                  icon={<Copy {...ICON} />}
                  onClick={copyResume}
                />
              </Tooltip>
            </Flex>
          </Field>
        )}
        {commandFields}
        {!noClaude && !refused && (
          <Field label="Custo">
            <span className="ct-wf-mono">{step.cost_usd ? formatUsd(step.cost_usd) : '—'}</span>
            {caps.length > 0 && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {' '}
                · teto de {caps.join(' e ')}
              </Typography.Text>
            )}
          </Field>
        )}
      </Flex>
      {activity && (
        <StepNow
          kind={waiting ? 'user' : activity.kind}
          activity={activity}
          child={busyChild ? stepTitle(busyChild, graph, members) : null}
          now={now}
        />
      )}
      <StepTimeBlock parts={times[step.id]?.parts} />
      {!refused && <StepUsageBlock step={step} maxTurns={step.max_turns} />}
      {refused ? (
        <Alert
          type="warning"
          showIcon
          icon={<CircleSlash {...ICON} />}
          title="Delegação recusada"
          description={`${step.error ?? ''} O motivo voltou a ${by?.role ?? 'quem pediu'} como resultado da tool, que seguiu com o que tinha. A execução não cai.`}
        />
      ) : (
        step.error &&
        step.status !== 'ok' &&
        (delegated || !step.stop_reason) && <Alert type="error" showIcon title={step.error} />
      )}
      <Tabs
        size="small"
        activeKey={command && tab === 'prompt' ? 'log' : tab}
        onChange={onTab}
        items={
          command
            ? [
                {
                  key: 'log',
                  label: (
                    <Flex align="center" gap={4}>
                      <ScrollText {...ICON} />
                      Fim da saída
                    </Flex>
                  ),
                  children: log
                },
                {
                  key: 'saida',
                  label: (
                    <Flex align="center" gap={4}>
                      <Braces {...ICON} />
                      <span className="ct-wf-mono">{`{{no.${node ? outputKey(node) : step.node_id}.saida}}`}</span>
                    </Flex>
                  ),
                  children: (
                    <div className="ct-wf-log">
                      {step.output ?? (running ? 'Ainda sem saída.' : 'Sem saída.')}
                    </div>
                  )
                }
              ]
            : [
                {
                  key: 'log',
                  label: (
                    <Flex align="center" gap={4}>
                      {running ? (
                        <span className="ct-wf-live ct-live" aria-hidden />
                      ) : (
                        <ScrollText {...ICON} />
                      )}
                      {running ? 'Log ao vivo' : 'Log'}
                    </Flex>
                  ),
                  children: log
                },
                {
                  key: 'prompt',
                  label: (
                    <Flex align="center" gap={4}>
                      <MessageSquareText {...ICON} />
                      {delegated ? 'Instrução' : 'Prompt'}
                    </Flex>
                  ),
                  children: byRule
                    ? prose(`Regra: ${conditionText(node?.condition)}`)
                    : question
                      ? prose(step.instruction ?? 'A pergunta não foi guardada.')
                      : noClaude
                        ? prose('Este nó não chama o Claude Code.')
                        : prose(step.instruction ?? 'O prompt deste passo não foi guardado.')
                },
                {
                  key: 'saida',
                  label: (
                    <Flex align="center" gap={4}>
                      <CornerDownRight {...ICON} />
                      Saída
                    </Flex>
                  ),
                  children: prose(output)
                }
              ]
        }
      />
    </Flex>
  )
}
