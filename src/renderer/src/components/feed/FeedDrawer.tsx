import { useState } from 'react'
import {
  App,
  Button,
  Drawer,
  Empty,
  Flex,
  Grid,
  Segmented,
  Space,
  Spin,
  Tooltip,
  Typography,
  theme
} from 'antd'
import { ArrowRight, CheckCheck, MessageCircleQuestion, Settings2 } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { FeedCounts, FeedItem, FeedState } from '@shared/types'
import { useFeed } from '@renderer/hooks/useFeed'
import { feedGroups, feedRoute } from '@renderer/lib/feedView'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { FeedListItem } from './FeedListItem'
import { useFeedDelete } from './useFeedDelete'

type FeedView = 'todos' | 'nao_lidos' | 'voce'

const LIMIT = 100
const EMPTY: Record<FeedView, string> = {
  todos: 'O Feed está vazio. Avisos de workflows, prazos, integrações e MCP chegam aqui.',
  nao_lidos: 'Tudo lido.',
  voce: 'Nenhuma pergunta esperando você.'
}
const PAGE_STATE: Record<FeedView, FeedState | null> = {
  todos: null,
  nao_lidos: 'nao_lido',
  voce: 'aguardando'
}

interface FeedDrawerProps {
  open: boolean
  onClose: () => void
  counts: FeedCounts | undefined
}

export function FeedDrawer({ open, onClose, counts }: FeedDrawerProps): React.JSX.Element {
  const { message } = App.useApp()
  const deleteItems = useFeedDelete()
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const navigate = useNavigate()
  const [view, setView] = useState<FeedView>('todos')

  const pending = useFeed(open ? { state: 'aguardando', limit: 200 } : null)
  const others = useFeed(
    open && view !== 'voce' ? { unread: view === 'nao_lidos' || undefined, limit: LIMIT } : null
  )
  const pendingItems = pending.items ?? []
  const items =
    view === 'voce'
      ? pending.items
      : others.items &&
        (view === 'todos'
          ? [
              ...pendingItems,
              ...others.items.filter((i) => !pendingItems.some((p) => p.id === i.id))
            ]
          : others.items)
  const error = view === 'voce' ? pending.error : (others.error ?? pending.error)
  const groups = items ? feedGroups(items, view === 'todos', new Date()) : []

  const mark = (ids: number[] | 'all', read: boolean): void => {
    window.api
      .markFeedRead(ids, read)
      .catch((e) => void message.error(`Não deu para marcar: ${errorMessage(e)}`))
  }
  const go = (route: string): void => {
    navigate(route)
    onClose()
  }
  const openItem = (item: FeedItem): void => {
    if (!item.read_at) mark([item.id], true)
    const route = feedRoute(item)
    if (route) go(route)
  }
  const openPage = (): void => {
    const state = PAGE_STATE[view]
    go(state ? `/feed?state=${state}` : '/feed')
  }

  const count = (label: string, n: number | undefined): React.ReactNode => (
    <span>
      {label}
      {n ? (
        <span style={{ fontFamily: token.fontFamilyCode, color: token.colorTextTertiary }}>
          {' '}
          {n}
        </span>
      ) : null}
    </span>
  )

  return (
    <Drawer
      placement="right"
      open={open}
      onClose={onClose}
      size={screens.sm ? 420 : '100%'}
      title="Feed"
      styles={{
        body: { padding: '12px 12px 0', display: 'flex', flexDirection: 'column', minHeight: 0 },
        footer: { padding: '8px 16px' }
      }}
      extra={
        <Space size={4}>
          <Tooltip title="Marcar todas como lidas">
            <Button
              type="text"
              aria-label="Marcar todas como lidas"
              icon={<CheckCheck size={16} strokeWidth={1.75} />}
              disabled={!counts?.unread}
              onClick={() => mark('all', true)}
            />
          </Tooltip>
          <Tooltip title="Configurar o Feed">
            <Button
              type="text"
              aria-label="Configurar o Feed"
              icon={<Settings2 size={16} strokeWidth={1.75} />}
              onClick={() => go('/settings?section=feed')}
            />
          </Tooltip>
        </Space>
      }
      footer={
        <Flex align="center" justify="space-between" gap={8} wrap="wrap">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Lidos e respondidos somem em 30 dias
          </Typography.Text>
          <Button type="link" style={{ paddingInline: 0 }} onClick={openPage}>
            Abrir o Feed <ArrowRight size={16} strokeWidth={1.75} aria-hidden />
          </Button>
        </Flex>
      }
    >
      <Segmented<FeedView>
        block
        value={view}
        onChange={setView}
        style={{ marginBottom: 8, flex: 'none' }}
        options={[
          { value: 'todos', label: 'Todos' },
          { value: 'nao_lidos', label: count('Não lidos', counts?.unread) },
          {
            value: 'voce',
            label: count(screens.sm ? 'Precisam de você' : 'Para você', counts?.pending)
          }
        ]}
      />
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingBottom: 12 }}>
        <RegionBoundary region="Feed">
          {error !== undefined && !items ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ marginTop: 48 }}
              description="Não deu para carregar o Feed."
            >
              <Button
                onClick={() => {
                  pending.reload()
                  others.reload()
                }}
              >
                Tentar de novo
              </Button>
            </Empty>
          ) : !items ? (
            <Flex justify="center" style={{ marginTop: 48 }}>
              <Spin />
            </Flex>
          ) : !groups.length ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              style={{ marginTop: 48 }}
              description={EMPTY[view]}
            />
          ) : (
            groups.map((group) => (
              <div key={group.key}>
                <div className="ct-feed-group">
                  {group.pending && (
                    <span style={{ color: token.colorWarning, display: 'inline-flex' }}>
                      <MessageCircleQuestion size={16} strokeWidth={1.75} aria-hidden />
                    </span>
                  )}
                  <Typography.Text strong style={{ fontSize: 13 }}>
                    {group.label}
                  </Typography.Text>
                  <Typography.Text
                    type="secondary"
                    style={{ fontSize: 12, fontFamily: token.fontFamilyCode }}
                  >
                    {group.items.length}
                  </Typography.Text>
                </div>
                <div className="ct-feed-list" role="list" aria-label={group.label}>
                  {group.items.map((item) => (
                    <FeedListItem
                      key={item.id}
                      item={item}
                      onOpen={openItem}
                      onToggleRead={(i) => mark([i.id], !i.read_at)}
                      onDelete={(i) => deleteItems([i])}
                    />
                  ))}
                </div>
              </div>
            ))
          )}
        </RegionBoundary>
      </div>
    </Drawer>
  )
}
