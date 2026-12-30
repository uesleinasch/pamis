import { describe, expect, it } from 'vitest'
import {
  PROJECT_TOOLS_ARG,
  TASK_TOOLS_ARG,
  recommendedToolsLine,
  recommendedToolsView,
  stepToolsPrompt
} from './recommendedToolsGuide'

const PAMIS = { kind: 'mcp', name: 'pamis', priority: 'alta', source: 'pamis' }

describe('entrada', () => {
  it('a prioridade é opcional e vale media', () => {
    expect(TASK_TOOLS_ARG.parse([{ id: 'skill:tdd' }])).toEqual([
      { id: 'skill:tdd', priority: 'media' }
    ])
  })

  it('recusa tipo, prioridade e campo do outro dono', () => {
    const refused = (
      arg: typeof TASK_TOOLS_ARG | typeof PROJECT_TOOLS_ARG,
      tool: object
    ): boolean => !arg.safeParse([tool]).success
    expect(refused(TASK_TOOLS_ARG, { id: 'tdd' })).toBe(true)
    expect(refused(TASK_TOOLS_ARG, { id: 'outro:tdd' })).toBe(true)
    expect(refused(TASK_TOOLS_ARG, { id: 'skill:tdd', priority: 'high' })).toBe(true)
    expect(refused(TASK_TOOLS_ARG, { id: 'skill:tdd', global: true })).toBe(true)
    expect(refused(PROJECT_TOOLS_ARG, { id: 'skill:tdd', off: true })).toBe(true)
  })
})

describe('saída', () => {
  it('sem recomendação, responde só o MCP pamis, sem instrução', () => {
    expect(recommendedToolsView({})).toEqual({ tools: [PAMIS] })
    expect(JSON.stringify({ recommended_tools: recommendedToolsView({}) }).length).toBeLessThan(120)
  })

  it('traz as ligadas em ordem, com origem e instrução', () => {
    const view = recommendedToolsView({
      recommended_tools: JSON.stringify([
        { id: 'skill:fora', priority: 'alta', off: true },
        { id: 'agent:revisor', priority: 'baixa' }
      ]),
      project_recommended_tools: JSON.stringify([
        { id: 'plugin:base', priority: 'media', global: true },
        { id: 'skill:do-projeto', priority: 'alta' }
      ])
    })
    expect(view.tools).toEqual([
      PAMIS,
      { kind: 'plugin', name: 'base', priority: 'media', source: 'global' },
      { kind: 'agent', name: 'revisor', priority: 'baixa', source: 'own' }
    ])
    expect(view.instruction).toContain('avise o usuário')
  })

  it('o MCP pamis aparece mesmo com o banco dizendo outra coisa', () => {
    const recommended_tools = JSON.stringify([{ id: 'mcp:pamis', priority: 'baixa', off: true }])
    expect(recommendedToolsView({ recommended_tools }).tools).toEqual([PAMIS])
  })

  it('nome com caractere de controle vira uma linha só no texto do passo', () => {
    const recommended_tools = JSON.stringify([
      { id: 'skill:a\u001b[31m\tb\u0085c', priority: 'alta' }
    ])
    expect(recommendedToolsLine({ recommended_tools })).toBe(
      'mcp:pamis (alta), skill:a [31m b c (alta)'
    )
    expect(stepToolsPrompt({ recommended_tools })).not.toContain('\n')
  })
})
