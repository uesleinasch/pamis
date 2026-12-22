import { Tooltip } from 'antd'
import { UsersRound } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Task, Team } from '@shared/types'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { TeamDot } from './TeamLabel'
import { TASK_QUEUE, badgeQueue, type TaskQueueState } from './teamWork'

const ICON = { size: 13, strokeWidth: 2, 'aria-hidden': true } as const

export function TaskTeamChip({
  team,
  state,
  detail,
  maxName = 160,
  compact = false,
  onClick
}: {
  team: Pick<Team, 'name' | 'color'> | null
  state: TaskQueueState
  detail: string
  maxName?: number
  compact?: boolean
  onClick: () => void
}): React.JSX.Element {
  const { mode } = useThemeSettings()
  if (!team)
    return (
      <Tooltip title={detail}>
        <button
          type="button"
          className="ct-teamchip muted"
          aria-label="Time: nenhum. Entregar a um time"
          onClick={onClick}
        >
          <span className="ct-teamchip-team">
            <UsersRound {...ICON} />
            Sem time
          </span>
        </button>
      </Tooltip>
    )
  const { label, icon: Icon, colors } = TASK_QUEUE[state]
  const { fg, bg } = colors[mode]
  return (
    <Tooltip
      title={
        <span>
          <b>{team.name}</b> · {label}
          <br />
          {detail}
        </span>
      }
    >
      <button
        type="button"
        className="ct-teamchip"
        aria-label={`Time ${team.name}: ${label}. ${detail}`}
        onClick={onClick}
        style={{ '--ct-tc-max': `${maxName}px` } as React.CSSProperties}
      >
        <span className="ct-teamchip-team">
          <TeamDot color={team.color} />
          <span className="ct-teamchip-name">{team.name}</span>
        </span>
        <span className="ct-teamchip-state" style={{ color: fg, background: bg }}>
          <Icon {...ICON} />
          {!compact && label}
          {state === 'andando' && <LiveDot />}
        </span>
      </button>
    </Tooltip>
  )
}

export function ListTeamChip({
  task,
  compact
}: {
  task: Pick<Task, 'team_id' | 'team_badge'>
  compact?: boolean
}): React.JSX.Element | null {
  const navigate = useNavigate()
  const badge = task.team_badge
  if (task.team_id == null || !badge) return null
  const { state, detail } = badgeQueue(badge.intake)
  return (
    <TaskTeamChip
      team={badge}
      state={state}
      detail={detail}
      compact={compact}
      maxName={compact ? 96 : undefined}
      onClick={() => void navigate(`/teams/${task.team_id}?tab=tarefas`)}
    />
  )
}
