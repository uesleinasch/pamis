import { PALETTE } from '@renderer/theme/tokens'
import { useThemeSettings } from '@renderer/theme/themeSettings'

export const BRAND_NAME = 'Pamis'
export const BRAND_FULL_NAME = 'Personal Action & Mind Inbox System'

export function PamisLogo({
  size = 22,
  mini = false
}: {
  size?: number
  mini?: boolean
}): React.JSX.Element {
  const { mode } = useThemeSettings()
  return (
    <span
      className="font-brand select-none"
      role={mini ? 'img' : undefined}
      aria-label={mini ? BRAND_NAME : undefined}
      title={mini ? `${BRAND_NAME} · ${BRAND_FULL_NAME}` : BRAND_FULL_NAME}
      style={{
        fontSize: size,
        lineHeight: 1,
        letterSpacing: 0.2,
        whiteSpace: 'nowrap',
        color: PALETTE[mode].brand
      }}
    >
      {mini ? 'P' : BRAND_NAME}
    </span>
  )
}
