import type { GraphLevel, ScreenEdge, ScreenNode } from './graphModel'

export interface Point {
  x: number
  y: number
}

export interface Box extends Point {
  width: number
  height: number
}

const CELL = { width: 136, height: 84 }
const STEPS = 260
/** Pares calculados por moldura: acima disso as voltas diminuem para a janela não travar. */
const PAIR_BUDGET = 12_000_000

export function boxOf(points: Point[]): Box {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const x = Math.min(...xs) - 82
  const y = Math.min(...ys) - 62
  return { x, y, width: Math.max(...xs) + 82 - x, height: Math.max(...ys) + 72 - y }
}

function force(ids: string[], edges: ScreenEdge[], gap: number): Map<string, Point> {
  const count = ids.length
  const x = new Float64Array(count)
  const y = new Float64Array(count)
  const fx = new Float64Array(count)
  const fy = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    const radius = gap * 0.55 * Math.sqrt(i)
    x[i] = Math.cos(i * 2.4) * radius
    y[i] = Math.sin(i * 2.4) * radius
  }
  const index = new Map(ids.map((id, i) => [id, i]))
  const inside = edges.flatMap(({ from, to }) => {
    const a = index.get(from)
    const b = index.get(to)
    return a === undefined || b === undefined ? [] : [[a, b]]
  })
  const pairs = Math.max(1, (count * (count - 1)) / 2)
  const steps = Math.max(40, Math.min(STEPS, Math.floor(PAIR_BUDGET / pairs)))
  const push = gap * gap * 8.8
  for (let step = 0; step < steps; step++) {
    const reach = 26 * (1 - step / steps) + 1
    for (let i = 0; i < count; i++) {
      fx[i] = -x[i] * 0.02
      fy[i] = -y[i] * 0.03
    }
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = x[i] - x[j] || 0.1
        const dy = (y[i] - y[j]) * 1.25 || 0.1
        const square = dx * dx + dy * dy
        const k = push / (square * Math.sqrt(square))
        fx[i] += dx * k
        fy[i] += dy * k
        fx[j] -= dx * k
        fy[j] -= dy * k
      }
    }
    for (const [a, b] of inside) {
      const dx = x[b] - x[a]
      const dy = y[b] - y[a]
      const distance = Math.hypot(dx, dy) || 1
      const k = ((distance - gap) * 0.045) / distance
      fx[a] += dx * k
      fy[a] += dy * k
      fx[b] -= dx * k
      fy[b] -= dy * k
    }
    for (let i = 0; i < count; i++) {
      const size = Math.hypot(fx[i], fy[i]) || 1
      const scale = Math.min(size, reach) / size
      x[i] += fx[i] * scale
      y[i] += fy[i] * scale
    }
  }
  for (let pass = 0, moved = true; moved && pass < 60; pass++) {
    moved = false
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const dx = x[i] - x[j]
        const dy = y[i] - y[j]
        const overX = CELL.width - Math.abs(dx)
        const overY = CELL.height - Math.abs(dy)
        if (overX <= 0.01 || overY <= 0.01) continue
        moved = true
        if (overX < overY) {
          const shift = (overX / 2) * (dx < 0 ? -1 : 1)
          x[i] += shift
          x[j] -= shift
        } else {
          const shift = (overY / 2) * (dy < 0 ? -1 : 1)
          y[i] += shift
          y[j] -= shift
        }
      }
    }
  }
  return new Map(ids.map((id, i) => [id, { x: x[i], y: y[i] }]))
}

/** Moldura do nó; `0` é Fora de um projeto. */
export const regionOf = (node: ScreenNode): number =>
  node.kind === 'projeto' ? 0 : (node.project_id ?? 0)

/** A mesma entrada dá sempre as mesmas posições (centro de cada nó). */
export function layoutGraph(
  nodes: ScreenNode[],
  edges: ScreenEdge[],
  level: GraphLevel
): Map<string, Point> {
  if (level === 'projetos')
    return force(
      nodes.map(({ id }) => id),
      edges,
      230
    )
  const groups = [...Map.groupBy(nodes, regionOf)]
    .map(([key, members]) => {
      const points = force(
        members.map(({ id }) => id),
        edges,
        120
      )
      const box = boxOf([...points.values()])
      return { key, points, box, width: Math.max(200, box.width) }
    })
    .sort((a, b) => b.width * b.box.height - a.width * a.box.height || a.key - b.key)
  const area = groups.reduce((sum, { width, box }) => sum + width * box.height, 0)
  const limit = Math.max(groups[0]?.width ?? 0, Math.sqrt(area) * 1.5)
  const placed = new Map<string, Point>()
  let x = 0
  let y = 0
  let row = 0
  for (const { points, box, width } of groups) {
    if (x > 0 && x + width > limit) {
      x = 0
      y += row + 56
      row = 0
    }
    for (const [id, point] of points)
      placed.set(id, { x: point.x - box.x + x, y: point.y - box.y + y })
    x += width + 56
    row = Math.max(row, box.height)
  }
  return placed
}
