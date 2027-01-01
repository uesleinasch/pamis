import { describe, expect, it } from 'vitest'
import {
  MAX_RECOMMENDED_TOOLS,
  PAMIS_TOOLS,
  parseRecommendedTools,
  resolveRecommendedTools,
  serializeRecommendedTools,
  splitToolId,
  toolsForAgent,
  type RecommendedTool
} from './recommendedTools'

const json = (...tools: RecommendedTool[]): string => JSON.stringify(tools)
const ids = (tools: { id: string }[]): string[] => tools.map((tool) => tool.id)
const saved = (raw: string | null): unknown => (raw === null ? null : JSON.parse(raw))

const project = json(
  { id: 'plugin:ponytail', priority: 'baixa' },
  { id: 'skill:graphify', priority: 'media', global: true },
  { id: 'agent:design-reviewer', priority: 'alta' }
)
const pamis = {
  id: 'mcp:pamis',
  priority: 'alta',
  source: 'pamis',
  enabled: true,
  locked: true
}

describe('resolveRecommendedTools', () => {
  it('traz os recursos da Pamis mesmo sem nenhuma lista', () => {
    expect(resolveRecommendedTools({})).toEqual([pamis])
  })

  it('sem lista própria nem do pai, usa a do projeto, por prioridade', () => {
    expect(resolveRecommendedTools({ project_recommended_tools: project })).toEqual([
      pamis,
      {
        id: 'agent:design-reviewer',
        priority: 'alta',
        source: 'project',
        enabled: true,
        locked: false
      },
      { id: 'skill:graphify', priority: 'media', source: 'global', enabled: true, locked: true },
      { id: 'plugin:ponytail', priority: 'baixa', source: 'project', enabled: true, locked: false }
    ])
  })

  it('a subtarefa herda da tarefa pai antes do projeto e mantém a global', () => {
    const tools = resolveRecommendedTools({
      parent_recommended_tools: json({ id: 'skill:tdd', priority: 'alta' }),
      project_recommended_tools: project
    })
    expect(tools.map((tool) => [tool.id, tool.source])).toEqual([
      ['mcp:pamis', 'pamis'],
      ['skill:tdd', 'parent'],
      ['skill:graphify', 'global']
    ])
  })

  it('a lista própria substitui a do pai e as não globais do projeto', () => {
    const tools = resolveRecommendedTools({
      recommended_tools: json({ id: 'skill:impeccable', priority: 'media' }),
      parent_recommended_tools: json({ id: 'skill:tdd', priority: 'alta' }),
      project_recommended_tools: project
    })
    expect(tools.map((tool) => [tool.id, tool.source])).toEqual([
      ['mcp:pamis', 'pamis'],
      ['skill:graphify', 'global'],
      ['skill:impeccable', 'own']
    ])
  })

  it('a global vence a mesma ferramenta na tarefa, com a prioridade do projeto', () => {
    const tools = resolveRecommendedTools({
      recommended_tools: json({ id: 'skill:graphify', priority: 'alta', off: true }),
      project_recommended_tools: project
    })
    expect(tools).toEqual([
      pamis,
      { id: 'skill:graphify', priority: 'media', source: 'global', enabled: true, locked: true }
    ])
  })

  it('desligada na tarefa pai chega desligada na subtarefa, que pode ligar', () => {
    const parent = json({ id: 'skill:tdd', priority: 'alta', off: true })
    expect(resolveRecommendedTools({ parent_recommended_tools: parent })[1]).toMatchObject({
      source: 'parent',
      enabled: false,
      locked: false
    })
    expect(
      resolveRecommendedTools({
        recommended_tools: json({ id: 'skill:tdd', priority: 'alta' }),
        parent_recommended_tools: parent
      })[1]
    ).toMatchObject({ source: 'own', enabled: true })
  })

  it('ignora recurso da Pamis gravado à mão no banco', () => {
    expect(
      resolveRecommendedTools({
        recommended_tools: json({ id: 'mcp:pamis', priority: 'baixa', off: true }),
        project_recommended_tools: json({ id: 'mcp:pamis', priority: 'baixa', global: true })
      })
    ).toEqual([pamis])
  })
})

it('toolsForAgent deixa de fora a desligada e mantém a Pamis com todas desligadas', () => {
  const owner = {
    recommended_tools: json(
      { id: 'skill:tdd', priority: 'alta', off: true },
      { id: 'skill:impeccable', priority: 'baixa' }
    )
  }
  expect(ids(toolsForAgent(owner))).toEqual(['mcp:pamis', 'skill:impeccable'])
  expect(
    ids(
      toolsForAgent({ recommended_tools: json({ id: 'skill:tdd', priority: 'alta', off: true }) })
    )
  ).toEqual(['mcp:pamis'])
})

describe('serializeRecommendedTools', () => {
  it('descarta recurso da Pamis desligado, repriorizado ou ausente, sem erro', () => {
    const changed: RecommendedTool[] = PAMIS_TOOLS.map((tool) => ({
      ...tool,
      priority: 'baixa',
      off: true
    }))
    expect(serializeRecommendedTools(changed, 'task')).toBeNull()
    const raw = serializeRecommendedTools(
      [...changed, { id: 'skill:tdd', priority: 'alta' }],
      'task'
    )
    expect(saved(raw)).toEqual([{ id: 'skill:tdd', priority: 'alta' }])
    expect(resolveRecommendedTools({ recommended_tools: raw })[0]).toEqual(pamis)
  })

  it('lista vazia e nulo gravam nulo; toda desligada é gravada', () => {
    expect(serializeRecommendedTools([], 'task')).toBeNull()
    expect(serializeRecommendedTools(null, 'project')).toBeNull()
    const off: RecommendedTool[] = [{ id: 'skill:tdd', priority: 'alta', off: true }]
    expect(saved(serializeRecommendedTools(off, 'task'))).toEqual(off)
  })

  it('guarda só a marca do dono: global no projeto, off na tarefa', () => {
    const tool: RecommendedTool = { id: 'skill:tdd', priority: 'alta', global: true, off: true }
    expect(saved(serializeRecommendedTools([tool], 'project'))).toEqual([
      { id: 'skill:tdd', priority: 'alta', global: true }
    ])
    expect(saved(serializeRecommendedTools([tool], 'task'))).toEqual([
      { id: 'skill:tdd', priority: 'alta', off: true }
    ])
  })

  it('fica com o primeiro de cada id', () => {
    const raw = serializeRecommendedTools(
      [
        { id: 'skill:tdd', priority: 'alta' },
        { id: 'skill:tdd', priority: 'baixa' }
      ],
      'task'
    )
    expect(saved(raw)).toEqual([{ id: 'skill:tdd', priority: 'alta' }])
  })

  it.each([
    [{ id: 'tema:escuro', priority: 'alta' }],
    [{ id: 'skill:', priority: 'alta' }],
    [{ id: 'skill:a\nb', priority: 'alta' }],
    [{ id: 'skill:tdd', priority: 'urgente' }]
  ])('recusa %j', (tool) => {
    expect(() => serializeRecommendedTools([tool as RecommendedTool], 'task')).toThrow(
      'Ferramenta recomendada inválida'
    )
  })

  it('recusa lista acima do limite', () => {
    const tools = Array.from({ length: MAX_RECOMMENDED_TOOLS + 1 }, (_, i) => ({
      id: `skill:s${i}`,
      priority: 'alta' as const
    }))
    expect(() => serializeRecommendedTools(tools, 'task')).toThrow(String(MAX_RECOMMENDED_TOOLS))
  })
})

it.each([undefined, null, '', '{', '{}', 'null', '[]', '[null, 3, {"id":"x"}]'])(
  'lê %j como ausente',
  (raw) => {
    expect(parseRecommendedTools(raw)).toEqual([])
  }
)

it('separa o tipo do nome, que pode ter dois-pontos', () => {
  expect(splitToolId('skill:mattpocock-skills:tdd')).toEqual({
    kind: 'skill',
    name: 'mattpocock-skills:tdd'
  })
})
