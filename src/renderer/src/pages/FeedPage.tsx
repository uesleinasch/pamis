import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Alert,
  App,
  Button,
  Drawer,
  Empty,
  Flex,
  Grid,
  Input,
  Select,
  Spin,
  Table,
  Tooltip,
  Typography,
  theme,
  type TableProps
} from 'antd'
import {
  CalendarDays,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Mail,
  MailOpen,
  MessageCircleQuestion,
  Search,
  Trash2
} from 'lucide-react'
import type { FeedItem, FeedOrigin, FeedState } from '@shared/types'
import { FEED_ORIGINS, FEED_STATES, isFeedDeletable } from '@shared/feed'
import { useFeed, useFeedCounts, useFeedItem } from '@renderer/hooks/useFeed'
import { useDebouncedValue } from '@renderer/hooks/useDebouncedValue'
import {
  FEED_DELETE_BLOCKED_TIP,
  FEED_ORIGIN_LABEL,
  feedContext,
  feedGroups,
  feedOriginText,
  feedStateParam,
  feedTime,
  type FeedGroup
} from '@renderer/lib/feedView'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { FloatingActionBar } from '@renderer/components/tasks/FloatingActionBar'
import { plural } from '@renderer/components/tasks/bulkActionText'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { FeedDetail } from '@renderer/components/feed/FeedDetail'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { FeedIcon } from '@renderer/components/feed/FeedIcon'
import { FeedListItem, MonoNumbers } from '@renderer/components/feed/FeedListItem'
import { FeedStateChip } from '@renderer/components/feed/FeedStateChip'
import { FEED_ORIGIN_ICON, FEED_STATE_META } from '@renderer/components/feed/feedIcons'
import { useFeedDelete } from '@renderer/components/feed/useFeedDelete'

const PAGE = 100
const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const ALL = 'all'

type Row =
  | { kind: 'group'; key: string; group: FeedGroup }
  | { kind: 'item'; key: string; item: FeedItem }

interface Column {
  key: string
  title: string
  width?: number
  align?: 'right'
  render: (item: FeedItem) => React.ReactNode
}

const optionLabel = (Icon: React.ComponentType<typeof ICON>, label: string): React.ReactNode => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
    <Icon {...ICON} />
    {label}
  </span>
)

export function FeedPage(): React.JSX.Element {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()
  const [params, setParams] = useSearchParams()
  const state = feedStateParam(params.get('state'))
  const [origin, setOrigin] = useState<FeedOrigin | null>(null)
  const [query, setQuery] = useState('')
  const search = useDebouncedValue(query.trim(), 250)
  const filterKey = JSON.stringify([origin, state, search])
  const [paging, setPaging] = useState({ key: filterKey, page: 0 })
  const page = paging.key === filterKey ? paging.page : 0
  const urlId = Number(params.get('id')) || null
  const [picked, setPicked] = useState<{ id: number | null; url: number | null }>({
    id: urlId,
    url: urlId
  })
  const selId = picked.url === urlId ? picked.id : urlId
  const [selected, setSelected] = useState<number[]>([])

  const counts = useFeedCounts()
  const {
    items: rows,
    error,
    reload
  } = useFeed({
    origin: origin ?? undefined,
    state: state ?? undefined,
    search: search || undefined,
    limit: PAGE + 1,
    offset: page * PAGE
  })
  const items = rows?.slice(0, PAGE)
  const hasMore = (rows?.length ?? 0) > PAGE

  const table = screens.md !== false
  const showOrigin = screens.lg === true
  const { data: fresh, error: itemError, reload: reloadItem } = useFeedItem(selId)
  const listed = items?.find((i) => i.id === selId)
  const loaded = fresh === undefined ? listed : fresh
  const [closing, setClosing] = useState<FeedItem | null | undefined>(undefined)
  if (selId !== null && loaded !== undefined && loaded !== closing) setClosing(loaded)
  const cur = selId === null ? closing : loaded
  const visible = new Set(items?.map((i) => i.id))
  const selectedVisible = selected.filter((id) => visible.has(id))
  const selectedItems = items?.filter((i) => selectedVisible.includes(i.id)) ?? []
  const selectedBlocked = selectedItems.length > 0 && !selectedItems.some(isFeedDeletable)
  const deleteItems = useFeedDelete()
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' as const }

  const setState = (next: FeedState | null): void =>
    setParams(next ? { state: next } : {}, { replace: true })
  const clearFilters = (): void => {
    setQuery('')
    setOrigin(null)
    setState(null)
  }
  const mark = (ids: number[] | 'all', read: boolean): void => {
    window.api
      .markFeedRead(ids, read)
      .catch((e) => void message.error(`Não deu para marcar: ${errorMessage(e)}`))
  }
  const pick = (item: FeedItem): void => {
    setPicked({ id: item.id, url: urlId })
    if (!item.read_at) mark([item.id], true)
  }
  const toggleRead = (item: FeedItem): void => mark([item.id], !item.read_at)
  const closeDetail = (): void => setPicked({ id: null, url: urlId })
  const deleteOne = (item: FeedItem): void =>
    deleteItems([item], () => {
      if (item.id === selId) closeDetail()
    })
  const markSelected = (read: boolean): void => {
    mark(selectedVisible, read)
    setSelected([])
  }

  if (items && !items.length && page > 0) setPaging({ key: filterKey, page: page - 1 })

  const groups = items ? feedGroups(items, false, new Date()) : []

  const baseColumns: Column[] = [
    { key: 'ico', title: '', width: 44, render: (item) => <FeedIcon item={item} /> },
    {
      key: 'title',
      title: 'Item',
      render: (item) => {
        const unread = !item.read_at
        const current = item.id === selId
        return (
          <div
            style={{
              minWidth: 0,
              maxWidth: 640,
              display: 'flex',
              flexDirection: 'column',
              gap: 2
            }}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              {unread && (
                <span
                  className="ct-dot"
                  role="img"
                  aria-label="Não lido"
                  style={{ background: token.colorPrimary, flex: 'none' }}
                />
              )}
              <button
                type="button"
                className="ct-feed-open ct-ellipsis"
                aria-current={current || undefined}
                title={item.title}
                onClick={() => pick(item)}
                style={{
                  color: current ? token.colorPrimary : token.colorText,
                  fontWeight: unread ? 600 : 500
                }}
              >
                {item.title}
              </button>
            </span>
            <span className="ct-ellipsis" style={{ fontSize: 12, color: token.colorTextSecondary }}>
              {showOrigin
                ? item.body
                : [feedOriginText(item), item.body].filter(Boolean).join(' · ')}
            </span>
          </div>
        )
      }
    },
    ...(showOrigin
      ? [
          {
            key: 'origin',
            title: 'Origem',
            width: 160,
            render: (item: FeedItem) => (
              <span
                className="ct-ellipsis"
                title={feedOriginText(item)}
                style={{ display: 'block', maxWidth: 148, fontSize: 13 }}
              >
                {feedOriginText(item)}
              </span>
            )
          }
        ]
      : []),
    ...(screens.xxl
      ? [
          {
            key: 'ctx',
            title: 'Contexto',
            width: 240,
            render: (item: FeedItem) => {
              const context = feedContext(item)
              return (
                <span
                  className="ct-ellipsis"
                  title={context}
                  style={{
                    display: 'block',
                    maxWidth: 228,
                    fontSize: 13,
                    color: token.colorTextSecondary
                  }}
                >
                  {context ? <MonoNumbers text={context} /> : '—'}
                </span>
              )
            }
          }
        ]
      : []),
    {
      key: 'state',
      title: 'Status',
      width: 184,
      render: (item) => <FeedStateChip state={item.state} />
    },
    {
      key: 'at',
      title: 'Hora',
      width: 64,
      align: 'right',
      render: (item) => (
        <span style={{ ...mono, fontSize: 12, color: token.colorTextSecondary }}>
          {feedTime(item)}
        </span>
      )
    }
  ]

  const groupHeader = (group: FeedGroup): React.ReactNode => (
    <Flex align="center" gap={8}>
      <CalendarDays {...ICON} color={token.colorTextTertiary} />
      <Typography.Text strong>{group.label}</Typography.Text>
      <Typography.Text type="secondary" style={mono}>
        {group.items.length}
      </Typography.Text>
    </Flex>
  )

  const columns: TableProps<Row>['columns'] = baseColumns.map((column, index) => ({
    title: column.title,
    key: column.key,
    width: column.width,
    align: column.align,
    render: (_: unknown, row: Row) =>
      row.kind === 'group'
        ? index === 0
          ? groupHeader(row.group)
          : null
        : column.render(row.item),
    onCell: (row: Row) =>
      row.kind === 'group' ? { colSpan: index === 0 ? baseColumns.length : 0 } : {}
  }))

  const tableRows: Row[] = groups.flatMap((group) => [
    { kind: 'group' as const, key: `g:${group.key}`, group },
    ...group.items.map((item) => ({ kind: 'item' as const, key: String(item.id), item }))
  ])

  const filtered = origin !== null || state !== null || search !== ''
  const empty = filtered ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nenhum item com esses filtros.">
      <Button onClick={clearFilters}>Limpar filtros</Button>
    </Empty>
  ) : (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description="O Feed está vazio. Avisos de workflows, times, prazos, integrações, MCP e sistema chegam aqui."
    />
  )

  const list =
    error !== undefined && !items ? (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Não deu para carregar o Feed.">
        <Button onClick={reload}>Tentar de novo</Button>
      </Empty>
    ) : !items ? (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    ) : !items.length ? (
      empty
    ) : table ? (
      <Table<Row>
        rowKey="key"
        size={screens.xxl ? 'middle' : 'small'}
        columns={columns}
        dataSource={tableRows}
        pagination={false}
        scroll={{ x: 'max-content' }}
        rowClassName={(row) => (row.kind === 'group' ? 'ct-table-grouprow' : '')}
        rowSelection={{
          selectedRowKeys: selectedVisible.map(String),
          onChange: (keys) => setSelected(keys.map(Number).filter((id) => visible.has(id))),
          getCheckboxProps: (row) => ({
            disabled: row.kind === 'group',
            style: row.kind === 'group' ? { display: 'none' } : undefined
          })
        }}
        onRow={(row) =>
          row.kind === 'group'
            ? {}
            : {
                onClick: (e) => {
                  if (!(e.target as HTMLElement).closest('.ant-checkbox-wrapper, button, a'))
                    pick(row.item)
                },
                style: { cursor: 'pointer' }
              }
        }
      />
    ) : (
      <div>
        {groups.map((group) => (
          <div key={group.key}>
            <div className="ct-feed-group">
              <Typography.Text strong style={{ fontSize: 13 }}>
                {group.label}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ ...mono, fontSize: 12 }}>
                {group.items.length}
              </Typography.Text>
            </div>
            <div className="ct-feed-list" role="list" aria-label={group.label}>
              {group.items.map((item) => (
                <FeedListItem
                  key={item.id}
                  item={item}
                  onOpen={pick}
                  onToggleRead={toggleRead}
                  onDelete={deleteOne}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    )

  const pager =
    items && (page > 0 || hasMore) ? (
      <Flex align="center" justify="flex-end" gap={8} wrap style={{ marginTop: 12 }}>
        <Typography.Text type="secondary" style={{ ...mono, fontSize: 12 }}>
          {page * PAGE + 1}–{page * PAGE + items.length}
        </Typography.Text>
        <Button
          size="small"
          icon={<ChevronLeft {...ICON} />}
          disabled={page === 0}
          onClick={() => setPaging({ key: filterKey, page: page - 1 })}
        >
          Mais recentes
        </Button>
        <Button
          size="small"
          icon={<ChevronRight {...ICON} />}
          iconPlacement="end"
          disabled={!hasMore}
          onClick={() => setPaging({ key: filterKey, page: page + 1 })}
        >
          Mais antigos
        </Button>
      </Flex>
    ) : null

  const pending = counts?.pending ?? 0
  const unread = counts?.unread ?? 0

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        <Flex align="flex-start" gap="8px 16px" wrap style={{ marginBottom: 12 }}>
          <Typography.Text type="secondary" style={{ flex: '1 1 320px', minWidth: 0 }}>
            Tudo o que a Pamis quer contar ou perguntar a você. Itens não lidos e perguntas
            esperando resposta ficam até você agir; lidos e respondidos somem depois de 30 dias.
            Claude e outros serviços publicam, leem e respondem aqui pelo MCP pamis.
          </Typography.Text>
          <Typography.Text type="secondary" style={{ ...mono, fontSize: 12 }}>
            {plural(unread, 'não lido', 'não lidos')} · {counts?.total ?? 0} no total
          </Typography.Text>
        </Flex>
        {pending > 0 && state !== 'aguardando' && (
          <Alert
            type="warning"
            showIcon
            icon={<MessageCircleQuestion size={16} strokeWidth={1.75} />}
            style={{ marginBottom: 12 }}
            title={`${plural(pending, 'pergunta espera', 'perguntas esperam')} sua resposta`}
            description="As execuções que perguntaram ficam paradas até você responder."
            action={
              <Button size="small" onClick={() => setState('aguardando')}>
                Mostrar só elas
              </Button>
            }
          />
        )}
        <Flex gap={8} wrap align="center" style={{ marginBottom: 12 }}>
          <Input
            allowClear
            aria-label="Buscar no Feed"
            placeholder="Buscar no título, texto e contexto"
            prefix={<Search {...ICON} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: '1 1 220px', maxWidth: 320 }}
          />
          <Select<FeedOrigin | typeof ALL>
            aria-label="Origem"
            value={origin ?? ALL}
            onChange={(value) => setOrigin(value === ALL ? null : value)}
            style={{ width: 180 }}
            popupMatchSelectWidth={false}
            options={[
              { value: ALL, label: 'Todas as origens' },
              ...FEED_ORIGINS.map((key) => ({
                value: key,
                'aria-label': FEED_ORIGIN_LABEL[key],
                label: optionLabel(FEED_ORIGIN_ICON[key], FEED_ORIGIN_LABEL[key])
              }))
            ]}
          />
          <Select<FeedState | typeof ALL>
            aria-label="Status"
            value={state ?? ALL}
            onChange={(value) => setState(value === ALL ? null : value)}
            style={{ width: 210 }}
            popupMatchSelectWidth={false}
            options={[
              { value: ALL, label: 'Qualquer status' },
              ...FEED_STATES.map((key) => ({
                value: key,
                'aria-label': FEED_STATE_META[key].label,
                label: optionLabel(FEED_STATE_META[key].icon, FEED_STATE_META[key].label)
              }))
            ]}
          />
          <div style={{ flex: 1 }} />
          <Button
            icon={<CheckCheck {...ICON} />}
            disabled={!unread}
            onClick={() => mark('all', true)}
          >
            Marcar todas como lidas
          </Button>
        </Flex>
        <RegionBoundary region="Feed">
          {list}
          {pager}
        </RegionBoundary>
        {table && selectedVisible.length > 0 && (
          <FloatingActionBar>
            <Typography.Text strong>
              {plural(selectedVisible.length, 'selecionado', 'selecionados')}
            </Typography.Text>
            <Button size="small" type="link" onClick={() => setSelected([])}>
              Limpar
            </Button>
            <div style={{ flex: 1 }} />
            <Button size="small" icon={<MailOpen {...ICON} />} onClick={() => markSelected(true)}>
              Marcar como lidos
            </Button>
            <Button size="small" icon={<Mail {...ICON} />} onClick={() => markSelected(false)}>
              Marcar como não lidos
            </Button>
            <Tooltip title={selectedBlocked ? FEED_DELETE_BLOCKED_TIP : null}>
              <span style={{ display: 'inline-flex' }}>
                <Button
                  size="small"
                  danger
                  icon={<Trash2 {...ICON} />}
                  disabled={selectedBlocked}
                  onClick={() => deleteItems(selectedItems, () => setSelected([]))}
                >
                  Apagar
                </Button>
              </span>
            </Tooltip>
          </FloatingActionBar>
        )}
      </PageContainer>
      <Drawer
        placement="right"
        open={selId !== null}
        onClose={closeDetail}
        size={screens.sm ? 440 : '100%'}
        title="Item do Feed"
      >
        <RegionBoundary region="Detalhe do item">
          {cur === undefined && itemError !== undefined ? (
            <LoadErrorAlert
              title="Não deu para carregar o item"
              error={itemError}
              onRetry={reloadItem}
            />
          ) : cur === undefined ? (
            <Flex justify="center" style={{ padding: 48 }}>
              <Spin />
            </Flex>
          ) : (
            <FeedDetail item={cur} onToggleRead={toggleRead} onDelete={deleteOne} />
          )}
        </RegionBoundary>
      </Drawer>
    </div>
  )
}
