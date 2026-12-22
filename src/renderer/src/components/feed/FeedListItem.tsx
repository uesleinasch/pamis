import { Button, Tooltip, theme } from 'antd'
import { Mail, MailOpen, Trash2 } from 'lucide-react'
import { isFeedDeletable } from '@shared/feed'
import type { FeedItem } from '@shared/types'
import { PALETTE } from '@renderer/theme/tokens'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import {
  FEED_DELETE_BLOCKED_TIP,
  feedContext,
  feedOriginText,
  feedTime
} from '@renderer/lib/feedView'
import { FeedAnswer } from './FeedAnswer'
import { FeedIcon } from './FeedIcon'

interface FeedListItemProps {
  item: FeedItem
  onOpen: (item: FeedItem) => void
  onToggleRead: (item: FeedItem) => void
  onDelete: (item: FeedItem) => void
}

export function MonoNumbers({ text }: { text: string }): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <>
      {text.split(/(#\d+)/).map((part, i) =>
        i % 2 ? (
          <span key={i} style={{ fontFamily: token.fontFamilyCode }}>
            {part}
          </span>
        ) : (
          part
        )
      )}
    </>
  )
}

export function FeedListItem({
  item,
  onOpen,
  onToggleRead,
  onDelete
}: FeedListItemProps): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const unread = !item.read_at
  const context = feedContext(item)
  const toggleLabel = unread ? 'Marcar como lido' : 'Marcar como não lido'
  const blocked = !isFeedDeletable(item)
  const open = (): void => onOpen(item)
  return (
    <div
      className={unread ? 'ct-feed-item unread' : 'ct-feed-item'}
      role="listitem"
      onClick={open}
      style={{ '--ct-feed-unread': PALETTE[mode].primarySoft } as React.CSSProperties}
    >
      <FeedIcon item={item} />
      <div style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            minWidth: 0,
            fontSize: 12,
            color: token.colorTextTertiary
          }}
        >
          <span className="ct-ellipsis" style={{ flex: 1 }}>
            {feedOriginText(item)}
          </span>
          <span style={{ flex: 'none', fontFamily: token.fontFamilyCode }}>{feedTime(item)}</span>
          {unread && (
            <span
              className="ct-dot"
              role="img"
              aria-label="Não lido"
              style={{ background: token.colorPrimary }}
            />
          )}
        </div>
        <button
          type="button"
          className="ct-feed-open"
          aria-label={(unread ? 'Não lido: ' : '') + item.title}
          onClick={(e) => {
            e.stopPropagation()
            open()
          }}
        >
          <span className="ct-feed-title line-clamp-2">{item.title}</span>
        </button>
        {item.body && (
          <span
            className="line-clamp-2"
            style={{ fontSize: 13, color: token.colorTextSecondary, overflowWrap: 'anywhere' }}
          >
            {item.body}
          </span>
        )}
        {context && (
          <span className="ct-ellipsis" style={{ fontSize: 12, color: token.colorTextTertiary }}>
            <MonoNumbers text={context} />
          </span>
        )}
        {item.kind !== 'informativo' && (
          <div style={{ marginTop: 6, minWidth: 0 }}>
            <FeedAnswer item={item} size="small" />
          </div>
        )}
      </div>
      <div className="ct-feed-acts" onClick={(e) => e.stopPropagation()}>
        <Tooltip title={toggleLabel}>
          <Button
            size="small"
            type="text"
            aria-label={toggleLabel}
            icon={
              unread ? (
                <MailOpen size={16} strokeWidth={1.75} />
              ) : (
                <Mail size={16} strokeWidth={1.75} />
              )
            }
            onClick={() => onToggleRead(item)}
          />
        </Tooltip>
        <Tooltip title={blocked ? FEED_DELETE_BLOCKED_TIP : 'Apagar'}>
          <span style={{ display: 'inline-flex' }}>
            <Button
              size="small"
              type="text"
              disabled={blocked}
              aria-label={`Apagar: ${item.title}`}
              icon={<Trash2 size={16} strokeWidth={1.75} />}
              onClick={() => onDelete(item)}
            />
          </span>
        </Tooltip>
      </div>
    </div>
  )
}
