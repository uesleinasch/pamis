import { Button, Flex, Segmented, Select, Typography } from 'antd'
import { ArrowRight, ChartNetwork, Focus, Link2, Maximize, Route } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { GraphViewNode, GraphViewProject } from '@shared/graphView'
import { StatusChip } from '@renderer/components/chips/StatusChip'
import { MemoryProject } from '@renderer/components/memory/MemoryParts'
import { ICON } from '@renderer/components/memory/memoryMeta'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { ProjectLabel } from '@renderer/components/tasks/ProjectLabel'
import { plural } from '@renderer/components/tasks/bulkActionText'
import { NODE_META, fullName, linkText } from './graphMeta'
import { GraphLine, GraphRow, type GraphPick } from './GraphParts'
import type { PathStep, ProjectNode, ScreenEdge, ScreenNode } from './graphModel'

interface GraphPanelProps {
  node: ScreenNode
  nodes: ScreenNode[]
  edges: ScreenEdge[]
  projects: Map<number, GraphViewProject>
  focus: number | null
  onFocus: (steps: number | null) => void
  target: string | null
  onTarget: (id: string | null) => void
  path: PathStep[] | null
  onSelect: (id: string, event: GraphPick) => void
  onCenter: (id: string) => void
  onOpenProjects: (ids: number[]) => void
  /** Tarefas finalizadas ligadas ao nó que o filtro esconde. */
  hidden: number
  onShowDone: () => void
}

type Relation = { other: ScreenNode; edge: ScreenEdge }

const OPEN: Partial<
  Record<ScreenNode['kind'], { label: string; route: (id: number | null) => string }>
> = {
  tarefa: { label: 'Abrir tarefa', route: (id) => `/task/${id}` },
  fato: { label: 'Abrir fato', route: (id) => `/memory?fact=${id}` },
  pagina: { label: 'Abrir página', route: (id) => `/notebooks?page=${id}` }
}

function relationsOf(
  id: string,
  edges: ScreenEdge[],
  byId: Map<string, ScreenNode>
): Map<string, Relation[]> {
  const relations = edges.flatMap((edge) => {
    if (edge.from !== id && edge.to !== id) return []
    const out = edge.from === id
    const other = byId.get(out ? edge.to : edge.from)!
    return [{ title: linkText(edge, out ? 'out' : 'in'), other, edge }]
  })
  return Map.groupBy(relations, ({ title }) => title)
}

function Place({
  node,
  projects
}: {
  node: GraphViewNode
  projects: Map<number, GraphViewProject>
}): React.JSX.Element {
  if (node.place) return <span style={{ overflowWrap: 'anywhere' }}>{node.place}</span>
  const project = node.project_id === null ? undefined : projects.get(node.project_id)
  if (project) return <ProjectLabel name={project.name} color={project.color} />
  if (node.kind === 'fato')
    return <MemoryProject projectId={null} orphan={node.orphan} projects={new Map()} />
  return <Typography.Text type="secondary">Fora de um projeto</Typography.Text>
}

function ProjectPanel({
  node,
  linked,
  onSelect,
  onOpenProjects
}: {
  node: ProjectNode
  linked: Relation[]
  onSelect: (id: string, event: GraphPick) => void
  onOpenProjects: (ids: number[]) => void
}): React.JSX.Element {
  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex align="center" gap={8} style={{ fontSize: 16, fontWeight: 600, minWidth: 0 }}>
        <span
          className="ct-gr-region-dot"
          style={node.color ? { background: node.color } : undefined}
        />
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{node.name}</span>
      </Flex>
      <Typography.Text type="secondary">
        {plural(node.open, 'tarefa aberta', 'tarefas abertas')},{' '}
        {plural(node.facts, 'fato', 'fatos')}
      </Typography.Text>
      <Button
        type="primary"
        icon={<ChartNetwork {...ICON} />}
        onClick={() => onOpenProjects([node.ref])}
      >
        Ver as tarefas
      </Button>
      <Section icon={Link2} title="Projetos ligados">
        {linked.length === 0 && (
          <Typography.Text type="secondary">Nenhuma ligação com outros projetos.</Typography.Text>
        )}
        {linked.map(({ other, edge }) => (
          <div key={other.id} style={{ minWidth: 0 }}>
            <GraphRow
              node={other}
              onPick={onSelect}
              extra={
                <Typography.Text type="secondary" className="ct-gr-row-extra">
                  {plural(edge.count ?? 0, 'ligação', 'ligações')}
                </Typography.Text>
              }
            />
            <Button
              size="small"
              aria-label={`Ver os dois juntos: ${node.name} e ${other.name}`}
              onClick={() => onOpenProjects([node.ref, (other as ProjectNode).ref])}
            >
              Ver os dois juntos
            </Button>
          </div>
        ))}
      </Section>
    </Flex>
  )
}

function SharedGroup({ items }: { items: Relation[] }): React.JSX.Element | null {
  const size = Math.max(0, ...items.map(({ edge }) => edge.group ?? 0))
  if (size === 0) return null
  return (
    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
      {size} tarefas dividem a mesma branch ou PR. O desenho liga todas a uma só, mas ela não é a
      principal.
    </Typography.Text>
  )
}

export function GraphPanel({
  node,
  nodes,
  edges,
  projects,
  focus,
  onFocus,
  target,
  onTarget,
  path,
  onSelect,
  onCenter,
  onOpenProjects,
  hidden,
  onShowDone
}: GraphPanelProps): React.JSX.Element {
  const navigate = useNavigate()
  const byId = new Map(nodes.map((item) => [item.id, item]))
  const relations = relationsOf(node.id, edges, byId)
  if (node.kind === 'projeto')
    return (
      <ProjectPanel
        node={node}
        linked={[...relations.values()].flat()}
        onSelect={onSelect}
        onOpenProjects={onOpenProjects}
      />
    )

  const open = OPEN[node.kind]
  const file = node.kind === 'arquivo'
  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex vertical gap={8} style={{ minWidth: 0 }}>
        <Flex align="center" gap={8} wrap>
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            {NODE_META[node.kind].one}
            {node.ref !== null && <span className="ct-wf-mono"> #{node.ref}</span>}
          </Typography.Text>
          {node.status && <StatusChip status={node.status} />}
        </Flex>
        <div
          role="heading"
          aria-level={2}
          className={file ? 'ct-wf-mono' : undefined}
          style={{
            fontSize: file ? 13 : 15,
            fontWeight: 600,
            lineHeight: 1.4,
            overflowWrap: 'anywhere'
          }}
        >
          {node.name}
        </div>
        <div style={{ fontSize: 13, minWidth: 0 }}>
          <Place node={node} projects={projects} />
        </div>
      </Flex>
      <Flex gap={8} wrap>
        {open && (
          <Button
            type="primary"
            icon={<ArrowRight {...ICON} />}
            onClick={() => void navigate(open.route(node.ref))}
          >
            {open.label}
          </Button>
        )}
        <Button
          icon={focus ? <Maximize {...ICON} /> : <Focus {...ICON} />}
          onClick={() => onFocus(focus ? null : 1)}
        >
          {focus ? 'Mostrar tudo' : 'Ver só o que está perto'}
        </Button>
      </Flex>
      {focus !== null && (
        <Field label="Distância">
          <Segmented
            size="small"
            aria-label="Distância"
            value={focus}
            onChange={onFocus}
            options={[1, 2, 3].map((value) => ({ value, label: plural(value, 'passo', 'passos') }))}
          />
        </Field>
      )}
      {relations.size === 0 && hidden === 0 && (
        <Typography.Text type="secondary">Nenhuma ligação com os filtros atuais.</Typography.Text>
      )}
      {[...relations].map(([title, items]) => (
        <Section
          key={title}
          title={title}
          mark={items[0].edge.kind !== 'projeto' && <GraphLine kind={items[0].edge.kind} />}
          extra={items.length > 1 ? items.length : null}
        >
          <div className="ct-gr-rows">
            {items.map(({ other, edge }) => (
              <GraphRow key={edge.id} node={other} onPick={onSelect} />
            ))}
          </div>
          <SharedGroup items={items} />
        </Section>
      ))}
      {hidden > 0 && (
        <Flex align="center" justify="space-between" gap="4px 12px" wrap>
          <Typography.Text type="secondary">
            {plural(hidden, 'tarefa finalizada escondida', 'tarefas finalizadas escondidas')}
          </Typography.Text>
          <Button size="small" onClick={onShowDone}>
            Mostrar finalizadas
          </Button>
        </Flex>
      )}
      <Section icon={Route} title="Caminho até">
        <Select
          showSearch={{ optionFilterProp: 'label' }}
          allowClear
          value={target ?? undefined}
          onChange={(id?: string) => onTarget(id ?? null)}
          placeholder="Escolha outro nó"
          aria-label="Caminho até"
          style={{ width: '100%' }}
          options={nodes
            .filter(({ id }) => id !== node.id)
            .map((item) => ({ value: item.id, label: fullName(item) }))}
        />
        {target && !path && (
          <Typography.Text type="secondary">
            Não há caminho entre os dois com os filtros atuais.
          </Typography.Text>
        )}
        {path && (
          <ol className="ct-gr-path" aria-label="Caminho">
            {path.map(({ id, edge }) => (
              <li key={id}>
                {edge && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {linkText(edge, edge.to === id ? 'out' : 'in')}
                  </Typography.Text>
                )}
                <GraphRow node={byId.get(id)!} onPick={onCenter} />
              </li>
            ))}
          </ol>
        )}
      </Section>
    </Flex>
  )
}
