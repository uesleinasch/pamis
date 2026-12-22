import { describe, expect, it } from 'vitest'
import type { Agent, AgentUsage, ClaudeItem } from '@shared/types'
import {
  catalogRoute,
  catalogTabRoute,
  catalogRows,
  claudeAgentOptions,
  filterCatalog,
  skillUsers,
  unstoredClaudeAgents,
  usagePlaces,
  usageSummary
} from './catalog'

function agent(over: Partial<Agent>): Agent {
  return {
    id: 1,
    team_id: null,
    name: 'Executor',
    description: '',
    instructions: '',
    model: null,
    allowed_tools: [],
    source: 'local',
    external_name: null,
    skill_ids: [],
    created_at: '',
    updated_at: '',
    ...over
  }
}

function found(name: string, project: string | null = null): ClaudeItem {
  return {
    name,
    description: `d ${name}`,
    model: 'opus',
    source: project ? 'projeto' : 'usuario',
    plugin: null,
    project,
    path: `/h/${name}.md`
  }
}

describe('catalogRows', () => {
  it('junta os do banco com os descobertos, sem repetir o que já foi guardado, em ordem de nome', () => {
    const rows = catalogRows(
      [
        agent({ id: 1, name: 'Revisor' }),
        agent({ id: 2, name: 'code-reviewer', source: 'claude', external_name: 'code-reviewer' })
      ],
      [found('code-reviewer', 'Loja'), found('arquiteto')]
    )
    expect(rows.map((r) => [r.key, r.id, r.source, r.path, r.project])).toEqual([
      ['claude-arquiteto', null, 'claude', '/h/arquiteto.md', null],
      ['db-2', 2, 'claude', '/h/code-reviewer.md', 'Loja'],
      ['db-1', 1, 'local', null, null]
    ])
    expect(rows[0].model).toBe('opus')
  })
})

describe('catalogRoute', () => {
  it('id do banco ou nome do Claude Code', () => {
    expect(catalogRoute('agents', { id: 4, name: 'x' })).toBe('/catalog/agents/4')
    expect(catalogRoute('skills', { id: null, name: 'p:a b' })).toBe(
      '/catalog/skills/claude?name=p%3Aa%20b'
    )
    expect(catalogTabRoute('skills')).toBe('/catalog?tab=skills')
  })
})

describe('filterCatalog', () => {
  const rows = catalogRows(
    [agent({ id: 1, name: 'Revisor', team_id: 3 }), agent({ id: 2, name: 'Executor' })],
    [found('arquiteto')]
  )
  it('time, origem e busca', () => {
    const names = (f: Parameters<typeof filterCatalog>[1]): string[] =>
      filterCatalog(rows, f).map((r) => r.name)
    expect(names({ team: 'global', source: 'all', search: '' })).toEqual(['arquiteto', 'Executor'])
    expect(names({ team: 3, source: 'local', search: '' })).toEqual(['Executor', 'Revisor'])
    expect(names({ team: 'all', source: 'claude', search: '' })).toEqual(['arquiteto'])
    expect(names({ team: 'all', source: 'all', search: 'REV' })).toEqual(['Revisor'])
  })
})

describe('uso', () => {
  const usage: AgentUsage = {
    agent_id: 1,
    workflows: [
      { workflow_id: 1, workflow_name: 'Deploy' },
      { workflow_id: 2, workflow_name: 'Revisão' }
    ],
    members: [
      {
        member_id: 1,
        role: 'Executor',
        team_id: 1,
        team_name: 'Core',
        support: false,
        when_to_use: ''
      }
    ]
  }
  it('resume e lista onde o agente é usado', () => {
    expect(usageSummary(usage)).toBe('2 workflows · 1 cargo')
    expect(usageSummary(undefined)).toBeNull()
    expect(usageSummary({ ...usage, workflows: [] })).toBe('1 cargo')
    expect(usagePlaces(usage)).toEqual(['Deploy', 'Revisão', 'Executor (Core)'])
  })
  it('conta e nomeia o uso como apoio', () => {
    const support = {
      ...usage,
      workflows: [],
      members: [
        ...usage.members,
        { ...usage.members[0], member_id: 2, role: 'Dev', support: true, when_to_use: 'revisar' }
      ]
    }
    expect(usageSummary(support)).toBe('1 cargo · 1 apoio')
    expect(usagePlaces(support)).toEqual(['Executor (Core)', 'apoio de Dev (Core)'])
  })
  it('agentes que usam a skill', () => {
    const agents = [agent({ id: 1, skill_ids: [5] }), agent({ id: 2, skill_ids: [6] })]
    expect(skillUsers(5, agents).map((a) => a.id)).toEqual([1])
  })
})

describe('unstoredClaudeAgents', () => {
  it('só os descobertos que ainda não viraram agente guardado', () => {
    const agents = [
      agent({ id: 1, source: 'claude', external_name: 'revisor' }),
      agent({ id: 2, name: 'auditor' })
    ]
    const names = unstoredClaudeAgents(agents, [found('revisor'), found('auditor'), found('x')])
    expect(names.map((i) => i.name)).toEqual(['auditor', 'x'])
  })
})

describe('claudeAgentOptions', () => {
  it('guardados por id e descobertos por nome, em ordem de nome', () => {
    const stored = [agent({ id: 3, name: 'Revisor', source: 'claude', external_name: 'Revisor' })]
    expect(claudeAgentOptions(stored, [found('auditor'), found('zeta')])).toEqual([
      { value: 'claude:auditor', label: 'auditor' },
      { value: 3, label: 'Revisor' },
      { value: 'claude:zeta', label: 'zeta' }
    ])
  })
})
