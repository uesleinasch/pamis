import { theme } from 'antd'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { RUN_STATES, type RunChipState } from './runStateMeta'

export function RunStateChip({
  status,
  label: override
}: {
  status: RunChipState
  label?: string
}): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const { label, icon: Icon, colors } = RUN_STATES[status]
  const { fg, bg } = colors[mode]
  return (
    <span style={chipStyle(fg, bg, 'transparent', token.borderRadiusSM)}>
      <Icon size={13} strokeWidth={2} aria-hidden />
      {override ?? label}
      {status === 'rodando' && (
        <span
          aria-hidden
          className="ct-live"
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            marginInlineStart: 2,
            background: token.colorSuccess
          }}
        />
      )}
    </span>
  )
}
