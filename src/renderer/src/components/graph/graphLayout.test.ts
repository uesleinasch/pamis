import { expect, it } from 'vitest'
import type { GraphViewNode } from '@shared/graphView'
import { boxOf, layoutGraph } from './graphLayout'
import type { ScreenEdge } from './graphModel'

const nodes = Array.from(
  { length: 40 },
  (_, i): GraphViewNode => ({
    id: `t${i}`,
    kind: 'tarefa',
    ref: i,
    name: `T${i}`,
    project_id: i < 25 ? 1 : i < 35 ? 2 : null,
    updated_at: ''
  })
)
const edges = nodes.slice(1).map(
  ({ id }, i): ScreenEdge => ({
    id: `e${i}`,
    from: id,
    to: `t${i >> 1}`,
    kind: 'pai'
  })
)

it('a mesma entrada dá as mesmas posições', () => {
  expect(layoutGraph(structuredClone(nodes), edges, 'tarefas')).toEqual(
    layoutGraph(nodes, edges, 'tarefas')
  )
})

it('nós do mesmo projeto não se cobrem e as molduras não se cruzam', () => {
  const at = layoutGraph(nodes, edges, 'tarefas')
  const groups = [nodes.slice(0, 25), nodes.slice(25, 35), nodes.slice(35)].map((members) =>
    members.map(({ id }) => at.get(id)!)
  )
  for (const points of groups) {
    for (const [i, a] of points.entries()) {
      for (const b of points.slice(i + 1))
        expect(Math.abs(a.x - b.x) > 100 || Math.abs(a.y - b.y) > 60).toBe(true)
    }
  }
  const boxes = groups.map(boxOf)
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1))
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y
      ).toBe(true)
  }
})

it('um nó só e nenhum nó', () => {
  expect(layoutGraph(nodes.slice(0, 1), [], 'projetos').size).toBe(1)
  expect(layoutGraph([], [], 'tarefas').size).toBe(0)
})
