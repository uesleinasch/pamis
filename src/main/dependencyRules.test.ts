import { describe, expect, it } from 'vitest'
import { dependencyRefusal } from './dependencyRules'

function graph(edges: Record<number, number[]>): (id: number) => number[] {
  return (id) => edges[id] ?? []
}

describe('dependencyRefusal', () => {
  it('recusa a tarefa depender dela mesma', () => {
    expect(dependencyRefusal(graph({}), 1, 1)).toMatch(/dela mesma/)
  })

  it('recusa ciclo direto', () => {
    expect(dependencyRefusal(graph({ 2: [1] }), 1, 2)).toMatch(/ciclo/)
  })

  it('recusa ciclo de três', () => {
    expect(dependencyRefusal(graph({ 2: [3], 3: [1] }), 1, 2)).toMatch(/ciclo/)
  })

  it('aceita dependência sem ciclo, mesmo com caminhos que se cruzam', () => {
    expect(dependencyRefusal(graph({ 2: [3, 4], 3: [4], 4: [5] }), 1, 2)).toBeNull()
  })
})
