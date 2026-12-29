import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject
} from 'react'
import {
  Background,
  BackgroundVariant,
  ControlButton,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  useOnViewportChange,
  useReactFlow,
  type Node,
  type NodeProps
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Tooltip } from 'antd'
import { Globe, Maximize, ZoomIn, ZoomOut } from 'lucide-react'
import { GRAPH_LINKS, type GraphViewProject } from '@shared/graphView'
import { STATUS_LABELS } from '@shared/types'
import { plural } from '@renderer/components/tasks/bulkActionText'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { boxOf, layoutGraph, regionOf, type Point } from './graphLayout'
import { LINK_META, NODE_META, fullName, shortName } from './graphMeta'
import { GraphIcon, GraphLine, type GraphPick } from './GraphParts'
import {
  adjacency,
  reach,
  type GraphLevel,
  type PathStep,
  type ScreenEdge,
  type ScreenNode
} from './graphModel'

const NODE_WIDTH = 128
const DOUBLE_CLICK_MS = 300
const ZOOM = { min: 0.1, max: 1.8, fit: 1.1, read: 0.9, far: 0.55 }
const PAN: Record<string, [number, number]> = {
  ArrowLeft: [60, 0],
  ArrowRight: [-60, 0],
  ArrowUp: [0, 60],
  ArrowDown: [0, -60]
}
const CONTROL_ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const ARIA_LABELS = { 'controls.ariaLabel': 'Controles do grafo' }

const radiusOf = (node: ScreenNode): number =>
  node.kind === 'projeto' ? 22 + Math.min(16, node.open * 2) : 16

type FlowNode = Node<
  { node: ScreenNode; selected: boolean; faded: boolean; links: number },
  'graph'
>

interface CanvasActions {
  select: (id: string, event: GraphPick) => void
  pick: (id: string) => void
  open: (node: ScreenNode) => void
  center: (id: string) => void
}

const ActionsContext = createContext<RefObject<CanvasActions> | null>(null)

function GraphFlowNode({ data }: NodeProps<FlowNode>): React.JSX.Element {
  const actions = useContext(ActionsContext)
  const { mode } = useThemeSettings()
  const { node, selected, faded, links } = data
  const size = radiusOf(node) * 2
  const status = node.kind === 'tarefa' ? node.status : undefined
  const colors = status && STATUS_COLORS[status][mode]
  const name = [
    `${NODE_META[node.kind].one} ${fullName(node)}`,
    ...(status ? [STATUS_LABELS[status]] : []),
    ...(node.kind === 'projeto' ? [plural(node.open, 'tarefa aberta', 'tarefas abertas')] : []),
    plural(links, 'ligação', 'ligações')
  ].join(', ')
  return (
    <button
      type="button"
      className={`ct-gr-node k-${node.kind}${selected ? ' sel' : ''}${faded ? ' off' : ''}`}
      data-gid={node.id}
      aria-pressed={selected}
      aria-label={name}
      title={fullName(node)}
      onFocus={(event) => {
        if (event.currentTarget.matches(':focus-visible')) actions?.current.center(node.id)
      }}
      onClick={(event) => actions?.current.select(node.id, event)}
      onDoubleClick={() => actions?.current.open(node)}
    >
      <span
        className="ct-gr-dot"
        style={{
          width: size,
          height: size,
          ...(colors && { color: colors.fg, background: colors.bg, borderColor: colors.fg }),
          ...(node.kind === 'projeto' && node.color && { borderColor: node.color })
        }}
      >
        {node.kind === 'projeto' ? (
          <b className="ct-wf-mono">{node.open}</b>
        ) : (
          <GraphIcon node={node} size={15} />
        )}
      </span>
      <span className={`ct-gr-label${node.kind === 'arquivo' ? ' ct-wf-mono' : ''}`}>
        {shortName(node)}
      </span>
    </button>
  )
}

const NODE_TYPES = { graph: GraphFlowNode }

/** Quanto cada ligação se afasta do centro: um par com pai e citação mostra as duas linhas. */
function laneOf(edges: ScreenEdge[]): Map<string, number> {
  const pairs = Map.groupBy(edges, ({ from, to }) =>
    from < to ? `${from} ${to}` : `${to} ${from}`
  )
  return new Map(
    [...pairs.values()].flatMap((list) =>
      list.map((edge, i): [string, number] => [
        edge.id,
        (i - (list.length - 1) / 2) * 7 * (edge.from < edge.to ? 1 : -1)
      ])
    )
  )
}

function EdgeLine({
  edge,
  from,
  to,
  radii: [fromRadius, toRadius],
  lane,
  state
}: {
  edge: ScreenEdge
  from: Point
  to: Point
  radii: [number, number]
  lane: number
  state: '' | 'on' | 'off'
}): React.JSX.Element {
  const meta = edge.kind === 'projeto' ? null : LINK_META[edge.kind]
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
  const ux = (to.x - from.x) / length
  const uy = (to.y - from.y) / length
  const start = fromRadius + 3
  const end = toRadius + (meta?.arrow ? 10 : 3)
  const x1 = from.x + ux * start - uy * lane
  const y1 = from.y + uy * start + ux * lane
  const x2 = to.x - ux * end - uy * lane
  const y2 = to.y - uy * end + ux * lane
  return (
    <g className={state}>
      <path
        className={`ct-gr-edge k-${edge.kind}`}
        strokeWidth={edge.count ? Math.min(6, 1 + edge.count) : (meta?.width ?? 1.5)}
        strokeDasharray={meta?.dash}
        d={`M${x1} ${y1}L${x2} ${y2}`}
      />
      {meta?.arrow && (
        <path
          className="ct-gr-arrow"
          d={`M${x2 + ux * 7} ${y2 + uy * 7}L${x2 - uy * 4} ${y2 + ux * 4}L${x2 + uy * 4} ${y2 - ux * 4}Z`}
        />
      )}
    </g>
  )
}

export interface GraphCanvasProps {
  nodes: ScreenNode[]
  edges: ScreenEdge[]
  level: GraphLevel
  projects: Map<number, GraphViewProject>
  selected: string | null
  path: PathStep[] | null
  /** O que o usuário escolheu ver; só mudar isto reenquadra, dado recarregado não. */
  fitKey: string
  /** Cada pedido (outra tela, busca) é um objeto novo: o canvas vai até o nó escolhido. */
  arrival: { id: string } | null
  narrow: boolean
  wide: boolean
  onSelect: (id: string | null, event?: GraphPick) => void
  onOpen: (node: ScreenNode) => void
  centerRef: RefObject<(id: string) => void>
}

export function GraphCanvas(props: GraphCanvasProps): React.JSX.Element {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  )
}

function CanvasInner({
  nodes,
  edges,
  level,
  projects,
  selected,
  path,
  fitKey,
  arrival,
  narrow,
  wide,
  onSelect,
  onOpen,
  centerRef
}: GraphCanvasProps): React.JSX.Element {
  const { mode } = useThemeSettings()
  const flow = useReactFlow()
  const wrapper = useRef<HTMLDivElement>(null)
  const legend = useRef<HTMLDivElement>(null)
  const [started, setStarted] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [width, setWidth] = useState(0)
  useOnViewportChange({ onChange: (viewport) => setZoom(viewport.zoom) })
  useEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const layoutKey = `${level} ${nodes.map(({ id }) => id).join()}|${edges.map(({ id }) => id).join()}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave é o conteúdo: recarregar sem mudança não move nós
  const base = useMemo(() => layoutGraph(nodes, edges, level), [layoutKey])
  const [moved, setMoved] = useState({ key: layoutKey, at: new Map<string, Point>() })
  const positions = useMemo(
    () => (moved.key === layoutKey ? new Map([...base, ...moved.at]) : base),
    [base, moved, layoutKey]
  )

  const fit = (): void => {
    const el = wrapper.current
    if (!el || positions.size === 0) return
    const box = boxOf([...positions.values()])
    const height = el.clientHeight - (legend.current ? legend.current.offsetHeight + 16 : 0)
    const k = Math.max(
      ZOOM.min,
      Math.min(ZOOM.fit, (el.clientWidth - 32) / box.width, (height - 32) / box.height)
    )
    void flow.setViewport({
      zoom: k,
      x: (el.clientWidth - box.width * k) / 2 - box.x * k,
      y: (height - box.height * k) / 2 - box.y * k
    })
  }
  const center = (id: string): void => {
    const el = wrapper.current
    const point = positions.get(id)
    if (!el || !point) return
    const k = Math.max(flow.getZoom(), ZOOM.read)
    const covered = wide || narrow ? 0 : Math.min(400, el.clientWidth * 0.5)
    void flow.setViewport({
      zoom: k,
      x: (el.clientWidth - covered) / 2 - point.x * k,
      y: el.clientHeight * (narrow ? 0.2 : 0.5) - point.y * k
    })
  }
  const zoomBy = (factor: number): void => {
    const el = wrapper.current
    if (!el) return
    const at = flow.getViewport()
    const k = Math.min(ZOOM.max, Math.max(ZOOM.min, at.zoom * factor))
    const [px, py] = [el.clientWidth / 2, el.clientHeight / 2]
    void flow.setViewport({
      zoom: k,
      x: px - ((px - at.x) * k) / at.zoom,
      y: py - ((py - at.y) * k) / at.zoom
    })
  }

  const waiting = useRef(0)
  useEffect(() => () => window.clearTimeout(waiting.current), [])
  // O painel que abre no 1º clique fica por cima do nó e engoliria o 2º.
  const select = (id: string, event: GraphPick): void => {
    window.clearTimeout(waiting.current)
    if (event.detail > 1) return
    const doubles = level === 'projetos' || !wide
    if (event.detail === 0 || !doubles) onSelect(id, event)
    else waiting.current = window.setTimeout(() => actions.current.pick(id), DOUBLE_CLICK_MS)
  }
  const open = (node: ScreenNode): void => {
    window.clearTimeout(waiting.current)
    onOpen(node)
  }
  const latest: CanvasActions = { select, open, center, pick: (id) => onSelect(id) }
  const actions = useRef(latest)
  actions.current = latest
  centerRef.current = center

  const ready = started && width > 0
  const arrived = useRef<GraphCanvasProps['arrival'] | undefined>(undefined)
  useEffect(() => {
    if (!ready) return
    const jump = arrived.current !== arrival
    arrived.current = arrival
    if (jump && selected && !path) center(selected)
    else fit()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só o que o usuário muda reenquadra
  }, [ready, fitKey, arrival])
  useEffect(() => {
    const el = wrapper.current
    const point = selected && positions.get(selected)
    if (!ready || !el || !point || path) return
    const at = flow.getViewport()
    const x = point.x * at.zoom + at.x
    const y = point.y * at.zoom + at.y
    if (x < 0 || y < 0 || x > el.clientWidth || y > el.clientHeight) center(selected)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mover o canvas à mão pode tirar o nó da vista
  }, [ready, selected, width, base])

  const adj = useMemo(() => adjacency(edges), [edges])
  const near = useMemo(
    () => (path ? new Set(path.map(({ id }) => id)) : selected ? reach(adj, selected, 1) : null),
    [adj, path, selected]
  )
  const pathEdges = useMemo(() => path && new Set(path.map(({ edge }) => edge?.id)), [path])
  const lanes = useMemo(() => laneOf(edges), [edges])
  const radii = useMemo(() => new Map(nodes.map((node) => [node.id, radiusOf(node)])), [nodes])

  const still = useMemo(
    () =>
      nodes.map((node): FlowNode => {
        const point = base.get(node.id)!
        const radius = radiusOf(node)
        return {
          id: node.id,
          type: 'graph',
          position: { x: point.x - NODE_WIDTH / 2, y: point.y - radius },
          measured: { width: NODE_WIDTH, height: radius * 2 + 36 },
          data: {
            node,
            selected: node.id === selected,
            faded: near !== null && !near.has(node.id),
            links: adj.get(node.id)?.length ?? 0
          }
        }
      }),
    [nodes, base, selected, near, adj]
  )
  const flowNodes = useMemo(() => {
    if (moved.key !== layoutKey || moved.at.size === 0) return still
    return still.map((item) => {
      const point = moved.at.get(item.id)
      return point
        ? { ...item, position: { x: point.x - NODE_WIDTH / 2, y: point.y - radii.get(item.id)! } }
        : item
    })
  }, [still, moved, layoutKey, radii])

  const lines = useMemo(
    () =>
      edges.map((edge) => {
        const lit = pathEdges
          ? pathEdges.has(edge.id)
          : selected
            ? edge.from === selected || edge.to === selected
            : null
        return (
          <EdgeLine
            key={edge.id}
            edge={edge}
            from={positions.get(edge.from)!}
            to={positions.get(edge.to)!}
            radii={[radii.get(edge.from)!, radii.get(edge.to)!]}
            lane={lanes.get(edge.id) ?? 0}
            state={lit === null ? '' : lit ? 'on' : 'off'}
          />
        )
      }),
    [edges, positions, radii, lanes, pathEdges, selected]
  )
  const regions = useMemo(
    () =>
      level === 'projetos'
        ? []
        : [...Map.groupBy(nodes, regionOf)].map(([key, members]) => ({
            key,
            box: boxOf(members.map(({ id }) => positions.get(id)!))
          })),
    [level, nodes, positions]
  )

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const pan = PAN[event.key]
    if (pan) {
      event.preventDefault()
      const at = flow.getViewport()
      void flow.setViewport({ ...at, x: at.x + pan[0], y: at.y + pan[1] })
    } else if (event.key === '+' || event.key === '=') zoomBy(1.15)
    else if (event.key === '-') zoomBy(0.87)
    else if (event.shiftKey && event.code === 'Digit1') fit()
    else if (event.key === 'Escape') onSelect(null)
  }

  const kinds = new Set(edges.map(({ kind }) => kind))
  const far = zoom < ZOOM.far
  return (
    <ActionsContext.Provider value={actions}>
      <div
        ref={wrapper}
        className={`ct-wf-canvas ct-gr${far ? ' far' : ''}`}
        tabIndex={0}
        role="group"
        aria-label="Grafo. Setas movem, mais e menos mudam o zoom. A Lista mostra as mesmas ligações em tabela."
        onKeyDown={onKeyDown}
      >
        <ReactFlow<FlowNode>
          nodes={flowNodes}
          nodeTypes={NODE_TYPES}
          onInit={() => setStarted(true)}
          onNodesChange={(changeset) => {
            const drags = changeset
              .toArray()
              .flatMap((change) =>
                change.type === 'position' && change.position
                  ? [[change.id, change.position] as const]
                  : []
              )
            if (drags.length === 0) return
            setMoved((prev) => {
              const at = new Map(prev.key === layoutKey ? prev.at : [])
              for (const [id, { x, y }] of drags)
                at.set(id, { x: x + NODE_WIDTH / 2, y: y + (radii.get(id) ?? 0) })
              return { key: layoutKey, at }
            })
          }}
          onPaneClick={() => onSelect(null)}
          nodeDragThreshold={4}
          paneDragThreshold={4}
          nodesFocusable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          panActivationKeyCode={null}
          disableKeyboardA11y
          minZoom={ZOOM.min}
          maxZoom={ZOOM.max}
          forceColorMode={mode}
          ariaLabelConfig={ARIA_LABELS}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          <ViewportPortal>
            {regions.map(({ key, box }) => {
              const project = projects.get(key)
              return (
                <div
                  key={key}
                  className="ct-gr-region"
                  style={{
                    left: box.x,
                    top: box.y,
                    width: Math.max(200, box.width),
                    height: box.height
                  }}
                >
                  <span
                    className="ct-gr-region-name"
                    style={{ fontSize: far ? Math.min(40, 13 / zoom) : 13 }}
                  >
                    {project ? (
                      <span
                        className="ct-gr-region-dot"
                        style={project.color ? { background: project.color } : undefined}
                      />
                    ) : (
                      <Globe size="1em" strokeWidth={1.75} aria-hidden />
                    )}
                    <span className="ct-ellipsis">{project?.name ?? 'Fora de um projeto'}</span>
                  </span>
                </div>
              )
            })}
            <svg className="ct-gr-edges" aria-hidden>
              {lines}
            </svg>
            {edges.map((edge) => {
              if (!edge.count) return null
              const from = positions.get(edge.from)!
              const to = positions.get(edge.to)!
              return (
                <span
                  key={edge.id}
                  className="ct-gr-count ct-wf-mono"
                  aria-hidden
                  style={{ left: (from.x + to.x) / 2, top: (from.y + to.y) / 2 }}
                >
                  {edge.count}
                </span>
              )
            })}
          </ViewportPortal>
          <Controls
            position="bottom-left"
            showZoom={false}
            showFitView={false}
            showInteractive={false}
          >
            {[
              { icon: ZoomIn, tip: 'Aproximar', run: () => zoomBy(1.15) },
              { icon: ZoomOut, tip: 'Afastar', run: () => zoomBy(0.87) },
              { icon: Maximize, tip: 'Ajustar à tela (Shift+1)', run: fit }
            ].map(({ icon: Icon, tip, run }) => (
              <Tooltip key={tip} title={tip} placement="right">
                <ControlButton aria-label={tip} onClick={run}>
                  <Icon {...CONTROL_ICON} style={{ fill: 'none' }} />
                </ControlButton>
              </Tooltip>
            ))}
          </Controls>
        </ReactFlow>
        {!narrow && level === 'tarefas' && kinds.size > 0 && (
          <div ref={legend} className="ct-gr-legend" role="group" aria-label="Legenda">
            {GRAPH_LINKS.filter((kind) => kinds.has(kind)).map((kind) => (
              <span key={kind}>
                <GraphLine kind={kind} />
                {LINK_META[kind].label}
              </span>
            ))}
          </div>
        )}
      </div>
    </ActionsContext.Provider>
  )
}
