import { describe, expect, it } from 'vitest'
import type { ClaudeItem } from './types'
import { claudeAgentRefusal, claudeProjectDir, projectAgentNotice } from './claudeAgents'

const item = (over: Partial<ClaudeItem>): ClaudeItem => ({
  name: 'revisor',
  description: '',
  model: null,
  source: 'usuario',
  plugin: null,
  project: null,
  path: '/home/u/.claude/agents/revisor.md',
  ...over
})

const ofProject = item({
  name: 'design-reviewer',
  source: 'projeto',
  project: 'CrafyTask',
  path: '/code/crafytask/.claude/agents/design-reviewer.md'
})
const claude = (name: string): { source: 'claude'; external_name: string } => ({
  source: 'claude' as const,
  external_name: name
})

describe('claudeProjectDir', () => {
  it('pasta do projeto só para agente de projeto', () => {
    expect(claudeProjectDir(ofProject)).toBe('/code/crafytask')
    expect(claudeProjectDir(item({}))).toBeNull()
  })
})

describe('projectAgentNotice', () => {
  it('avisa só para agente de projeto', () => {
    expect(projectAgentNotice(claude('design-reviewer'), [ofProject])).toMatch(/projeto CrafyTask/)
    expect(projectAgentNotice(claude('revisor'), [item({})])).toBeNull()
    expect(projectAgentNotice({ source: 'local', external_name: null }, [ofProject])).toBeNull()
  })
})

describe('claudeAgentRefusal', () => {
  it('agente do CrafyTask nunca é recusado', () => {
    expect(claudeAgentRefusal({ source: 'local', external_name: null }, [], '/x')).toBeNull()
  })

  it('agente do usuário ou de plugin roda em qualquer pasta', () => {
    expect(claudeAgentRefusal(claude('revisor'), [item({})], '/qualquer')).toBeNull()
    const plugin = item({ name: 'p:a', source: 'plugin', plugin: 'p', path: '/pl/agents/a.md' })
    expect(claudeAgentRefusal(claude('p:a'), [plugin], '/qualquer')).toBeNull()
  })

  it('recusa o agente que sumiu do Claude Code', () => {
    expect(claudeAgentRefusal(claude('sumiu'), [item({})], '/x')).toMatch(/sumiu não está mais/)
  })

  it('agente de projeto roda na pasta dele ou abaixo', () => {
    expect(claudeAgentRefusal(claude('design-reviewer'), [ofProject], '/code/crafytask')).toBeNull()
    expect(
      claudeAgentRefusal(claude('design-reviewer'), [ofProject], '/code/crafytask/src/')
    ).toBeNull()
  })

  it('agente de projeto fora da pasta é recusado, sem confundir prefixo', () => {
    expect(claudeAgentRefusal(claude('design-reviewer'), [ofProject], '/home/u')).toMatch(
      /só existe em \/code\/crafytask, mas esta execução roda em \/home\/u\./
    )
    expect(
      claudeAgentRefusal(claude('design-reviewer'), [ofProject], '/code/crafytask-old')
    ).not.toBeNull()
  })
})
