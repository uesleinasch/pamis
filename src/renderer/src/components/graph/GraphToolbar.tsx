import { Badge, Button, Checkbox, Flex, Grid, Popover, Segmented, Select, Switch } from 'antd'
import {
  ChartNetwork,
  FolderKanban,
  Link2,
  List,
  ListTodo,
  Search,
  Shapes,
  SlidersHorizontal
} from 'lucide-react'
import { GRAPH_LINKS, GRAPH_NODE_KINDS, type GraphViewProject } from '@shared/graphView'
import { ICON } from '@renderer/components/memory/memoryMeta'
import { Section } from '@renderer/components/shell/SectionHeader'
import { LINK_META, NODE_META, fullName } from './graphMeta'
import { GraphLine } from './GraphParts'
import type { GraphFilters, GraphLevel, ScreenNode } from './graphModel'

export type GraphMode = 'grafo' | 'lista'

interface GraphToolbarProps {
  level: GraphLevel
  onLevel: (level: GraphLevel) => void
  filters: GraphFilters
  onFilters: (change: Partial<GraphFilters>) => void
  projects: GraphViewProject[]
  found: ScreenNode[]
  onFind: (id: string) => void
  view: GraphMode
  onView: (view: GraphMode) => void
}

function ShowFilters({
  filters,
  onFilters
}: Pick<GraphToolbarProps, 'filters' | 'onFilters'>): React.JSX.Element {
  return (
    <Flex vertical gap={16} style={{ width: 260 }}>
      <Section icon={Shapes} title="Nós">
        <Checkbox.Group
          className="ct-gr-checks"
          value={filters.kinds}
          onChange={(kinds) => onFilters({ kinds })}
          options={GRAPH_NODE_KINDS.map((kind) => {
            const { icon: Icon, label } = NODE_META[kind]
            return {
              value: kind,
              label: (
                <span className="ct-mem-type">
                  <Icon {...ICON} />
                  {label}
                </span>
              )
            }
          })}
        />
      </Section>
      <Section icon={Link2} title="Ligações">
        <Checkbox.Group
          className="ct-gr-checks"
          value={filters.links}
          onChange={(links) => onFilters({ links })}
          options={GRAPH_LINKS.map((kind) => ({
            value: kind,
            label: (
              <span className="ct-mem-type">
                <GraphLine kind={kind} />
                {LINK_META[kind].label}
              </span>
            )
          }))}
        />
      </Section>
      <Flex align="center" justify="space-between" gap={12}>
        <label htmlFor="graph-open">Só tarefas abertas</label>
        <Switch id="graph-open" checked={filters.open} onChange={(open) => onFilters({ open })} />
      </Flex>
    </Flex>
  )
}

export function GraphToolbar({
  level,
  onLevel,
  filters,
  onFilters,
  projects,
  found,
  onFind,
  view,
  onView
}: GraphToolbarProps): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const changed =
    Number(filters.kinds.length < GRAPH_NODE_KINDS.length) +
    Number(filters.links.length < GRAPH_LINKS.length) +
    Number(!filters.open)
  const label = (text: string): React.ReactNode =>
    screens.lg ? text : <span className="sr-only">{text}</span>
  const grow = { flex: '1 1 200px', minWidth: 0 }
  return (
    <Flex gap={8} wrap align="center" style={{ marginBottom: 12 }}>
      <Segmented<GraphLevel>
        aria-label="Nível"
        value={level}
        onChange={onLevel}
        options={[
          { value: 'projetos', icon: <FolderKanban {...ICON} />, label: 'Projetos' },
          { value: 'tarefas', icon: <ListTodo {...ICON} />, label: 'Tarefas' }
        ]}
      />
      <Select
        mode="multiple"
        allowClear
        maxTagCount="responsive"
        showSearch={{ optionFilterProp: 'label' }}
        value={filters.projects}
        onChange={(ids) => onFilters({ projects: ids })}
        placeholder="Todos os projetos"
        aria-label="Projetos"
        style={{ ...grow, maxWidth: screens.sm ? 320 : undefined }}
        options={projects
          .filter(({ id, status }) => status !== 'archived' || filters.projects.includes(id))
          .map(({ id, name }) => ({ value: id, label: name }))}
      />
      <Select<string | null>
        showSearch={{ optionFilterProp: 'label' }}
        value={null}
        onChange={(id) => id && onFind(id)}
        placeholder={
          level === 'projetos' ? 'Achar projeto' : 'Achar tarefa, fato, página ou arquivo'
        }
        aria-label="Achar no grafo"
        suffix={<Search {...ICON} />}
        style={{ ...grow, maxWidth: screens.sm ? 300 : undefined }}
        options={found.map((node) => ({ value: node.id, label: fullName(node) }))}
      />
      <Flex gap={8} align="center" style={{ marginInlineStart: 'auto' }}>
        {level === 'tarefas' && (
          <Popover
            trigger="click"
            placement="bottomRight"
            content={<ShowFilters filters={filters} onFilters={onFilters} />}
          >
            <Badge count={changed} size="small">
              <Button icon={<SlidersHorizontal {...ICON} />}>Mostrar</Button>
            </Badge>
          </Popover>
        )}
        <Segmented<GraphMode>
          aria-label="Visualização"
          value={view}
          onChange={onView}
          options={[
            {
              value: 'grafo',
              icon: <ChartNetwork {...ICON} />,
              label: label('Grafo'),
              title: 'Grafo'
            },
            { value: 'lista', icon: <List {...ICON} />, label: label('Lista'), title: 'Lista' }
          ]}
        />
      </Flex>
    </Flex>
  )
}
