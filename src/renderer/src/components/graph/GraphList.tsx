import { useState } from 'react'
import { Flex, Pagination, Table, Typography, type TableColumnsType } from 'antd'
import { Unlink } from 'lucide-react'
import { Section } from '@renderer/components/shell/SectionHeader'
import { plural } from '@renderer/components/tasks/bulkActionText'
import { fullName, linkText } from './graphMeta'
import { GraphLine, type GraphPick } from './GraphParts'
import type { ScreenEdge, ScreenNode } from './graphModel'

const PAGE = 100

export function GraphList({
  nodes,
  edges,
  narrow,
  onSelect
}: {
  nodes: ScreenNode[]
  edges: ScreenEdge[]
  narrow: boolean
  onSelect: (id: string, event: GraphPick) => void
}): React.JSX.Element {
  const [page, setPage] = useState(1)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const linked = new Set(edges.flatMap(({ from, to }) => [from, to]))
  const loose = nodes.filter(({ id }) => !linked.has(id))
  const at = Math.min(page, Math.max(1, Math.ceil(loose.length / PAGE)))
  const link = (id: string, ellipsis = false): React.JSX.Element => {
    const name = fullName(byId.get(id)!)
    return (
      <button
        key={id}
        type="button"
        className={ellipsis ? 'ct-gr-link ct-ellipsis' : 'ct-gr-link'}
        title={name}
        data-gid={id}
        onClick={(event) => onSelect(id, event)}
      >
        {name}
      </button>
    )
  }
  const columns: TableColumnsType<ScreenEdge> = narrow
    ? [
        {
          title: 'Ligação',
          key: 'link',
          render: (_, edge) => (
            <Flex vertical gap={2} align="flex-start" style={{ minWidth: 0 }}>
              {link(edge.from)}
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {edge.count ? plural(edge.count, 'ligação com', 'ligações com') : linkText(edge)}
              </Typography.Text>
              {link(edge.to)}
            </Flex>
          )
        }
      ]
    : [
        { title: 'De', key: 'from', render: (_, edge) => link(edge.from, true) },
        {
          title: 'Ligação',
          key: 'kind',
          width: 200,
          render: (_, edge) => (
            <span className="ct-mem-type">
              {edge.kind !== 'projeto' && <GraphLine kind={edge.kind} />}
              {edge.count ? plural(edge.count, 'ligação', 'ligações') : linkText(edge)}
            </span>
          )
        },
        { title: 'Para', key: 'to', render: (_, edge) => link(edge.to, true) }
      ]
  return (
    <Flex vertical gap={20} style={{ minWidth: 0 }}>
      {edges.length > 0 && (
        <Table<ScreenEdge>
          rowKey="id"
          size="small"
          tableLayout="fixed"
          columns={columns}
          dataSource={edges}
          pagination={edges.length > PAGE && { pageSize: PAGE, showSizeChanger: false }}
        />
      )}
      {loose.length > 0 && (
        <Section icon={Unlink} title="Sem ligação" extra={loose.length}>
          <Flex vertical align="flex-start" gap={6} style={{ minWidth: 0 }}>
            {loose.slice((at - 1) * PAGE, at * PAGE).map(({ id }) => link(id))}
          </Flex>
          <Pagination
            size="small"
            align="end"
            hideOnSinglePage
            showSizeChanger={false}
            pageSize={PAGE}
            current={at}
            total={loose.length}
            onChange={setPage}
          />
        </Section>
      )}
    </Flex>
  )
}
