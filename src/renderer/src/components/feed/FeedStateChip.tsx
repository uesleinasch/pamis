import { theme } from 'antd'
import type { FeedState } from '@shared/types'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { FEED_STATE_META } from './feedIcons'

export function FeedStateChip({ state }: { state: FeedState }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const { label, icon: Icon, colors } = FEED_STATE_META[state]
  const { fg, bg } = STATUS_COLORS[colors][mode]
  return (
    <span style={chipStyle(fg, bg, 'transparent', token.borderRadiusSM)}>
      <Icon size={13} strokeWidth={2} aria-hidden />
      {label}
    </span>
  )
}
