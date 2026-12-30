import type { ReactNode } from 'react'
import { Card, Flex, theme } from 'antd'
import type { LucideIcon } from 'lucide-react'

export function SectionCard({
  icon: Icon,
  title,
  gap = 12,
  children
}: {
  icon: LucideIcon
  title: string
  gap?: number
  children: ReactNode
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <Card
      size="small"
      title={
        <Flex align="center" gap={6}>
          <Icon
            size={14}
            strokeWidth={1.75}
            aria-hidden
            color={token.colorTextTertiary}
            style={{ flex: 'none' }}
          />
          <span
            role="heading"
            aria-level={3}
            title={title}
            style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {title}
          </span>
        </Flex>
      }
    >
      <Flex vertical gap={gap}>
        {children}
      </Flex>
    </Card>
  )
}
