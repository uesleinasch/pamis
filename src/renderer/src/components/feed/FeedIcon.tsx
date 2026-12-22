import { theme } from 'antd'
import type { FeedItem } from '@shared/types'
import { feedIcon, feedIconColor } from './feedIcons'

export function FeedIcon({ item }: { item: FeedItem }): React.JSX.Element {
  const { token } = theme.useToken()
  const Icon = feedIcon(item)
  return (
    <span className="ct-feed-ico" style={{ color: feedIconColor(item, token) }} aria-hidden>
      <Icon size={16} strokeWidth={1.75} />
    </span>
  )
}
