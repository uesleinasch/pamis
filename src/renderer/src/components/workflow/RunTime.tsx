import { Collapse, Tooltip, Typography } from 'antd'
import { Brain, Forward, Hourglass, Terminal } from 'lucide-react'
import { sumTime, TIME_KINDS, type StepActivity, type TimeKind } from '@shared/stepTime'
import type { WorkflowRunStep, WorkflowRunStepNode, WorkflowRunTimes } from '@shared/types'
import { formatCount } from '@renderer/components/dashboard/dashboardFormat'
import { plural } from '@renderer/lib/feedView'
import { flattenSteps, formatSeconds, sumUsage, toolName, type StepUsage } from './runView'

const PARTS: Record<TimeKind, { label: string; icon: typeof Brain }> = {
  model: { label: 'Modelo pensando e escrevendo', icon: Brain },
  tools: { label: 'Comandos e ferramentas', icon: Terminal },
  team: { label: 'Esperando a equipe', icon: Forward },
  user: { label: 'Esperando você', icon: Hourglass }
}

function TimeBars({ parts }: { parts: Record<TimeKind, number> }): React.JSX.Element {
  const total = TIME_KINDS.reduce((sum, kind) => sum + parts[kind], 0)
  const rows = TIME_KINDS.filter((kind) => parts[kind] >= 1000).sort((a, b) => parts[b] - parts[a])
  return (
    <ul className="ct-wf-time" aria-label="Onde foi o tempo">
      {rows.map((kind) => {
        const { label, icon: Icon } = PARTS[kind]
        const pct = Math.round((parts[kind] / total) * 100)
        return (
          <li key={kind}>
            <span className="ct-wf-time-label">
              <Icon size={14} strokeWidth={1.75} aria-hidden />
              <Typography.Text ellipsis={{ tooltip: label }}>{label}</Typography.Text>
            </span>
            <span className="ct-wf-step-num">
              {formatSeconds(Math.round(parts[kind] / 1000))} · {pct}%
            </span>
            <span className="ct-wf-time-bar" aria-hidden>
              <span style={{ width: `${Math.max(pct, 1)}%` }} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

const hasTime = (parts: Record<TimeKind, number>): boolean =>
  TIME_KINDS.some((kind) => parts[kind] >= 1000)

export function StepTimeBlock({
  parts
}: {
  parts: Record<TimeKind, number> | undefined
}): React.JSX.Element | null {
  if (!parts || !hasTime(parts)) return null
  return (
    <div>
      <Typography.Text strong style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
        Onde foi o tempo
      </Typography.Text>
      <TimeBars parts={parts} />
    </div>
  )
}

function UsageBlock({
  usage,
  label,
  maxTurns
}: {
  usage: StepUsage
  label: string
  maxTurns?: number | null
}): React.JSX.Element {
  const top = usage.tools.slice(0, 3)
  const rest = usage.tools.slice(3)
  const models = usage.models.join(', ')
  // Ao parar no limite N o Claude Code informa N+1 turnos; acima disso o passo foi retomado e somou.
  const inLimit = maxTurns && usage.turns <= maxTurns + 1
  const cell = (dt: string, dd: string): React.JSX.Element => (
    <div>
      <dt title={dt}>{dt}</dt>
      <dd title={dd}>{dd}</dd>
    </div>
  )
  return (
    <dl className="ct-wf-usage" aria-label={label}>
      {cell('Tokens de entrada', formatCount(usage.input))}
      {cell('Tokens de saída', formatCount(usage.output))}
      {cell('Cache lido', formatCount(usage.cacheRead))}
      {cell('Cache gravado', formatCount(usage.cacheWrite))}
      {cell(
        'Turnos',
        inLimit
          ? `${formatCount(Math.min(usage.turns, maxTurns))} de ${formatCount(maxTurns)}`
          : formatCount(usage.turns)
      )}
      {cell(usage.models.length > 1 ? 'Modelos que rodaram' : 'Modelo que rodou', models || '—')}
      {cell('Em Bash', formatSeconds(Math.round(usage.bashSeconds)))}
      {cell('Em outras ferramentas', formatSeconds(Math.round(usage.otherSeconds)))}
      <div className="wide">
        <dt>Ferramentas mais usadas</dt>
        <dd>
          {top.length === 0 && '—'}
          {top.map(([name, count]) => (
            <Tooltip
              key={name}
              title={`${toolName(name)}: ${plural(count, 'chamada', 'chamadas')}`}
            >
              <span className="ct-wf-chip" tabIndex={0} style={{ maxWidth: 200 }}>
                <span className="ct-wf-chip-text">{toolName(name)}</span>
                <span
                  className="ct-wf-mono"
                  style={{ flex: 'none', color: 'var(--ant-color-text)' }}
                >
                  {formatCount(count)}
                </span>
              </span>
            </Tooltip>
          ))}
          {rest.length > 0 && (
            <Tooltip title={rest.map(([name, count]) => `${toolName(name)} ${count}`).join(' · ')}>
              <span className="ct-wf-chip" tabIndex={0}>
                +{rest.length}
              </span>
            </Tooltip>
          )}
        </dd>
      </div>
    </dl>
  )
}

export function StepUsageBlock({
  step,
  maxTurns
}: {
  step: WorkflowRunStep
  maxTurns?: number | null
}): React.JSX.Element | null {
  const usage = sumUsage([step])
  if (!usage) return null
  const label = step.node_type === 'delegacao' ? 'Consumo da delegação' : 'Consumo do passo'
  return (
    <div>
      <Typography.Text strong style={{ display: 'block', fontSize: 13, marginBottom: 8 }}>
        {label}
      </Typography.Text>
      <UsageBlock usage={usage} label={label} maxTurns={maxTurns} />
    </div>
  )
}

export function RunTotals({
  steps,
  times
}: {
  steps: WorkflowRunStepNode[]
  times: WorkflowRunTimes
}): React.JSX.Element | null {
  const timed = steps.flatMap((s) => (times[s.id] ? [times[s.id].parts] : [])).filter(hasTime)
  const usage = sumUsage(flattenSteps(steps))
  const items = [
    timed.length >= 2 && {
      key: 'time',
      label: 'Tempo da execução inteira',
      children: <TimeBars parts={sumTime(timed)} />
    },
    usage && {
      key: 'usage',
      label: 'Consumo da execução inteira',
      children: <UsageBlock usage={usage} label="Consumo da execução inteira" />
    }
  ].filter((item) => !!item)
  if (!items.length) return null
  return <Collapse ghost size="small" style={{ marginTop: 4 }} items={items} />
}

export function StepNow({
  kind,
  activity,
  child,
  now
}: {
  kind: TimeKind
  activity: StepActivity
  child: string | null
  now: Date
}): React.JSX.Element {
  const Icon = PARTS[kind].icon
  const detail = kind === 'tools' ? (activity.command ?? toolName(activity.tool ?? '')) : null
  const label = {
    model: 'Pensando',
    tools: activity.command ? 'Rodando' : 'Usando',
    team: `Esperando ${child ?? 'a equipe'}`,
    user: 'Esperando você'
  }[kind]
  return (
    <div className="ct-wf-now">
      <Icon size={16} strokeWidth={1.75} aria-hidden />
      <b title={label}>{label}</b>
      <span className="ct-wf-now-detail">
        {detail && (
          <Tooltip title={detail} trigger={['hover', 'focus']}>
            <code tabIndex={0}>{detail}</code>
          </Tooltip>
        )}
      </span>
      {kind === activity.kind && (
        <span className="ct-wf-step-num">
          há {formatSeconds(Math.max(0, Math.round((now.getTime() - activity.since) / 1000)))}
        </span>
      )}
    </div>
  )
}
