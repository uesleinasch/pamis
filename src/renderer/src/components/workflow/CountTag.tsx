import { theme } from 'antd'

export function CountTag({ n }: { n: number }): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <span
      style={{
        fontFamily: token.fontFamilyCode,
        fontVariantNumeric: 'tabular-nums',
        fontSize: 12,
        lineHeight: '18px',
        color: token.colorTextTertiary,
        background: token.colorBgLayout,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusSM,
        padding: '0 6px'
      }}
    >
      {n}
    </span>
  )
}
