import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from 'react'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ControlButton,
  Controls,
  EdgeLabelRenderer,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useReactFlow,
  type Connection as FlowConnection,
  type Edge,
  type EdgeProps,
  type MiniMapNodeProps,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type ReactFlowInstance,
  type XYPosition
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Dropdown, Popover, Tooltip, type MenuProps } from 'antd'
import {
  AlignHorizontalDistributeCenter,
  AlignVerticalDistributeCenter,
  Check,
  CircleSlash,
  Lock,
  LockOpen,
  Maximize,
  MousePointerClick,
  Repeat,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { WorkflowBranch, WorkflowGraph, WorkflowNode, WorkflowNodeType } from '@shared/types'
import type { ThemeMode } from '@shared/themePreference'
import type { Connection } from '@shared/workflowGraph'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { CHART_COLORS, WORKFLOW_NODE_SLOT } from '@renderer/theme/semantic'
import { NODE_ICONS } from './workflowIcons'
import { RUN_STATES, type RunChipState } from './runStateMeta'
import { miniRunColor, miniRunShape, type MiniRunShape } from './runView'
import {
  GRID,
  NODE_LABELS,
  PALETTE_DRAG_TYPE,
  SKILL_DRAG_TYPE,
  arrangeGraph,
  freeSpot,
  nodeLabelId,
  nodeTitle,
  reconnectRefusal,
  selectedNodeIds,
  type Selection
} from './workflowEditor'

export type Orientation = 'horizontal' | 'vertical'

export interface WfCanvasApi {
  center: () => { x: number; y: number }
  focus: (id: string) => void
  fit: () => void
  arrange: () => void
}

export type CanvasTarget = { kind: 'node' | 'edge'; id: string } | { kind: 'pane' }
export type GraphChangeReason = 'move' | 'arrange'

const NODE_WIDTH = 232
const NODE_HEIGHT = 120
const FIT = { maxZoom: 1, padding: 0.15 }
const ICON = { size: 12, strokeWidth: 2, 'aria-hidden': true } as const
const CONTROL_ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const RELINK_TIP = 'Solte sobre um nó para religar · fora de um nó, a ligação fica como estava'

const typeColor = (mode: ThemeMode, type: WorkflowNodeType): string => {
  const slot = WORKFLOW_NODE_SLOT[type]
  return slot === 'muted' ? CHART_COLORS[mode].muted : CHART_COLORS[mode].categorical[slot]
}

const nodeAtPoint = (x: number, y: number): string | null =>
  document.elementFromPoint(x, y)?.closest('.react-flow__node')?.getAttribute('data-id') ?? null

const ARIA_LABELS = {
  'controls.ariaLabel': 'Controles do canvas',
  'controls.zoomIn.ariaLabel': 'Aproximar',
  'controls.zoomOut.ariaLabel': 'Afastar',
  'controls.fitView.ariaLabel': 'Ajustar à tela',
  'controls.interactive.ariaLabel': 'Travar ou destravar a edição',
  'minimap.ariaLabel': 'Minimapa',
  'handle.ariaLabel': 'Alça de ligação'
}

interface CanvasContextValue {
  orientation: Orientation
  selectEdge: (id: string) => void
  renderNode: (node: WorkflowNode, selected: boolean, sides: HandleSides) => ReactNode
  titleOf: (id: string) => string
  runStateOf: (id: string) => RunChipState | undefined
}

const CanvasContext = createContext<CanvasContextValue | null>(null)

function useCanvas(): CanvasContextValue {
  const ctx = useContext(CanvasContext)
  if (!ctx) throw new Error('WfCanvas ausente')
  return ctx
}

export interface HandleSides {
  target: Position
  source: Position
}

const SIDES: Record<Orientation, HandleSides> = {
  horizontal: { target: Position.Left, source: Position.Right },
  vertical: { target: Position.Top, source: Position.Bottom }
}

type FlowNode = Node<{ node: WorkflowNode }, 'wf'>
type FlowEdge = Edge<
  { output?: WorkflowBranch; maxLoops?: number; note?: string; taken?: boolean; ghost?: boolean },
  'wf'
>

function WfFlowNode({ data, selected }: NodeProps<FlowNode>): React.JSX.Element {
  const { renderNode, orientation } = useCanvas()
  return <>{renderNode(data.node, selected, SIDES[orientation])}</>
}

function loopPath(sx: number, sy: number, tx: number, ty: number): [string, number, number] {
  const dy = Math.max(sy, ty) + 170
  const c1 = sx + 140
  const c2 = tx - 140
  return [
    `M ${sx} ${sy} C ${c1} ${dy}, ${c2} ${dy}, ${tx} ${ty}`,
    (sx + 3 * c1 + 3 * c2 + tx) / 8,
    (sy + 6 * dy + ty) / 8
  ]
}

function WfFlowEdge(props: EdgeProps<FlowEdge>): React.JSX.Element {
  const { selectEdge } = useCanvas()
  const loop = props.data?.maxLoops !== undefined
  const [path, labelX, labelY] =
    loop && props.targetX < props.sourceX + 24
      ? loopPath(props.sourceX, props.sourceY, props.targetX, props.targetY)
      : getBezierPath(props)
  const output = props.data?.output
  const label = loop ? (
    <>
      <Repeat {...ICON} />
      {props.data?.note ?? `até ${props.data?.maxLoops}×`}
    </>
  ) : output ? (
    <>
      {output === 'sim' ? <Check {...ICON} /> : <X {...ICON} />}
      {output === 'sim' ? 'Sim' : 'Não'}
    </>
  ) : null
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        className={
          [
            loop ? 'ct-wf-loop' : '',
            props.data?.taken ? 'ct-wf-taken' : '',
            props.data?.ghost ? 'ct-wf-ghost' : ''
          ]
            .join(' ')
            .trim() || undefined
        }
      />
      {label && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className={`ct-wf-edge-label nodrag nopan${props.selected ? ' sel' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onClick={() => selectEdge(props.id)}
          >
            {label}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

function MiniNode(p: MiniMapNodeProps): React.JSX.Element {
  const { titleOf } = useCanvas()
  return (
    <rect
      className={`react-flow__minimap-node${p.selected ? ' selected' : ''}`}
      x={p.x}
      y={p.y}
      width={p.width}
      height={p.height}
      rx={p.borderRadius}
      ry={p.borderRadius}
      shapeRendering={p.shapeRendering}
      style={{ fill: p.color, stroke: p.strokeColor, strokeWidth: p.selected ? 2 : 1 }}
    >
      <title>{titleOf(p.id)}</title>
    </rect>
  )
}

const miniShapeStyle = (shape: MiniRunShape): React.CSSProperties => ({
  fill: shape.fill,
  stroke: shape.stroke,
  strokeWidth: shape.strokeWidth,
  strokeDasharray: shape.dashed ? '2 1.5' : undefined
})

function RunMiniNode(p: MiniMapNodeProps): React.JSX.Element {
  const { titleOf, runStateOf } = useCanvas()
  const shape = miniRunShape(p.selected, runStateOf(p.id))
  const box = { x: p.x, y: p.y, width: p.width, height: p.height, rx: p.borderRadius }
  return (
    <g>
      {shape.ring && (
        <>
          {/* anel de 1,25px centrado a 2,5px do nó: dois traços sem escala, porque o minimapa não expõe o zoom */}
          <rect {...box} className="ct-mn-ring" />
          <rect {...box} className="ct-mn-gap" />
        </>
      )}
      <rect
        {...box}
        className="react-flow__minimap-node"
        shapeRendering={p.shapeRendering}
        pointerEvents="all"
        style={miniShapeStyle(shape)}
      >
        <title>{titleOf(p.id)}</title>
      </rect>
    </g>
  )
}

const RUN_LEGEND: { label: string; selected: boolean; state: RunChipState }[] = [
  { label: 'Chegou', selected: false, state: 'ok' },
  { label: 'Não chegou', selected: false, state: 'nao_chegou' },
  { label: 'Selecionado', selected: true, state: 'ok' }
]

function RunLegend(): React.JSX.Element {
  return (
    <div className="ct-wf-legend ct-wf-legend-run">
      {RUN_LEGEND.map(({ label, selected, state }) => {
        const shape = miniRunShape(selected, state)
        return (
          <Fragment key={label}>
            <svg width={16} height={12} aria-hidden>
              <rect x={3} y={3} width={10} height={6} rx={1.5} style={miniShapeStyle(shape)} />
              {shape.ring && (
                <rect
                  x={0.75}
                  y={0.75}
                  width={14.5}
                  height={10.5}
                  rx={2.5}
                  fill="none"
                  stroke="var(--ant-color-text)"
                  strokeWidth={1.25}
                />
              )}
            </svg>
            <span>{label}</span>
          </Fragment>
        )
      })}
    </div>
  )
}

function TypeLegend({ mode }: { mode: ThemeMode }): React.JSX.Element {
  return (
    <div className="ct-wf-legend">
      {(Object.keys(WORKFLOW_NODE_SLOT) as WorkflowNodeType[]).map((type) => {
        const Icon = NODE_ICONS[type]
        return (
          <Fragment key={type}>
            <i style={{ background: typeColor(mode, type) }} />
            <Icon size={14} strokeWidth={1.75} aria-hidden />
            <span>{NODE_LABELS[type]}</span>
          </Fragment>
        )
      })}
    </div>
  )
}

function RelinkRefusal({
  wrapper,
  refusalOf,
  onOver
}: {
  wrapper: RefObject<HTMLDivElement | null>
  refusalOf: (id: string) => string | null
  onOver: (id: string | null) => void
}): React.JSX.Element | null {
  const [at, setAt] = useState<{ x: number; y: number; id: string | null } | null>(null)
  useEffect(() => {
    const move = (e: PointerEvent): void => {
      const r = wrapper.current?.getBoundingClientRect()
      if (!r) return
      const id = nodeAtPoint(e.clientX, e.clientY)
      onOver(id)
      setAt({ x: e.clientX - r.left, y: e.clientY - r.top, id })
    }
    document.addEventListener('pointermove', move)
    return () => document.removeEventListener('pointermove', move)
  }, [wrapper, onOver])
  const reason = at?.id ? refusalOf(at.id) : null
  const box = wrapper.current
  if (!at || !reason || !box) return null
  return (
    <div
      className="ct-wf-refuse"
      role="status"
      style={{
        left: at.x > box.clientWidth - 270 ? at.x - 254 : at.x + 14,
        top: at.y > box.clientHeight - 80 ? at.y - 64 : at.y + 14
      }}
    >
      <CircleSlash size={14} strokeWidth={1.75} aria-hidden />
      {reason}
    </div>
  )
}

const CONTROLS = [
  {
    key: 'in',
    icon: ZoomIn,
    tip: 'Aproximar (Ctrl + roda)',
    run: (f: ReactFlowInstance) => f.zoomIn()
  },
  { key: 'out', icon: ZoomOut, tip: 'Afastar', run: (f: ReactFlowInstance) => f.zoomOut() },
  {
    key: 'fit',
    icon: Maximize,
    tip: 'Ajustar à tela (Shift+1)',
    run: (f: ReactFlowInstance) => f.fitView({ ...FIT, duration: 200 })
  }
]

const ARRANGE = {
  horizontal: {
    icon: AlignHorizontalDistributeCenter,
    tip: 'Organizar da esquerda para a direita'
  },
  vertical: { icon: AlignVerticalDistributeCenter, tip: 'Organizar em árvore, de cima para baixo' }
}

const NODE_TYPES = { wf: WfFlowNode }
const EDGE_TYPES = { wf: WfFlowEdge }

const toConnection = (c: FlowConnection | Edge): Connection => ({
  source: c.source,
  target: c.target,
  ...(c.sourceHandle ? { output: c.sourceHandle as WorkflowBranch } : {})
})

export interface WfCanvasProps {
  graph: WorkflowGraph
  renderNode: (node: WorkflowNode, selected: boolean, sides: HandleSides) => ReactNode
  selection: Selection
  onSelect: (selection: Selection) => void
  label: string
  readOnly?: boolean
  locked?: boolean
  onLockedChange?: (locked: boolean) => void
  orientation?: Orientation
  onGraph?: (graph: WorkflowGraph, reason: GraphChangeReason) => void
  onConnect?: (connection: Connection) => void
  onReconnect?: (edgeId: string, target: string) => void
  typeColors?: boolean
  isValidConnection?: (connection: Connection) => boolean
  onDropItem?: (data: string, at: { x: number; y: number }, nodeId: string | null) => void
  acceptsSkill?: (node: WorkflowNode) => boolean
  menu?: (target: CanvasTarget) => MenuProps | null
  apiRef?: RefObject<WfCanvasApi | null>
  emptyHint?: string
  loopLabels?: Record<string, string>
  takenEdges?: Record<string, boolean>
  runStates?: ReadonlyMap<string, { state: RunChipState }>
}

export function WfCanvas(props: WfCanvasProps): React.JSX.Element {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  )
}

function CanvasInner({
  graph,
  renderNode,
  selection,
  onSelect,
  label,
  readOnly = false,
  locked: lockedProp,
  onLockedChange,
  orientation = 'horizontal',
  onGraph,
  onConnect,
  onReconnect,
  typeColors = false,
  isValidConnection,
  onDropItem,
  acceptsSkill,
  menu,
  apiRef,
  emptyHint,
  loopLabels,
  takenEdges,
  runStates
}: WfCanvasProps): React.JSX.Element {
  const { mode } = useThemeSettings()
  const flow = useReactFlow()
  const goToPoint = (_: React.MouseEvent, point: XYPosition): void =>
    void flow.setCenter(point.x, point.y, { zoom: flow.getZoom() })
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = wrapper.current
    if (!el) return
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const [sizes, setSizes] = useState(new Map<string, { width: number; height: number }>())
  const [ownLocked, setOwnLocked] = useState(false)
  const locked = lockedProp ?? ownLocked
  const setLocked = onLockedChange ?? setOwnLocked
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; target: CanvasTarget } | null>(null)
  const editable = !readOnly && !locked
  const canRelink = editable && !!onReconnect
  const [relinkId, setRelinkId] = useState<string | null>(null)
  const [relinkOver, setRelinkOver] = useState<string | null>(null)
  const relinking = useRef(false)
  const relinkEdge = relinkId ? graph.edges.find((e) => e.id === relinkId) : undefined
  const refusalOf = useCallback(
    (id: string) => (relinkEdge ? reconnectRefusal(graph, relinkEdge, id) : null),
    [graph, relinkEdge]
  )

  const fitNext = useRef(false)
  useEffect(() => {
    if (!fitNext.current) return
    fitNext.current = false
    void flow.fitView({ ...FIT, duration: 200 })
  }, [graph.nodes, flow])

  const arrange = (): void => {
    if (!onGraph || readOnly) return
    fitNext.current = true
    onGraph(
      arrangeGraph(
        graph,
        orientation,
        (id) => sizes.get(id) ?? { width: NODE_WIDTH, height: NODE_HEIGHT }
      ),
      'arrange'
    )
  }

  if (apiRef) {
    apiRef.current = {
      center: () => {
        const r = wrapper.current?.getBoundingClientRect()
        const p = flow.screenToFlowPosition({
          x: r ? r.left + r.width / 2 : 0,
          y: r ? r.top + r.height / 2 : 0
        })
        const at = { x: p.x - NODE_WIDTH / 2, y: p.y - 40 }
        const spot = freeSpot(
          at,
          { width: NODE_WIDTH, height: NODE_HEIGHT },
          graph.nodes.map((n) => ({
            ...n.position,
            ...(sizes.get(n.id) ?? { width: NODE_WIDTH, height: NODE_HEIGHT })
          }))
        )
        if (spot.x !== at.x) fitNext.current = true
        return spot
      },
      focus: (id) => {
        const n = graph.nodes.find((node) => node.id === id)
        if (n)
          void flow.setCenter(n.position.x + NODE_WIDTH / 2, n.position.y + 60, {
            zoom: flow.getZoom(),
            duration: 200
          })
      },
      fit: () => void flow.fitView({ ...FIT, duration: 200 }),
      arrange
    }
  }

  const nodes = useMemo<FlowNode[]>(() => {
    const picked = new Set(selectedNodeIds(selection))
    return graph.nodes.map((n) => ({
      id: n.id,
      type: 'wf',
      position: n.position,
      data: { node: n },
      measured: sizes.get(n.id),
      selected: picked.has(n.id),
      deletable: false,
      domAttributes: { 'aria-labelledby': nodeLabelId(n.id) },
      className:
        [
          dropOn === n.id ||
          (relinkOver === n.id && n.id !== relinkEdge?.target && !refusalOf(n.id))
            ? 'ct-wf-drop'
            : '',
          refusalOf(n.id) ? 'ct-wf-refused' : '',
          relinkEdge && n.id !== relinkEdge.target && !refusalOf(n.id) ? 'ct-wf-relink-ok' : ''
        ]
          .join(' ')
          .trim() || undefined
    }))
  }, [graph.nodes, selection, sizes, dropOn, relinkOver, relinkEdge, refusalOf])

  const edges = useMemo<FlowEdge[]>(() => {
    const list = graph.edges.map(
      (e): FlowEdge => ({
        id: e.id,
        type: 'wf',
        source: e.source,
        target: e.target,
        sourceHandle: e.output ?? null,
        data: {
          output: e.output,
          maxLoops: e.max_loops,
          note: loopLabels?.[e.id],
          taken: takenEdges?.[e.id]
        },
        selected: selection?.kind === 'edge' && selection.id === e.id,
        reconnectable: canRelink ? 'target' : false,
        deletable: false
      })
    )
    if (!relinkEdge) return list
    return [
      ...list,
      {
        id: `${relinkEdge.id}~ghost`,
        type: 'wf',
        source: relinkEdge.source,
        target: relinkEdge.target,
        sourceHandle: relinkEdge.output ?? null,
        data: { output: relinkEdge.output, maxLoops: relinkEdge.max_loops, ghost: true },
        selectable: false,
        focusable: false,
        reconnectable: false,
        deletable: false
      }
    ]
  }, [graph.edges, selection, loopLabels, takenEdges, canRelink, relinkEdge])

  const onNodesChange = useCallback(
    (changeset: NodeChangeset<FlowNode>) => {
      const changes = changeset.toArray()
      const resized = changes.flatMap((c) =>
        c.type === 'dimensions' && c.dimensions ? [[c.id, c.dimensions] as const] : []
      )
      if (resized.length > 0) setSizes((prev) => new Map([...prev, ...resized]))
      const picked = changes.findLast((c) => c.type === 'select' && c.selected)
      if (picked) onSelect({ kind: 'node', id: picked.id })
      const moved = new Map<string, { x: number; y: number }>()
      for (const c of changes) {
        if (c.type === 'position' && c.position) moved.set(c.id, c.position)
      }
      if (moved.size > 0 && onGraph)
        onGraph(
          {
            ...graph,
            nodes: graph.nodes.map((n) => {
              const p = moved.get(n.id)
              return p ? { ...n, position: p } : n
            })
          },
          'move'
        )
    },
    [graph, onGraph, onSelect]
  )

  const ctx = useMemo<CanvasContextValue>(
    () => ({
      orientation,
      renderNode,
      selectEdge: (id) => onSelect({ kind: 'edge', id }),
      titleOf: (id) => {
        const n = graph.nodes.find((node) => node.id === id)
        if (!n) return ''
        const state = runStates?.get(id)?.state
        return `${NODE_LABELS[n.type]} · ${nodeTitle(n)}${state ? ` · ${RUN_STATES[state].label}` : ''}`
      },
      runStateOf: (id) => runStates?.get(id)?.state
    }),
    [orientation, renderNode, onSelect, graph.nodes, runStates]
  )

  const nodeUnder = (e: React.DragEvent): string | null =>
    (e.target as HTMLElement).closest('.react-flow__node')?.getAttribute('data-id') ?? null

  const onDragOver = (e: React.DragEvent): void => {
    if (!editable || !e.dataTransfer.types.includes(PALETTE_DRAG_TYPE)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    if (!e.dataTransfer.types.includes(SKILL_DRAG_TYPE)) return
    const id = nodeUnder(e)
    const node = id ? graph.nodes.find((n) => n.id === id) : undefined
    setDropOn(node && acceptsSkill?.(node) ? node.id : null)
  }

  const onDrop = (e: React.DragEvent): void => {
    setDropOn(null)
    const data = e.dataTransfer.getData(PALETTE_DRAG_TYPE)
    if (!data || !editable || !onDropItem) return
    e.preventDefault()
    onDropItem(data, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }), nodeUnder(e))
  }

  const openMenu = (e: React.MouseEvent | MouseEvent, target: CanvasTarget): void => {
    if (!menu || readOnly) return
    e.preventDefault()
    if (target.kind !== 'pane') onSelect(target)
    const r = wrapper.current?.getBoundingClientRect()
    setMenuAt({ x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0), target })
  }
  const menuProps = menuAt && menu ? menu(menuAt.target) : null
  const ArrangeIcon = ARRANGE[orientation].icon

  return (
    <CanvasContext.Provider value={ctx}>
      <div
        ref={wrapper}
        className={`ct-wf-canvas${relinkEdge ? ' relinking' : ''}`}
        role="application"
        aria-label={label}
        onDragOver={onDragOver}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropOn(null)
        }}
        onDrop={onDrop}
      >
        <ReactFlow<FlowNode, FlowEdge>
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onNodeClick={(_, n) => onSelect({ kind: 'node', id: n.id })}
          onNodeDragStart={(_, n) => {
            if (!selectedNodeIds(selection).includes(n.id)) onSelect({ kind: 'node', id: n.id })
          }}
          onEdgeClick={(_, e) => onSelect({ kind: 'edge', id: e.id })}
          onPaneClick={() => onSelect(null)}
          onNodeContextMenu={(e, n) => openMenu(e, { kind: 'node', id: n.id })}
          onEdgeContextMenu={(e, edge) => openMenu(e, { kind: 'edge', id: edge.id })}
          onPaneContextMenu={(e) => openMenu(e, { kind: 'pane' })}
          onConnect={(c) => onConnect?.(toConnection(c))}
          onConnectEnd={(_, state) => {
            if (relinking.current) return
            if (state.isValid === false && state.fromNode && state.toNode)
              onConnect?.({
                source: state.fromNode.id,
                target: state.toNode.id,
                ...(state.fromHandle?.id ? { output: state.fromHandle.id as WorkflowBranch } : {})
              })
          }}
          isValidConnection={(c) =>
            relinkEdge
              ? !reconnectRefusal(graph, relinkEdge, c.target)
              : (isValidConnection?.(toConnection(c)) ?? false)
          }
          onReconnect={canRelink ? () => undefined : undefined}
          onReconnectStart={(_, edge) => {
            relinking.current = true
            setRelinkId(edge.id)
            onSelect({ kind: 'edge', id: edge.id })
          }}
          onReconnectEnd={(event, edge, _, state) => {
            relinking.current = false
            setRelinkId(null)
            setRelinkOver(null)
            const p = 'changedTouches' in event ? event.changedTouches[0] : event
            const target = state.toNode?.id ?? nodeAtPoint(p.clientX, p.clientY)
            if (target) onReconnect?.(edge.id, target)
          }}
          nodesDraggable={editable}
          nodesConnectable={editable && !!onConnect}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          snapToGrid
          snapGrid={[GRID, GRID]}
          minZoom={0.4}
          maxZoom={1.6}
          fitView
          fitViewOptions={FIT}
          forceColorMode={mode}
          ariaLabelConfig={ARIA_LABELS}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={GRID} size={1} />
          <Controls
            position="bottom-left"
            showZoom={false}
            showFitView={false}
            showInteractive={false}
          >
            {CONTROLS.map(({ key, icon: Icon, tip, run }) => (
              <Tooltip key={key} title={tip} placement="right">
                <ControlButton aria-label={tip} onClick={() => run(flow)}>
                  <Icon {...CONTROL_ICON} />
                </ControlButton>
              </Tooltip>
            ))}
            {!readOnly && onGraph && (
              <Tooltip title={ARRANGE[orientation].tip} placement="right">
                <ControlButton aria-label={ARRANGE[orientation].tip} onClick={arrange}>
                  <ArrangeIcon {...CONTROL_ICON} />
                </ControlButton>
              </Tooltip>
            )}
            {!readOnly && (
              <Tooltip title={locked ? 'Destravar edição' : 'Travar edição'} placement="right">
                <ControlButton
                  aria-label={locked ? 'Destravar edição' : 'Travar edição'}
                  aria-pressed={locked}
                  className={locked ? 'ct-wf-locked' : undefined}
                  onClick={() => setLocked(!locked)}
                >
                  {locked ? <Lock {...CONTROL_ICON} /> : <LockOpen {...CONTROL_ICON} />}
                </ControlButton>
              </Tooltip>
            )}
          </Controls>
          {width > 560 &&
            (typeColors ? (
              <Popover
                placement="topRight"
                trigger={['hover', 'focus']}
                title="Tipos de nó"
                content={<TypeLegend mode={mode} />}
              >
                <div
                  className="ct-wf-mini"
                  tabIndex={0}
                  role="group"
                  aria-label="Minimapa, cada nó na cor do tipo; a legenda abre ao passar o mouse ou focar. Clique para ir até o ponto"
                >
                  <MiniMap<FlowNode>
                    position="bottom-right"
                    pannable
                    zoomable
                    onClick={goToPoint}
                    nodeColor={(n) => typeColor(mode, n.data.node.type)}
                    nodeStrokeColor={(n) =>
                      n.selected ? 'var(--ant-color-text)' : 'var(--ant-color-border)'
                    }
                    nodeComponent={MiniNode}
                    style={{ width: 168, height: 104 }}
                  />
                </div>
              </Popover>
            ) : runStates ? (
              <Popover
                placement="topRight"
                trigger={['hover', 'focus']}
                title="Passos no minimapa"
                content={<RunLegend />}
              >
                <div
                  className="ct-wf-mini"
                  tabIndex={0}
                  role="group"
                  aria-label="Minimapa da execução: cheio já chegou, contorno tracejado não chegou e o anel marca o selecionado; a legenda abre ao passar o mouse ou focar. Clique para ir até o ponto"
                >
                  <MiniMap
                    position="bottom-right"
                    pannable
                    zoomable
                    onClick={goToPoint}
                    nodeComponent={RunMiniNode}
                    style={{ width: 168, height: 104 }}
                  />
                </div>
              </Popover>
            ) : (
              <MiniMap
                position="bottom-right"
                pannable
                zoomable
                onClick={goToPoint}
                ariaLabel="Minimapa: clique para ir até o ponto"
                nodeColor={(n) => miniRunColor(!!n.selected, undefined)}
                style={{ width: 168, height: 104 }}
              />
            ))}
        </ReactFlow>
        {!readOnly && emptyHint && graph.nodes.length <= 1 && (
          <div className="ct-wf-empty">
            <MousePointerClick size={16} strokeWidth={1.75} aria-hidden />
            {emptyHint}
          </div>
        )}
        {!readOnly && (
          <div className="ct-wf-tip">
            {locked
              ? 'Edição travada'
              : relinkEdge
                ? RELINK_TIP
                : 'Arraste o fundo para mover · roda do mouse para zoom'}
          </div>
        )}
        {relinkEdge && (
          <RelinkRefusal wrapper={wrapper} refusalOf={refusalOf} onOver={setRelinkOver} />
        )}
        {menuAt && menuProps && (
          <Dropdown
            open
            trigger={['contextMenu']}
            onOpenChange={(open) => !open && setMenuAt(null)}
            menu={{
              ...menuProps,
              onClick: (info) => {
                setMenuAt(null)
                menuProps.onClick?.(info)
              }
            }}
          >
            <span className="ct-wf-menu-anchor" style={{ left: menuAt.x, top: menuAt.y }} />
          </Dropdown>
        )}
      </div>
    </CanvasContext.Provider>
  )
}
