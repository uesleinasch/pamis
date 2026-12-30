import { describe, expect, it } from 'vitest'
import type { RecommendedTool, RecommendedToolsOwner } from '@shared/recommendedTools'
import { appendTools, editableTools, patchTaskTool, patchTool, removeTaskTool } from './toolList'

const tdd: RecommendedTool = { id: 'skill:tdd', priority: 'alta' }
const review: RecommendedTool = { id: 'agent:review', priority: 'media' }
const graph: RecommendedTool = { id: 'skill:graph', priority: 'baixa', global: true }

const owner = (lists: {
  own?: RecommendedTool[]
  parent?: RecommendedTool[]
  project?: RecommendedTool[]
}): RecommendedToolsOwner => ({
  recommended_tools: lists.own && JSON.stringify(lists.own),
  parent_recommended_tools: lists.parent && JSON.stringify(lists.parent),
  project_recommended_tools: lists.project && JSON.stringify(lists.project)
})

describe('lista da tarefa', () => {
  it('mexer numa herdada cria a lista própria com as demais, sem as globais', () => {
    const inherits = owner({ project: [graph, tdd, review] })
    expect(patchTaskTool(inherits, tdd.id, { off: true })).toEqual([{ ...tdd, off: true }, review])
    expect(patchTaskTool(inherits, review.id, { priority: 'baixa' })).toEqual([
      tdd,
      { ...review, priority: 'baixa' }
    ])
    expect(removeTaskTool(inherits, tdd.id)).toEqual([review])
  })

  it('herda da tarefa pai o que veio desligado, e a subtarefa pode ligar', () => {
    const inherits = owner({ parent: [{ ...tdd, off: true }, review], project: [graph] })
    expect(patchTaskTool(inherits, review.id, { priority: 'alta' })).toEqual([
      { ...tdd, off: true },
      { ...review, priority: 'alta' }
    ])
    expect(patchTaskTool(inherits, tdd.id, { off: false })[0].off).toBe(false)
  })

  it('remover a última própria volta a herdar; remover a única herdada só a desliga', () => {
    expect(removeTaskTool(owner({ own: [tdd], project: [review] }), tdd.id)).toBeNull()
    expect(removeTaskTool(owner({ project: [graph, tdd] }), tdd.id)).toEqual([
      { ...tdd, off: true }
    ])
  })

  it('a própria escondida por uma global continua gravada, mas não conta como última', () => {
    const hidden = { id: graph.id, priority: 'alta' } as const
    const own = owner({ own: [hidden, tdd, review], project: [graph] })
    expect(editableTools(own).map(({ id }) => id)).toEqual([tdd.id, review.id])
    expect(removeTaskTool(own, tdd.id)).toEqual([hidden, review])
    expect(removeTaskTool(owner({ own: [hidden, tdd], project: [graph] }), tdd.id)).toBeNull()
  })
})

it('adicionar soma à lista própria, começa do zero sem ela e não repete', () => {
  expect(appendTools([tdd], [review, { ...tdd, priority: 'baixa' }])).toEqual([tdd, review])
  expect(appendTools(null, [review])).toEqual([review])
})

it('liga global e muda a prioridade no projeto sem tocar nas outras', () => {
  expect(patchTool([tdd, review], tdd.id, { global: true })).toEqual([
    { ...tdd, global: true },
    review
  ])
})
