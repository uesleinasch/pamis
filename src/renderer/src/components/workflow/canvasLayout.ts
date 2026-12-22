import dagre from '@dagrejs/dagre'

export type LayoutDirection = 'horizontal' | 'vertical'

export interface LayoutBox {
  id: string
  width: number
  height: number
}

export interface LayoutLink {
  source: string
  target: string
}

const RANK_GAP = 64
const NODE_GAP = 48

export function layoutPositions(
  boxes: readonly LayoutBox[],
  links: readonly LayoutLink[],
  direction: LayoutDirection,
  grid: number
): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph()
  g.setGraph({
    rankdir: direction === 'horizontal' ? 'LR' : 'TB',
    ranksep: RANK_GAP,
    nodesep: NODE_GAP
  })
  g.setDefaultEdgeLabel(() => ({}))
  for (const b of boxes) g.setNode(b.id, { width: b.width, height: b.height })
  for (const l of links)
    if (g.hasNode(l.source) && g.hasNode(l.target)) g.setEdge(l.source, l.target)
  dagre.layout(g)
  const snap = (v: number): number => Math.round(v / grid) * grid
  return new Map(
    boxes.map((b) => {
      const p = g.node(b.id)
      return [b.id, { x: snap(p.x - b.width / 2), y: snap(p.y - b.height / 2) }]
    })
  )
}
