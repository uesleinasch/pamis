import { useState } from 'react'
import { Badge, Button, Tooltip, theme } from 'antd'
import { Bell } from 'lucide-react'
import { useFeedCounts } from '@renderer/hooks/useFeed'
import { FeedDrawer } from '@renderer/components/feed/FeedDrawer'

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export function FeedBell(): React.JSX.Element {
  const { token } = theme.useToken()
  const counts = useFeedCounts()
  const [open, setOpen] = useState(false)
  const unread = counts?.unread ?? 0
  const pending = counts?.pending ?? 0
  const summary =
    (unread ? plural(unread, 'não lido', 'não lidos') : 'Nenhum não lido') +
    (pending ? `, ${plural(pending, 'precisa', 'precisam')} de você` : '')

  return (
    <>
      <Tooltip title={`Feed: ${summary}`}>
        <Badge
          count={unread}
          size="small"
          color={pending ? token.colorWarning : token.colorPrimary}
          offset={[-4, 4]}
        >
          <Button
            aria-label={`Feed: ${summary}`}
            aria-expanded={open}
            aria-haspopup="dialog"
            icon={<Bell size={16} strokeWidth={1.75} />}
            onClick={() => setOpen((o) => !o)}
          />
        </Badge>
      </Tooltip>
      <FeedDrawer open={open} onClose={() => setOpen(false)} counts={counts} />
    </>
  )
}
