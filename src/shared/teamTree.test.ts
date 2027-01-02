import { describe, expect, it } from 'vitest'
import {
  canDelegateTo,
  checkMemberRemoval,
  checkOrg,
  checkReportsTo,
  checkSupportAgents,
  directReports,
  memberDepth,
  DELEGATION_RULE_INSTRUCTION,
  LEAD_CHECK_INSTRUCTION,
  LONG_STEP_INSTRUCTION,
  memberIdentity,
  TOOLSET_INSTRUCTION,
  HELPER_AGENTS_INSTRUCTION,
  newMemberPosition,
  normalizeWhenToUse,
  teamLeader,
  teamLeaders,
  type OrgMember
} from './teamTree'

// 1 (líder) → 2 → 3; 1 → 4. Time 2: 10 (líder).
const members: OrgMember[] = [
  { id: 1, team_id: 1, reports_to_member_id: null },
  { id: 2, team_id: 1, reports_to_member_id: 1 },
  { id: 3, team_id: 1, reports_to_member_id: 2 },
  { id: 4, team_id: 1, reports_to_member_id: 1 },
  { id: 10, team_id: 2, reports_to_member_id: null }
]

describe('teamTree', () => {
  it('acha líder, subordinados diretos e profundidade', () => {
    expect(teamLeader(members, 1)?.id).toBe(1)
    expect(teamLeader(members, 3)).toBeUndefined()
    expect(directReports(members, 1).map((m) => m.id)).toEqual([2, 4])
    expect(memberDepth(members, 1)).toBe(0)
    expect(memberDepth(members, 3)).toBe(2)
  })

  it('delega só para subordinado direto', () => {
    expect(canDelegateTo(members, 1, 2)).toBe(true)
    expect(canDelegateTo(members, 1, 3)).toBe(false)
    expect(canDelegateTo(members, 2, 1)).toBe(false)
  })

  it('aceita membro sem chefe: ele vira líder do próprio ramo', () => {
    expect(checkReportsTo(members, { id: null, team_id: 1 }, null)).toBeNull()
    expect(checkReportsTo(members, { id: 4, team_id: 1 }, null)).toBeNull()
    expect(checkReportsTo(members, { id: 1, team_id: 1 }, null)).toBeNull()
    expect(checkReportsTo(members, { id: null, team_id: 3 }, null)).toBeNull()
  })

  it('recusa ciclo e chefe de si mesmo', () => {
    expect(checkReportsTo(members, { id: 1, team_id: 1 }, 3)).toMatch(/ciclo/)
    expect(checkReportsTo(members, { id: 2, team_id: 1 }, 2)).toMatch(/ciclo/)
    expect(checkReportsTo(members, { id: 4, team_id: 1 }, 3)).toBeNull()
  })

  it('recusa chefe de outro time ou inexistente', () => {
    expect(checkReportsTo(members, { id: null, team_id: 1 }, 10)).toMatch(/mesmo time/)
    expect(checkReportsTo(members, { id: null, team_id: 1 }, 99)).toMatch(/não encontrado/)
  })

  it('recusa apagar líder com subordinados; os outros saem', () => {
    expect(checkMemberRemoval(members, 1)).toMatch(/líder/)
    expect(checkMemberRemoval(members, 2)).toBeNull()
    expect(checkMemberRemoval(members, 10)).toBeNull()
    expect(checkMemberRemoval(members, 99)).toMatch(/não encontrado/)
  })
})

describe('checkOrg', () => {
  const team1 = members.filter((m) => m.team_id === 1)
  const m = (id: number, boss: number | null): OrgMember => ({
    id,
    team_id: 1,
    reports_to_member_id: boss
  })

  it('aceita a árvore válida e o time vazio', () => {
    expect(checkOrg(team1)).toBeNull()
    expect(checkOrg([])).toBeNull()
  })

  it('aceita dois sem chefe: cada um lidera o seu ramo', () => {
    const split = [m(1, null), m(2, 1), m(3, null), m(4, 3)]
    expect(checkOrg(split)).toBeNull()
    expect(teamLeaders(split).map((x) => x.id)).toEqual([1, 3])
    expect(checkOrg([m(1, null), m(2, null)])).toBeNull()
  })

  it('recusa sem líder, chefe ausente e ciclo, mesmo com outro ramo válido', () => {
    expect(checkOrg([m(1, 2), m(2, 1)])).toMatch(/não tem líder/)
    expect(checkOrg([m(1, null), m(2, 9)])).toMatch(/não encontrado/)
    expect(checkOrg([m(1, null), m(2, 3), m(3, 2)])).toMatch(/ciclo/)
    expect(checkOrg([m(1, null), m(5, null), m(2, 3), m(3, 2)])).toMatch(/ciclo/)
  })
})

describe('newMemberPosition', () => {
  const placed = [
    { id: 1, team_id: 1, reports_to_member_id: null, pos_x: 0, pos_y: 0 },
    { id: 2, team_id: 1, reports_to_member_id: 1, pos_x: -140, pos_y: 200 },
    { id: 3, team_id: 1, reports_to_member_id: 1, pos_x: 140, pos_y: 200 }
  ]

  it('põe abaixo do chefe, à direita dos irmãos', () => {
    expect(newMemberPosition(placed, 1)).toEqual({ pos_x: 420, pos_y: 200 })
  })

  it('primeiro subordinado fica logo abaixo do chefe', () => {
    expect(newMemberPosition(placed, 3)).toEqual({ pos_x: 140, pos_y: 400 })
  })

  it('sem chefe, fica ao lado dos líderes; time vazio começa na origem', () => {
    expect(newMemberPosition(placed, null)).toEqual({ pos_x: 280, pos_y: 0 })
    expect(newMemberPosition([], null)).toEqual({ pos_x: 0, pos_y: 0 })
  })
})

describe('checkSupportAgents', () => {
  const support = (...ids: number[]): { agent_id: number; when_to_use: string }[] =>
    ids.map((agent_id) => ({ agent_id, when_to_use: '' }))
  const visible = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

  it('aceita lista válida, vazia e membro sem agente principal', () => {
    expect(checkSupportAgents(1, support(2, 3), visible)).toBeNull()
    expect(checkSupportAgents(1, [], visible)).toBeNull()
    expect(checkSupportAgents(null, support(1), visible)).toBeNull()
  })

  it('recusa repetido, o principal, agente fora do time e mais de 8', () => {
    expect(checkSupportAgents(1, support(2, 2), visible)).toBe(
      'O agente já está na lista de apoio.'
    )
    expect(checkSupportAgents(1, support(2, 1), visible)).toBe(
      'O agente principal não entra como apoio.'
    )
    expect(checkSupportAgents(1, support(2, 99), visible)).toBe(
      'Agente de outro time não pode ser apoio.'
    )
    expect(checkSupportAgents(null, support(2, 3, 4, 5, 6, 7, 8, 9, 10), visible)).toBe(
      'No máximo 8 agentes de apoio por membro.'
    )
    expect(checkSupportAgents(1, support(2, 3, 4, 5, 6, 7, 8, 9), visible)).toBeNull()
  })

  it('o quando usar sai sem espaços nas pontas e com até 300 caracteres', () => {
    expect(normalizeWhenToUse('  revisar PR  ')).toBe('revisar PR')
    expect(normalizeWhenToUse('x'.repeat(400))).toHaveLength(300)
  })
})

describe('memberIdentity com agentes de apoio', () => {
  const dev = { id: 2, role: 'Dev', responsibility: 'Implementa' }
  const qa = { id: 3, role: 'QA', responsibility: '' }
  const support = [
    { handle: 'crafytask-agent-9', name: 'Testador', whenToUse: ' Para escrever testes ' },
    { handle: 'code-reviewer', name: 'Revisor', whenToUse: '' }
  ]
  const base = { member: dev, teamName: 'Produto', boss: null, reports: [qa] }
  const supportLines = [
    'Seus agentes de apoio:',
    '- crafytask-agent-9 (Testador): Para escrever testes',
    '- code-reviewer (Revisor)',
    'Para usar um deles chame a tool Agent com subagent_type igual ao nome antes dos parênteses e run_in_background false. Escolha pelo que cada um faz; se nenhum servir, faça você mesmo.'
  ]
  const head = [
    'Você é Dev do time Produto.',
    'Sua responsabilidade: Implementa',
    'Você é o líder do time.'
  ]

  it('sem as ferramentas ou sem os apoios da Pamis, some só a instrução de cada um', () => {
    const text = (options: { toolset?: boolean; helpers?: boolean }): string =>
      memberIdentity(base, false, options)
    expect(text({ toolset: false })).toBe(
      [...head, LONG_STEP_INSTRUCTION, HELPER_AGENTS_INSTRUCTION].join('\n')
    )
    expect(text({ helpers: false })).toBe(
      [...head, TOOLSET_INSTRUCTION, LONG_STEP_INSTRUCTION].join('\n')
    )
    expect(text({ toolset: false, helpers: false })).toBe(
      [...head, LONG_STEP_INSTRUCTION].join('\n')
    )
  })

  it('sem apoio, o texto de sempre', () => {
    expect(memberIdentity(base, false)).toBe(
      [...head, TOOLSET_INSTRUCTION, LONG_STEP_INSTRUCTION, HELPER_AGENTS_INSTRUCTION].join('\n')
    )
    expect(memberIdentity({ ...base, support: [] }, false)).toBe(
      [...head, TOOLSET_INSTRUCTION, LONG_STEP_INSTRUCTION, HELPER_AGENTS_INSTRUCTION].join('\n')
    )
  })

  it('a regra de delegar só vai para quem delega; a de passo longo, para todos', () => {
    const lead = memberIdentity(base, true)
    const solo = memberIdentity(base, false)
    expect(lead).toContain(DELEGATION_RULE_INSTRUCTION)
    expect(solo).not.toContain(DELEGATION_RULE_INSTRUCTION)
    expect(lead).toContain(LONG_STEP_INSTRUCTION)
    expect(solo).toContain(LONG_STEP_INSTRUCTION)
    expect(`\n${DELEGATION_RULE_INSTRUCTION}\n${LONG_STEP_INSTRUCTION}`.length).toBeLessThan(900)
  })

  it('lista os apoios e como chamar', () => {
    expect(memberIdentity({ ...base, support }, false)).toBe(
      [
        ...head,
        TOOLSET_INSTRUCTION,
        LONG_STEP_INSTRUCTION,
        HELPER_AGENTS_INSTRUCTION,
        ...supportLines
      ].join('\n')
    )
  })

  it('com delegação, os apoios vêm depois do bloco de delegação', () => {
    expect(memberIdentity({ ...base, support }, true)).toBe(
      [
        ...head,
        'Abaixo de você:',
        '- QA (membro 3)',
        'Para passar trabalho a um deles use `delegate_to_member`. Se não precisar, entregue a resposta.',
        DELEGATION_RULE_INSTRUCTION,
        LEAD_CHECK_INSTRUCTION,
        TOOLSET_INSTRUCTION,
        LONG_STEP_INSTRUCTION,
        HELPER_AGENTS_INSTRUCTION,
        ...supportLines
      ].join('\n')
    )
  })
})
