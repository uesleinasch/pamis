import type { ReactNode } from 'react'
import { Card, Flex } from 'antd'
import type { LucideIcon } from 'lucide-react'

export function SectionCard({
  icon: Icon,
  title,
  gap = 12,
  extra,
  children
}: {
  icon: LucideIcon
  title: string
  gap?: number
  extra?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  return (
    <Card
      size="small"
      extra={extra}
      title={
        <Flex align="center" gap={6}>
          <Icon size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} />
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
