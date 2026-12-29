import { describe, expect, it } from 'vitest'
import type { Project } from '@shared/types'
import { capList } from './listCap'
import { structureReply, type StructureLists } from './structureView'

const project = (id: number, extra: Partial<Project> = {}): Project => ({
  id,
  name: `Projeto ${id}`,
  status: 'active',
  color: '#fff',
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
  ...extra
})
const lists = (projects: Project[]): StructureLists => ({
  projects,
  contexts: [],
  tags: [{ id: 1, name: 'mcp', color: '#000', created_at: 'x', task_count: 3, open_count: 0 }],
  areas: [],
  goals: []
})

describe('structureReply', () => {
  it('tira vazios, datas e cores e corta o texto longo', () => {
    const reply = structureReply(
      lists([project(1, { description: 'd'.repeat(300), outcome: '', goal_id: null })])
    )
    expect(reply).toEqual({
      projects: [
        { id: 1, name: 'Projeto 1', status: 'active', description: `${'d'.repeat(160)}…` }
      ],
      contexts: [],
      tags: [{ id: 1, name: 'mcp', task_count: 3, open_count: 0 }],
      areas: [],
      goals: []
    })
  })

  it('projeto encerrado vem só com id, nome e status', () => {
    const reply = structureReply(
      lists([project(1, { status: 'done', description: 'x' }), project(2, { status: 'someday' })])
    )
    expect(reply.projects).toEqual([
      { id: 1, name: 'Projeto 1', status: 'done' },
      { id: 2, name: 'Projeto 2', status: 'someday' }
    ])
  })

  it('no teto, diz quantos vieram, o total e como ver o resto', () => {
    const all = Array.from({ length: 50 }, (_, index) => project(index + 1))
    const reply = structureReply(lists(all), 1000)
    const shown = (reply.projects as unknown[]).length
    expect(shown).toBeGreaterThan(0)
    expect(shown).toBeLessThan(50)
    expect(reply.hint).toBe(
      `Lista cortada pelo tamanho (projects: ${shown} de 50). detail=full traz tudo.`
    )
    expect(structureReply(lists(all))).not.toHaveProperty('hint')
  })
})

describe('capList', () => {
  it('devolve o que cabe, na ordem, e sempre ao menos um item', () => {
    expect(capList(['aaaa', 'bbbb', 'cccc'], 14)).toEqual(['aaaa', 'bbbb'])
    expect(capList(['a'.repeat(50), 'b'], 10)).toEqual(['a'.repeat(50)])
    expect(capList([1, 2, 3])).toEqual([1, 2, 3])
    expect(capList([], 10)).toEqual([])
  })
})
