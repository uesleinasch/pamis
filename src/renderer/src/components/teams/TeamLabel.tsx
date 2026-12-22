import { Typography, theme } from 'antd'
import { Globe } from 'lucide-react'
import type { Team } from '@shared/types'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { TEAM_QUEUE, type TeamQueueState } from './teamMeta'

export function TeamDot({
  color,
  size = 8
}: {
  color: string | null
  size?: number
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <span
      aria-hidden
      className="ct-dot"
      style={{ width: size, height: size, background: color ?? token.colorTextQuaternary }}
    />
  )
}

export function TeamLabel({
  team
}: {
  team: Pick<Team, 'name' | 'color'> | null | undefined
}): React.JSX.Element {
  const { token } = theme.useToken()
  if (!team)
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          color: token.colorTextSecondary
        }}
      >
        <Globe size={14} strokeWidth={1.75} aria-hidden />
        Global
      </span>
    )
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        minWidth: 0,
        maxWidth: '100%',
        verticalAlign: 'bottom'
      }}
    >
      <TeamDot color={team.color} />
      <Typography.Text ellipsis={{ tooltip: team.name }} style={{ minWidth: 0, color: 'inherit' }}>
        {team.name}
      </Typography.Text>
    </span>
  )
}

export function TeamQueueChip({ state }: { state: TeamQueueState }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const { label, icon: Icon, colors } = TEAM_QUEUE[state]
  const { fg, bg } = colors[mode]
  return (
    <span style={{ ...chipStyle(fg, bg, 'transparent', token.borderRadiusSM), flex: 'none' }}>
      <Icon size={13} strokeWidth={2} aria-hidden />
      {label}
      {state === 'andando' && <LiveDot />}
    </span>
  )
}
