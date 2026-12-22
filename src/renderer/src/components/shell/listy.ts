import type { GlobalToken, ListyProps } from 'antd'

export function smallListyProps(
  token: GlobalToken
): Pick<ListyProps, 'rowHoverable' | 'classNames' | 'styles'> {
  return {
    rowHoverable: false,
    classNames: { item: 'last:border-b-0' },
    styles: {
      item: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: `${token.paddingContentVerticalSM}px ${token.paddingContentHorizontal}px`
      }
    }
  }
}
