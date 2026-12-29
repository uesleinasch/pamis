import { Button, Dropdown, Flex, Grid, Table, Typography, theme, type MenuProps } from 'antd'
import { Brain, Ellipsis, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import type { MemoryFactView } from '@shared/memory'
import type { Project } from '@shared/types'
import { ICON, SOURCE_META } from './memoryMeta'
import { MemoryKindLabel, MemoryMarks, MemoryScope, MemoryUse } from './MemoryParts'
import { isDoubtful, isOrphan, isUnproven, type MemoryGroup } from './memoryView'

type Row =
  | { kind: 'group'; key: string; group: MemoryGroup }
  | { kind: 'fact'; key: string; fact: MemoryFactView }

interface Column {
  key: string
  title: React.ReactNode
  width?: number
  render: (fact: MemoryFactView) => React.ReactNode
}

export interface MemoryListProps {
  groups: MemoryGroup[]
  view: 'cards' | 'tabela'
  projects: Map<number, Project>
  busy: boolean
  onOpen: (fact: MemoryFactView) => void
  onEdit: (fact: MemoryFactView) => void
  onPin: (fact: MemoryFactView) => void
  onDelete: (fact: MemoryFactView) => void
}

export function MemoryList({
  groups,
  view,
  projects,
  busy,
  onOpen,
  onEdit,
  onPin,
  onDelete
}: MemoryListProps): React.JSX.Element {
  const { token } = theme.useToken()
  const screens = Grid.useBreakpoint()

  const menuFor = (fact: MemoryFactView): MenuProps => {
    const PinIcon = fact.pinned ? PinOff : Pin
    return {
      items: [
        {
          key: 'edit',
          icon: <Pencil {...ICON} />,
          label: 'Editar',
          disabled: busy,
          onClick: () => onEdit(fact)
        },
        {
          key: 'pin',
          icon: <PinIcon {...ICON} />,
          label: fact.pinned ? 'Desafixar' : 'Fixar',
          disabled: busy,
          onClick: () => onPin(fact)
        },
        { type: 'divider' },
        {
          key: 'delete',
          icon: <Trash2 {...ICON} />,
          label: 'Apagar…',
          danger: true,
          disabled: busy,
          onClick: () => onDelete(fact)
        }
      ]
    }
  }

  // O clique dentro do menu sobe pela árvore do React até a linha ou o card, que abriria o detalhe.
  const more = (fact: MemoryFactView): React.ReactNode => (
    <span onClick={(event) => event.stopPropagation()}>
      <Dropdown menu={menuFor(fact)} trigger={['click']} placement="bottomRight">
        <Button
          size="small"
          type="text"
          aria-label={`Mais ações: ${fact.text}`}
          icon={<Ellipsis {...ICON} />}
        />
      </Dropdown>
    </span>
  )

  const title = (fact: MemoryFactView): React.ReactNode => (
    <button
      type="button"
      className="ct-mem-open"
      onClick={(event) => {
        event.stopPropagation()
        onOpen(fact)
      }}
    >
      <span className="ct-mem-clamp">{fact.text}</span>
    </button>
  )

  const scope = (fact: MemoryFactView, stacked: boolean): React.ReactNode => (
    <MemoryScope
      projectId={fact.project_id}
      orphan={isOrphan(fact)}
      folder={fact.folder}
      projects={projects}
      stacked={stacked}
    />
  )

  const marks = (fact: MemoryFactView): React.ReactNode =>
    (isDoubtful(fact) || isUnproven(fact)) && (
      <Flex gap={6} wrap>
        <MemoryMarks fact={fact} />
      </Flex>
    )

  const groupHeader = (group: MemoryGroup): React.ReactNode => {
    const Icon = group.key === 'fixados' ? Pin : Brain
    return (
      <Flex align="center" gap={8}>
        <Icon {...ICON} color={token.colorTextTertiary} />
        <Typography.Text strong>{group.name}</Typography.Text>
        <Typography.Text type="secondary" className="ct-wf-mono">
          {group.facts.length}
        </Typography.Text>
      </Flex>
    )
  }

  if (view === 'cards')
    return (
      <>
        {groups.map((group) => (
          <section key={group.key} aria-label={group.name} style={{ marginBottom: 16 }}>
            <div style={{ padding: '4px 0 8px' }}>{groupHeader(group)}</div>
            <div className="ct-mem-cards">
              {group.facts.map((fact) => (
                <div key={fact.id} className="ct-mem-card" onClick={() => onOpen(fact)}>
                  <Flex align="center" justify="space-between" gap={8}>
                    <MemoryKindLabel kind={fact.kind} />
                    {more(fact)}
                  </Flex>
                  {title(fact)}
                  {marks(fact)}
                  <div className="ct-mem-cardfoot">
                    {scope(fact, false)}
                    <MemoryUse fact={fact} />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </>
    )

  const columns: Column[] = [
    {
      key: 'text',
      title: 'Fato',
      render: (fact) => (
        <div className="ct-mem-cell">
          {title(fact)}
          {marks(fact)}
        </div>
      )
    },
    {
      key: 'kind',
      title: 'Tipo',
      width: 124,
      render: (fact) => <MemoryKindLabel kind={fact.kind} />
    },
    { key: 'scope', title: 'Vale para', width: 190, render: (fact) => scope(fact, true) },
    ...(screens.xl
      ? [
          {
            key: 'source',
            title: 'Origem',
            width: 172,
            render: (fact: MemoryFactView) => {
              const { icon: Icon, label } = SOURCE_META[fact.source]
              return (
                <span className="ct-mem-type">
                  <Icon {...ICON} />
                  {label}
                </span>
              )
            }
          }
        ]
      : []),
    ...(screens.lg
      ? [
          {
            key: 'use',
            title: 'Uso',
            width: 128,
            render: (fact: MemoryFactView) => <MemoryUse fact={fact} />
          }
        ]
      : []),
    { key: 'actions', title: <span className="sr-only">Ações</span>, width: 48, render: more }
  ]

  return (
    <Table<Row>
      className="ct-mem-table"
      rowKey="key"
      size={screens.xxl ? 'middle' : 'small'}
      tableLayout="fixed"
      pagination={false}
      dataSource={groups.flatMap((group): Row[] => [
        { kind: 'group', key: `g:${group.key}`, group },
        ...group.facts.map((fact) => ({ kind: 'fact' as const, key: String(fact.id), fact }))
      ])}
      columns={columns.map((column, index) => ({
        key: column.key,
        title: column.title,
        width: column.width,
        render: (_: unknown, row: Row) =>
          row.kind === 'fact'
            ? column.render(row.fact)
            : index === 0
              ? groupHeader(row.group)
              : null,
        onCell: (row: Row) =>
          row.kind === 'group' ? { colSpan: index === 0 ? columns.length : 0 } : {}
      }))}
      rowClassName={(row) => (row.kind === 'group' ? 'ct-table-grouprow' : '')}
      onRow={(row) =>
        row.kind === 'group'
          ? {}
          : { onClick: () => onOpen(row.fact), style: { cursor: 'pointer' } }
      }
    />
  )
}
