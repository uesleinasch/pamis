import { Collapse, Tooltip, Typography } from 'antd'
import { Brain, Forward, Hourglass, Terminal } from 'lucide-react'
import { sumTime, TIME_KINDS, type StepActivity, type TimeKind } from '@shared/stepTime'
import type { WorkflowRunStep, WorkflowRunTimes } from '@shared/types'
import { formatSeconds, toolName } from './runView'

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

export function RunTimeTotal({
  steps,
  times
}: {
  steps: WorkflowRunStep[]
  times: WorkflowRunTimes
}): React.JSX.Element | null {
  const timed = steps.flatMap((s) => (times[s.id] ? [times[s.id].parts] : [])).filter(hasTime)
  if (timed.length < 2) return null
  return (
    <Collapse
      ghost
      size="small"
      style={{ marginTop: 4 }}
      items={[
        {
          key: 'time',
          label: 'Tempo da execução inteira',
          children: <TimeBars parts={sumTime(timed)} />
        }
      ]}
    />
  )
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
