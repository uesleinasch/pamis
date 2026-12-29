import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Drawer, Empty, Flex, Grid, Spin, Typography } from 'antd'
import { ListFilter, X } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { GraphCanvas } from '@renderer/components/graph/GraphCanvas'
import { GraphList } from '@renderer/components/graph/GraphList'
import { GraphPanel } from '@renderer/components/graph/GraphPanel'
import { GraphToolbar, type GraphMode } from '@renderer/components/graph/GraphToolbar'
import type { GraphPick } from '@renderer/components/graph/GraphParts'
import { cutText } from '@renderer/components/graph/graphMeta'
import {
  NO_GRAPH_FILTERS,
  adjacency,
  hiddenDone,
  onlyNear,
  projectGraph,
  shortestPath,
  taskGraph,
  type GraphFilters,
  type GraphLevel,
  type VisibleGraph
} from '@renderer/components/graph/graphModel'
import { ICON } from '@renderer/components/memory/memoryMeta'
import { LoadErrorAlert } from '@renderer/components/shell/LoadErrorAlert'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { useGraph } from '@renderer/hooks/useGraph'

const EMPTY: VisibleGraph = {
  nodes: [],
  edges: [],
  found: [],
  cut: [],
  hasContent: false,
  onlyDone: false
}

function emptyText(level: GraphLevel, projects: number, graph: VisibleGraph): string {
  if (level === 'projetos') return 'Nenhum projeto ativo.'
  if (graph.hasContent)
    return graph.onlyDone ? 'Aqui só há tarefas finalizadas.' : 'Nada aparece com esses filtros.'
  if (projects === 0) return 'Ainda não há tarefas nem fatos.'
  return `${projects === 1 ? 'Este projeto ainda não tem' : 'Estes projetos ainda não têm'} tarefas nem fatos.`
}

interface Remembered {
  level: GraphLevel
  filters: GraphFilters
  view: GraphMode
  selected: string | null
  kept: string | null
}

let remembered: Remembered = {
  level: 'projetos',
  filters: NO_GRAPH_FILTERS,
  view: 'grafo',
  selected: null,
  kept: null
}

function startFrom(params: URLSearchParams): Remembered {
  const node = params.get('node')
  if (!node) return remembered
  const project = Number(params.get('project'))
  return {
    level: 'tarefas',
    filters: { ...NO_GRAPH_FILTERS, projects: project ? [project] : [] },
    view: 'grafo',
    selected: node,
    kept: node
  }
}

export function GraphPage(): React.JSX.Element {
  const screens = Grid.useBreakpoint()
  const narrow = screens.md === false
  const wide = screens.xl === true
  const [params, setParams] = useSearchParams()
  const { data, error, reload } = useGraph()
  const [start] = useState(() => startFrom(params))
  const [level, setLevel] = useState(start.level)
  const [asked, setAsked] = useState(start.filters)
  const [view, setView] = useState(start.view)
  const [selected, setSelected] = useState(start.selected)
  const [kept, setKept] = useState(start.kept)
  const [arrival, setArrival] = useState(() => (start.selected ? { id: start.selected } : null))
  const [focus, setFocus] = useState<number | null>(null)
  const [target, setTarget] = useState<string | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const byKeyboard = useRef(false)
  const opener = useRef<{ id: string; el: HTMLElement } | null>(null)
  /** Depois de renderizar: o painel, ou o id do nó que recebe o foco de volta. */
  const focusNext = useRef<string | null>(null)
  const center = useRef<(id: string) => void>(() => undefined)

  const projects = useMemo(
    () => new Map((data?.projects ?? []).map((project) => [project.id, project])),
    [data]
  )
  const filters = useMemo(
    () => ({ ...asked, projects: asked.projects.filter((id) => projects.has(id)) }),
    [asked, projects]
  )
  useEffect(() => {
    remembered = { level, filters: asked, view, selected, kept }
  }, [level, asked, view, selected, kept])
  // Sem tirar o pedido do endereço, voltar a ele traria o fato no lugar do que ficou na tela.
  useEffect(() => {
    if (params.has('node')) setParams({}, { replace: true })
  }, [params, setParams])

  const all = useMemo(() => {
    if (!data) return EMPTY
    return level === 'projetos'
      ? projectGraph(data, filters.projects)
      : taskGraph(data, filters, kept)
  }, [data, level, filters, kept])
  const { nodes, edges } = useMemo(
    () =>
      focus && selected && all.nodes.some(({ id }) => id === selected)
        ? onlyNear(all, selected, focus)
        : all,
    [all, focus, selected]
  )
  const current = nodes.find(({ id }) => id === selected) ?? null
  const goal = nodes.some(({ id }) => id === target) ? target : null
  const path = useMemo(
    () => (current && goal ? shortestPath(adjacency(edges), current.id, goal) : null),
    [current, goal, edges]
  )
  const hidden = useMemo(
    () => (data && level === 'tarefas' && selected ? hiddenDone(data, filters, selected) : 0),
    [data, level, filters, selected]
  )
  const select = (id: string | null): void => {
    setSelected(id)
    setTarget(null)
    if (!id) setFocus(null)
  }
  const pick = (id: string, event?: GraphPick): void => {
    byKeyboard.current = event?.detail === 0
    if (event?.detail === 0) {
      opener.current = { id, el: event.currentTarget }
      if (id === selected) panelRef.current?.focus()
      else focusNext.current = 'panel'
    }
    select(id)
  }
  const close = (): void => {
    const box = panelRef.current?.closest('[role="dialog"]') ?? panelRef.current
    if (box?.contains(document.activeElement)) focusNext.current = selected
    select(null)
  }
  useEffect(() => {
    const next = focusNext.current
    focusNext.current = null
    if (next === 'panel') panelRef.current?.focus()
    else if (next) {
      const { id, el } = opener.current ?? {}
      const back =
        id === next && el?.isConnected
          ? el
          : document.querySelector<HTMLElement>(`[data-gid="${CSS.escape(next)}"]`)
      back?.focus()
    }
  }, [selected])
  const find = (id: string): void => {
    select(id)
    setFocus(null)
    setArrival({ id })
    if (!all.nodes.some((node) => node.id === id)) setKept(id)
  }
  const changeFilters = (change: Partial<GraphFilters>): void => {
    setAsked((old) => ({ ...old, ...change }))
    if (change.projects) {
      setKept(null)
      select(null)
    }
  }
  const showDone = (): void => {
    changeFilters({ open: false })
    setKept(selected)
    if (selected) setArrival({ id: selected })
    panelRef.current?.focus()
  }
  const showProjects = (ids: number[]): void => {
    setLevel('tarefas')
    changeFilters({ projects: ids })
  }
  const reset = (): void => {
    setAsked(NO_GRAPH_FILTERS)
    setKept(null)
    select(null)
  }

  let main: React.ReactNode
  if (error !== undefined && !data)
    main = <LoadErrorAlert title="Não deu para carregar o grafo" error={error} onRetry={reload} />
  else if (!data)
    main = (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  else if (nodes.length === 0)
    main = (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        style={{ marginTop: 48 }}
        description={emptyText(level, filters.projects.length, all)}
      >
        {level === 'projetos' ? (
          <Button onClick={() => showProjects([])}>Ver as tarefas</Button>
        ) : all.hasContent && all.onlyDone ? (
          <Button type="primary" onClick={() => changeFilters({ open: false })}>
            Mostrar finalizadas
          </Button>
        ) : data.nodes.length > 0 ? (
          <Button onClick={reset}>Limpar filtros</Button>
        ) : null}
      </Empty>
    )
  else if (view === 'lista')
    main = <GraphList nodes={nodes} edges={edges} narrow={narrow} onSelect={pick} />
  else
    main = (
      <RegionBoundary region="Grafo" resetKeys={[data, level, filters]}>
        <GraphCanvas
          nodes={nodes}
          edges={edges}
          level={level}
          projects={projects}
          selected={current?.id ?? null}
          path={path}
          fitKey={JSON.stringify([level, filters, kept, focus && [focus, selected]])}
          arrival={arrival}
          narrow={narrow}
          wide={wide}
          onSelect={(id, event) => {
            if (id) pick(id, event)
            else select(null)
            if (id && !wide) center.current(id)
          }}
          onOpen={(node) => {
            if (node.kind === 'projeto') showProjects([node.ref])
            else {
              select(node.id)
              if (!wide) center.current(node.id)
            }
          }}
          centerRef={center}
        />
      </RegionBoundary>
    )

  const panel = current && (
    <RegionBoundary region="Nó escolhido" resetKeys={[current.id, data]}>
      <GraphPanel
        key={current.id}
        node={current}
        nodes={nodes}
        edges={edges}
        projects={projects}
        focus={focus}
        onFocus={setFocus}
        target={goal}
        onTarget={setTarget}
        path={path}
        onSelect={(id, event) => {
          pick(id, event)
          center.current(id)
        }}
        onCenter={(id) => center.current(id)}
        onOpenProjects={showProjects}
        hidden={hidden}
        onShowDone={showDone}
      />
    </RegionBoundary>
  )

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer
        style={{
          display: 'flex',
          flexDirection: 'column',
          ...(view === 'grafo' || wide ? { height: '100%', minHeight: narrow ? 520 : 480 } : {})
        }}
      >
        <GraphToolbar
          level={level}
          onLevel={(next) => {
            setLevel(next)
            select(null)
          }}
          filters={filters}
          onFilters={changeFilters}
          projects={data?.projects ?? []}
          found={all.found}
          onFind={find}
          view={view}
          onView={setView}
        />
        {all.cut.length > 0 && (
          <Alert
            type="info"
            showIcon
            icon={<ListFilter size={16} strokeWidth={1.75} aria-hidden />}
            style={{ marginBottom: 12 }}
            title={cutText(all.cut)}
          />
        )}
        <div className="ct-gr-layout">
          <div className="ct-gr-main">{main}</div>
          {wide && current && (
            <aside ref={panelRef} tabIndex={-1} className="ct-gr-panel" aria-label="Nó escolhido">
              <Flex align="center" justify="space-between" style={{ marginBottom: 12 }}>
                <Typography.Text strong>Nó escolhido</Typography.Text>
                <Button
                  type="text"
                  size="small"
                  aria-label="Fechar"
                  icon={<X {...ICON} />}
                  onClick={close}
                />
              </Flex>
              {panel}
            </aside>
          )}
        </div>
      </PageContainer>
      <Drawer
        placement={narrow ? 'bottom' : 'right'}
        size={narrow ? '70%' : 400}
        open={!wide && current !== null}
        onClose={close}
        mask={narrow}
        focusable={{ focusTriggerAfterClose: false }}
        afterOpenChange={(open) => {
          if (open && byKeyboard.current) panelRef.current?.focus()
        }}
        title="Nó escolhido"
      >
        {!wide && panel && (
          <div
            ref={panelRef}
            tabIndex={-1}
            role="group"
            aria-label="Nó escolhido"
            className="ct-gr-drawer"
          >
            {panel}
          </div>
        )}
      </Drawer>
    </div>
  )
}
