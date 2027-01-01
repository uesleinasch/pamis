import { modelLabel } from '@shared/workMode'
import type { CSSProperties, ReactNode } from 'react'
import { Tooltip, Typography } from 'antd'
import { Handle } from '@xyflow/react'
import {
  ArrowRight,
  Bell,
  Bot,
  Braces,
  Check,
  CircleCheck,
  CircleSlash,
  CircleX,
  Coins,
  Cpu,
  Forward,
  Gauge,
  Info,
  ListFilter,
  Lock,
  MessagesSquare,
  Puzzle,
  Repeat,
  Sparkles,
  SquareCheck,
  TextCursorInput,
  Timer,
  TriangleAlert,
  X,
  type LucideIcon
} from 'lucide-react'
import type { Agent, AgentSkill, Team, TeamMember, Workflow, WorkflowNode } from '@shared/types'
import {
  COMMAND_TIMEOUT_DEFAULT_MINUTES,
  hasBranches,
  outputKey,
  type WorkflowIssue
} from '@shared/workflowGraph'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import type { HandleSides } from './WfCanvas'
import { RunStateChip } from './RunStateChip'
import { RUN_STATES } from './runStateMeta'
import { formatSeconds, type NodeRun } from './runView'
import { startTrigger, formatUsd } from './workflowCentral'
import { NODE_ICONS, SESSION_LABELS, TRIGGER_ICONS } from './workflowIcons'
import {
  NODE_LABELS,
  conditionText,
  deadlineText,
  effectiveModel,
  isStep,
  nodeLabelId,
  nodeTitle,
  supportSkills,
  tuningText,
  type StepSession
} from './workflowEditor'

const ICON = { size: 13, strokeWidth: 1.75, 'aria-hidden': true } as const

export interface WfView {
  workflow: Workflow
  agents: Agent[]
  skills: AgentSkill[]
  members: TeamMember[]
  team: Team | null
  sessions: Map<string, StepSession>
  issues: WorkflowIssue[]
  entryTeam: string | null
}

export function Row({
  icon: Icon,
  text,
  tone,
  tip
}: {
  icon: LucideIcon
  text: string
  tone?: 'error'
  tip?: string
}): React.JSX.Element {
  const row = (
    <div className={`ct-wf-node-row${tone ? ' error' : ''}`}>
      <Icon {...ICON} />
      <Typography.Text
        ellipsis={{ tooltip: tip ? false : text }}
        style={{ color: 'inherit', fontSize: 12 }}
      >
        {text}
      </Typography.Text>
    </div>
  )
  return tip ? <Tooltip title={tip}>{row}</Tooltip> : row
}

function nodeRows(node: WorkflowNode, view: WfView, runFacts?: ReactNode[]): ReactNode[] {
  const rows: ReactNode[] = []
  const add = (key: string, el: ReactNode): void => {
    rows.push(<div key={key}>{el}</div>)
  }
  const member =
    node.type === 'membro' ? view.members.find((m) => m.id === node.member_id) : undefined
  const agentId = node.type === 'agente' ? node.agent_id : member?.agent_id
  const agent = view.agents.find((a) => a.id === agentId)

  if (node.type === 'inicio') {
    const t = startTrigger(view.workflow, view.entryTeam)
    add('tr', <Row icon={TRIGGER_ICONS[t.kind]} text={t.text} />)
    add(
      'in',
      <Row
        icon={ArrowRight}
        text={view.workflow.by_task ? 'Entrada: texto livre e a task' : 'Entrada: texto livre'}
      />
    )
  }
  if (node.type === 'agente')
    add(
      'ag',
      agent ? (
        <Row
          icon={agent.source === 'claude' ? Lock : Bot}
          text={agent.name + (agent.source === 'claude' ? ' · Claude Code' : '')}
        />
      ) : (
        <Row icon={CircleX} text="Sem agente" tone="error" />
      )
    )
  if (node.type === 'membro')
    add(
      'mb',
      member ? (
        <Row
          icon={agent?.source === 'claude' ? Lock : Bot}
          text={`${agent?.name ?? 'sem agente'} · ${view.team?.name ?? 'time'}`}
        />
      ) : (
        <Row icon={CircleX} text="Sem membro" tone="error" />
      )
    )
  if (runFacts) rows.push(...runFacts)
  if (isStep(node) && !runFacts) {
    const m = effectiveModel(node, {
      agent: agent?.model,
      workflow: view.workflow.default_model,
      team: view.team?.default_model
    })
    add('md', <Row icon={Cpu} text={`${m.model} · ${m.from}`} />)
  }
  if (member && !runFacts) {
    const below = view.members.filter((m) => m.reports_to_member_id === member.id).length
    add('ss', <Row icon={MessagesSquare} text="Sessão própria do membro" />)
    add(
      'dg',
      member.can_delegate && below > 0 ? (
        <Row icon={Forward} text={`Pode delegar · ${below} abaixo`} />
      ) : (
        <Row icon={CircleSlash} text="Não delega" />
      )
    )
  }
  const session = runFacts ? undefined : view.sessions.get(node.id)
  if (session) {
    const s = session.opens
      ? { icon: MessagesSquare, label: 'Abre a sessão' }
      : SESSION_LABELS[session.mode]
    add('se', <Row icon={s.icon} text={s.label + (session.inherited ? '' : ' · no nó')} />)
    if (session.agentNote)
      add(
        'an',
        <Row
          icon={Info}
          text="Agente muda: instruções no prompt"
          tip={`O Claude Code não troca de agente no meio de uma sessão. As instruções de ${agent?.name ?? 'este agente'} vão no início do prompt deste passo.`}
        />
      )
  }
  if (node.type === 'agente' || node.type === 'membro') {
    const chips = [
      ...(agent?.skill_ids ?? []).map((id) => ({ id, extra: false, from: '' })),
      ...supportSkills(member, view.agents).map((s) => ({ ...s, extra: false })),
      ...(node.skill_ids ?? []).map((id) => ({ id, extra: true, from: '' }))
    ]
      .map((c) => ({ ...c, skill: view.skills.find((s) => s.id === c.id) }))
      .filter((c) => c.skill)
    if (chips.length)
      add(
        'sk',
        <div className="ct-wf-chips">
          {chips.map((c) => (
            <Tooltip
              key={`${c.extra}${c.id}`}
              title={`${c.skill?.name} · ${c.extra ? 'só neste passo' : c.from ? `do agente de apoio ${c.from}` : 'do agente'}`}
            >
              <span className={`ct-wf-chip${c.extra ? ' extra' : ''}`}>
                <Puzzle size={11} strokeWidth={1.75} aria-hidden />
                <span className="ct-wf-chip-text">{c.skill?.name}</span>
              </span>
            </Tooltip>
          ))}
        </div>
      )
  }
  if (node.type === 'pergunta')
    add(
      'ak',
      node.ask === 'texto' ? (
        <Row icon={TextCursorInput} text="Resposta em texto" />
      ) : (
        <Row icon={SquareCheck} text="Confirmar ou negar" />
      )
    )
  if ((node.type === 'instrucao' || node.type === 'pergunta') && !runFacts)
    add(
      'pr',
      <Typography.Paragraph
        ellipsis={{ rows: 2, tooltip: node.prompt }}
        type="secondary"
        style={{ margin: 0, fontSize: 12 }}
      >
        {node.prompt?.trim() || (node.type === 'pergunta' ? 'Sem pergunta' : 'Sem prompt')}
      </Typography.Paragraph>
    )
  const tuning = tuningText(node)
  if (tuning) add('ef', <Row icon={Gauge} text={tuning} />)
  if (node.type === 'pergunta')
    add('dl', <Row icon={Bell} text={deadlineText(node.deadline_minutes)} />)
  if (node.type === 'comando') {
    if (!runFacts) {
      add(
        'cm',
        <Typography.Paragraph
          ellipsis={{ rows: 2, tooltip: node.command }}
          type="secondary"
          className="ct-wf-mono"
          style={{ margin: 0, overflowWrap: 'anywhere' }}
        >
          {node.command?.trim() || 'Sem comando'}
        </Typography.Paragraph>
      )
      add(
        'to',
        <Row
          icon={Timer}
          text={`Até ${node.timeout_minutes ?? COMMAND_TIMEOUT_DEFAULT_MINUTES} min · sem modelo`}
        />
      )
      add('va', <Row icon={Braces} text={`{{no.${outputKey(node)}.saida}}`} />)
    }
  }
  if (node.type === 'condicao')
    add(
      'cd',
      <Row
        icon={node.condition?.type === 'ia' ? Sparkles : ListFilter}
        text={conditionText(node.condition)}
      />
    )
  if (node.type === 'fim')
    add(
      'rs',
      node.result === 'falhou' ? (
        <Row icon={CircleX} text="Termina como falhou" />
      ) : (
        <Row icon={CircleCheck} text="Termina como ok" />
      )
    )
  return rows
}

const SESSION_RUN = { nova: 'nova', continuar: 'continua', bifurcar: 'bifurcada' } as const

function commandRows(node: WorkflowNode, run: NodeRun): ReactNode[] {
  const output = <Row key="va" icon={Braces} text={`{{no.${outputKey(node)}.saida}}`} />
  if (run.exitCode == null) return [output]
  return [
    output,
    <Row
      key="ex"
      icon={run.exitCode === 0 ? CircleCheck : CircleX}
      text={`Código ${run.exitCode} · ${run.exitCode === 0 ? 'deu certo' : 'falhou'}`}
    />
  ]
}

function runRows(run: NodeRun, view: WfView): ReactNode[] {
  const rows: ReactNode[] = []
  if (run.model) rows.push(<Row key="md" icon={Cpu} text={modelLabel(run.model)} />)
  if (run.session)
    rows.push(
      <Row
        key="se"
        icon={MessagesSquare}
        text={`sessão ${run.session.id.slice(0, 4)}${run.session.mode ? ` · ${SESSION_RUN[run.session.mode]}` : ''}`}
        tip={run.session.id}
      />
    )
  const roles = (run.delegatedTo ?? []).map(
    (id) => view.members.find((m) => m.id === id)?.role ?? `membro ${id}`
  )
  if (roles.length)
    rows.push(<Row key="dg" icon={Forward} text={`Delegou a ${roles.join(', ')}`} />)
  if (run.refused)
    rows.push(
      <Row
        key="rc"
        icon={CircleSlash}
        text={`${run.refused} ${run.refused === 1 ? 'delegação recusada' : 'delegações recusadas'}`}
      />
    )
  return rows
}

const RUN_CHIP_LABELS: Partial<Record<NodeRun['state'], string>> = {
  ok: 'Ok',
  pausada: 'Pausada no limite'
}

function RunFacts({ run }: { run: NodeRun }): React.JSX.Element | null {
  if (run.iteration === 0 && run.seconds === null && run.costUsd === 0) return null
  return (
    <div className="ct-wf-node-run ct-wf-mono">
      {run.iteration > 0 && (
        <span>
          <Repeat {...ICON} />
          volta {run.iteration + 1}
        </span>
      )}
      {run.seconds !== null && (
        <span>
          <Timer {...ICON} />
          {formatSeconds(run.seconds)}
        </span>
      )}
      {run.costUsd > 0 && (
        <span>
          <Coins {...ICON} />
          {formatUsd(run.costUsd)}
        </span>
      )}
    </div>
  )
}

export function WfNodeCard({
  node,
  selected,
  sides,
  view,
  run
}: {
  node: WorkflowNode
  selected: boolean
  sides: HandleSides
  view: WfView
  run?: NodeRun
}): React.JSX.Element {
  const { mode } = useThemeSettings()
  const Icon = NODE_ICONS[node.type]
  const issues = view.issues.filter((i) => i.node_id === node.id)
  const error = issues.some((i) => i.level === 'erro')
  const title = nodeTitle(node)
  const state = run
    ? ` · ${RUN_STATES[run.state].label}`
    : error
      ? ' · com erro'
      : issues.length
        ? ' · com aviso'
        : ''
  const runClass = run
    ? run.state === 'nao_chegou'
      ? ' pending'
      : run.state === 'ok'
        ? ' run ok'
        : ' run'
    : ''
  const runStyle = run
    ? ({ '--ct-wf-state': RUN_STATES[run.state].colors[mode].fg } as CSSProperties)
    : undefined
  return (
    <div
      className={`ct-wf-node${selected ? ' sel' : ''}${error ? ' error' : ''}${runClass}`}
      style={runStyle}
      id={nodeLabelId(node.id)}
      aria-label={`${NODE_LABELS[node.type]}: ${title}${state}`}
    >
      {run && run.state !== 'nao_chegou' && (
        <span className="ct-wf-node-state">
          <RunStateChip status={run.state} label={RUN_CHIP_LABELS[run.state]} />
        </span>
      )}
      <Handle
        type="target"
        position={sides.target}
        className={node.type === 'inicio' ? 'ct-wf-closed' : undefined}
        data-testid={`handle-${node.id}-entrada`}
      />
      <div className="ct-wf-node-head">
        <span className={node.type === 'comando' ? 'ct-wf-ico cmd' : 'ct-wf-ico'}>
          <Icon size={16} strokeWidth={1.75} aria-hidden />
        </span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="ct-wf-eyebrow">{NODE_LABELS[node.type]}</div>
          <Typography.Text strong ellipsis={{ tooltip: title }} style={{ display: 'block' }}>
            {title}
          </Typography.Text>
        </div>
        {issues.length > 0 && (
          <Tooltip title={issues.map((i) => i.message).join(' ')}>
            <span
              className={error ? 'ct-wf-issue error' : 'ct-wf-issue'}
              role="img"
              aria-label={error ? 'Erro' : 'Aviso'}
            >
              {error ? <CircleX {...ICON} size={16} /> : <TriangleAlert {...ICON} size={16} />}
            </span>
          </Tooltip>
        )}
      </div>
      {hasBranches(node) &&
        (['sim', 'nao'] as const).map((out) => (
          <div key={out} className="ct-wf-out">
            {out === 'sim' ? <Check {...ICON} /> : <X {...ICON} />}
            {out === 'sim' ? 'Sim' : 'Não'}
            <Handle
              type="source"
              id={out}
              position={sides.source}
              data-testid={`handle-${node.id}-${out}`}
            />
          </div>
        ))}
      <div className="ct-wf-node-body">
        {nodeRows(
          node,
          view,
          run && run.state !== 'nao_chegou'
            ? isStep(node)
              ? runRows(run, view)
              : node.type === 'comando'
                ? commandRows(node, run)
                : []
            : undefined
        )}
        {run && <RunFacts run={run} />}
      </div>
      {node.type !== 'fim' && !hasBranches(node) && (
        <Handle
          type="source"
          position={sides.source}
          className="ct-wf-main-out"
          data-testid={`handle-${node.id}-saida`}
        />
      )}
    </div>
  )
}
