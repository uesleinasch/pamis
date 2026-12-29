import { describe, expect, it } from 'vitest'
import { dependencyRefusal } from './dependencyRules'

function graph(edges: Record<number, number[]>): (id: number) => number[] {
  return (id) => edges[id] ?? []
}

const noParent = (): null => null

function parents(map: Record<number, number>): (id: number) => number | null {
  return (id) => map[id] ?? null
}

describe('dependencyRefusal', () => {
  it('recusa a tarefa depender dela mesma', () => {
    expect(dependencyRefusal(graph({}), noParent, 1, 1)).toMatch(/dela mesma/)
  })

  it('recusa ciclo direto', () => {
    expect(dependencyRefusal(graph({ 2: [1] }), noParent, 1, 2)).toMatch(/ciclo/)
  })

  it('recusa ciclo de três', () => {
    expect(dependencyRefusal(graph({ 2: [3], 3: [1] }), noParent, 1, 2)).toMatch(/ciclo/)
  })

  it('aceita dependência sem ciclo, mesmo com caminhos que se cruzam', () => {
    expect(dependencyRefusal(graph({ 2: [3, 4], 3: [4], 4: [5] }), noParent, 1, 2)).toBeNull()
  })

  it('recusa o pai depender da subtarefa e a subtarefa depender do pai', () => {
    const parentOf = parents({ 2: 1 })
    expect(dependencyRefusal(graph({}), parentOf, 1, 2)).toMatch(/pai e subtarefa/)
    expect(dependencyRefusal(graph({}), parentOf, 2, 1)).toMatch(/pai e subtarefa/)
  })

  it('recusa dependência com a neta de dados antigos, nos dois sentidos', () => {
    const parentOf = parents({ 2: 1, 3: 2 })
    expect(dependencyRefusal(graph({}), parentOf, 1, 3)).toMatch(/pai e subtarefa/)
    expect(dependencyRefusal(graph({}), parentOf, 3, 1)).toMatch(/pai e subtarefa/)
  })

  it('aceita dependência entre subtarefas irmãs', () => {
    expect(dependencyRefusal(graph({}), parents({ 2: 1, 3: 1 }), 2, 3)).toBeNull()
  })

  it('não entra em laço com pai que aponta para si mesmo', () => {
    expect(dependencyRefusal(graph({}), parents({ 2: 2 }), 1, 2)).toBeNull()
  })
})
