import { describe, expect, it } from 'vitest'
import type { Agent } from '@shared/types'
import {
  addMember,
  arrangeIfStacked,
  canSave,
  linkMember,
  makeLeader,
  orgGraph,
  orgIssues,
  orgLevels,
  orgNodeSize,
  orgPayload,
  removeMember,
  unlinkMember,
  updateMember,
  withMainAgent,
  type OrgDraft
} from './orgChart'

const m = (
  id: number,
  role: string,
  boss: number | null,
  extra: Partial<OrgDraft> = {}
): OrgDraft => ({
  id,
  team_id: 1,
  role,
  responsibility: '',
  agent_id: 7,
  reports_to_member_id: boss,
  can_delegate: false,
  iterative: false,
  pos_x: id * 300,
  pos_y: 0,
  workflow_ids: [],
  support_agents: [],
  ...extra
})

// Tech Lead → Backend → QA; Tech Lead → Frontend.
const org = [m(1, 'Tech Lead', null), m(2, 'Backend', 1), m(3, 'QA', 2), m(4, 'Frontend', 1)]
const agents = [{ id: 7 } as Agent]
const bossOf = (members: OrgDraft[], id: number): number | null | undefined =>
  members.find((x) => x.id === id)?.reports_to_member_id

describe('orgGraph', () => {
  it('liga a base do chefe ao topo do subordinado', () => {
    const graph = orgGraph(org)
    expect(graph.nodes[1]).toMatchObject({
      id: '2',
      type: 'membro',
      title: 'Backend',
      member_id: 2
    })
    expect(graph.edges).toContainEqual({ id: 'r3', source: '2', target: '3' })
    expect(graph.edges).toHaveLength(3)
    expect(orgLevels(org)).toBe(2)
  })
})

describe('linkMember', () => {
  it('troca o chefe e diz quem era o anterior', () => {
    const result = linkMember(org, 4, 3)
    expect(result && 'members' in result && bossOf(result.members, 3)).toBe(4)
    expect(result && 'message' in result && result.message).toMatch(/antes: Backend/)
  })

  it('recusa ciclo e ligar alguém acima do líder; ignora o que não muda', () => {
    expect(linkMember(org, 3, 2)).toMatchObject({ error: expect.stringMatching(/ciclo/) })
    expect(linkMember(org, 2, 1)).toMatchObject({
      error: expect.stringMatching(/líder fica no topo/)
    })
    expect(linkMember(org, 1, 2)).toBeNull()
  })

  it('com dois líderes, um deles pode voltar para baixo de alguém do outro ramo', () => {
    const split = [...org.filter((x) => x.id !== 2), m(2, 'Backend', null)]
    const result = linkMember(split, 4, 2)
    expect(result && 'members' in result && bossOf(result.members, 2)).toBe(4)
    expect(linkMember(split, 3, 2)).toMatchObject({ error: expect.stringMatching(/ciclo/) })
  })
})

describe('unlinkMember', () => {
  it('desliga do chefe: vira líder do ramo e os subordinados continuam com ele', () => {
    const result = unlinkMember(org, 2)
    if (!result || 'error' in result) throw new Error('esperava mudança')
    expect(bossOf(result.members, 2)).toBeNull()
    expect(bossOf(result.members, 3)).toBe(2)
    expect(bossOf(result.members, 1)).toBeNull()
    expect(result.message).toMatch(/saiu de baixo de Tech Lead.*1 membro abaixo/)
    expect(canSave(result.members)).toBe(true)
    expect(unlinkMember(org, 1)).toBeNull()
  })
})

describe('makeLeader e removeMember', () => {
  it('o novo líder sobe e o antigo passa a responder a ele', () => {
    const result = makeLeader(org, 2)
    if (!result || 'error' in result) throw new Error('esperava mudança')
    expect(bossOf(result.members, 2)).toBeNull()
    expect(bossOf(result.members, 1)).toBe(2)
    expect(makeLeader(org, 1)).toBeNull()
  })

  it('com dois líderes, Tornar líder junta os ramos sob o escolhido', () => {
    const split = [...org.filter((x) => x.id !== 2), m(2, 'Backend', null)]
    const fromRoot = makeLeader(split, 2)
    if (!fromRoot || 'error' in fromRoot) throw new Error('esperava mudança')
    expect(bossOf(fromRoot.members, 1)).toBe(2)
    const fromLeaf = makeLeader(split, 3)
    if (!fromLeaf || 'error' in fromLeaf) throw new Error('esperava mudança')
    expect([1, 2, 3].map((id) => bossOf(fromLeaf.members, id))).toEqual([3, 3, null])
    expect(fromLeaf.message).toMatch(/Tech Lead, Backend passam a responder/)
  })

  it('apagar passa os subordinados ao chefe e recusa o líder com subordinados', () => {
    const result = removeMember(org, 2)
    if ('error' in result) throw new Error(result.error)
    expect(bossOf(result.members, 3)).toBe(1)
    expect(result.message).toMatch(/passa a responder a Tech Lead/)
    expect(removeMember(org, 1)).toMatchObject({ error: expect.stringMatching(/líder/) })
  })
})

describe('addMember, problemas e gravação', () => {
  it('o membro novo ganha id negativo e responde ao líder; o primeiro vira líder', () => {
    const { members, member } = addMember(org, 1, { role: '', agent_id: null, x: 10, y: 30 })
    expect(member).toMatchObject({
      id: -1,
      reports_to_member_id: 1,
      pos_x: 16,
      pos_y: 32,
      support_agents: []
    })
    expect(addMember(members, 1, { role: 'X', agent_id: 7, x: 0, y: 0 }).member.id).toBe(-2)
    expect(
      addMember([], 1, { role: 'X', agent_id: 7, x: 0, y: 0 }).member.reports_to_member_id
    ).toBeNull()

    expect(orgIssues(members, agents).map((i) => i.message)).toEqual([
      'O cargo está vazio.',
      'Escolha o agente deste cargo.'
    ])
    expect(canSave(members)).toBe(false)
    expect(canSave(org)).toBe(true)
  })

  it('aponta time sem líder, ramos separados e quem delega sem ninguém abaixo', () => {
    expect(orgIssues([m(1, 'A', 2), m(2, 'B', 1)], agents)[0].message).toMatch(/não tem líder/)
    const split = [m(1, 'A', null), m(2, 'B', null, { can_delegate: true })]
    expect(orgIssues(split, agents)).toEqual([
      { level: 'aviso', message: expect.stringMatching(/2 líderes/) },
      expect.objectContaining({ level: 'aviso', node_id: '2' })
    ])
    expect(canSave(split)).toBe(true)
  })

  it('avisa quando os níveis passam do limite de delegação do time', () => {
    const chain = [m(1, 'A', null), m(2, 'B', 1), m(3, 'C', 2), m(4, 'D', 3)]
    expect(orgIssues(chain, agents, [], 3)).toEqual([])
    expect(orgIssues(chain, agents, [], 2)).toEqual([
      {
        level: 'aviso',
        message:
          'O organograma tem 3 níveis abaixo do líder, mas a delegação vai até 2: quem está abaixo do nível 2 nunca recebe tarefa. Ligue esses membros a um chefe mais acima ou aumente o limite na Configuração.'
      }
    ])
  })

  it('avisa o membro com agente de projeto do Claude Code', () => {
    const claude = { id: 8, source: 'claude', external_name: 'design-reviewer' } as Agent
    const found = [
      {
        name: 'design-reviewer',
        description: '',
        model: null,
        source: 'projeto' as const,
        plugin: null,
        project: 'Pamis',
        path: '/code/crafytask/.claude/agents/design-reviewer.md'
      }
    ]
    const members = [m(1, 'A', null, { agent_id: 8 })]
    expect(orgIssues(members, [claude], found)).toEqual([
      { level: 'aviso', node_id: '1', message: expect.stringMatching(/projeto Pamis/) }
    ])
    expect(orgIssues(members, [claude])).toEqual([])
  })

  it('avisa o apoio sem "quando usar" e o apoio de projeto do Claude Code', () => {
    const team = [
      { id: 7, team_id: null, name: 'Dev' },
      { id: 8, team_id: null, name: 'Revisor', source: 'local' },
      {
        id: 9,
        team_id: null,
        name: 'design-reviewer',
        source: 'claude',
        external_name: 'design-reviewer'
      }
    ] as Agent[]
    const found = [
      {
        name: 'design-reviewer',
        description: '',
        model: null,
        source: 'projeto' as const,
        plugin: null,
        project: 'Pamis',
        path: '/code/crafytask/.claude/agents/design-reviewer.md'
      }
    ]
    const members = [
      m(1, 'A', null, {
        support_agents: [
          { agent_id: 8, when_to_use: '  ' },
          { agent_id: 9, when_to_use: 'revisar a tela' }
        ]
      })
    ]
    expect(orgIssues(members, team, found)).toEqual([
      {
        level: 'aviso',
        node_id: '1',
        message: 'Diga quando usar Revisor: é o que o membro lê para escolher o agente de apoio.'
      },
      {
        level: 'aviso',
        node_id: '1',
        message:
          'design-reviewer (apoio) é do projeto Pamis: só roda quando o passo usa a pasta desse projeto.'
      }
    ])
  })

  it('lista de apoio inválida vira erro do membro', () => {
    const team = [
      { id: 7, team_id: null, name: 'Dev' },
      { id: 8, team_id: 2, name: 'De outro time' }
    ] as Agent[]
    const principal = [m(1, 'A', null, { support_agents: [{ agent_id: 7, when_to_use: 'x' }] })]
    expect(orgIssues(principal, team)).toEqual([
      { level: 'erro', node_id: '1', message: 'O agente principal não entra como apoio.' }
    ])
    const other = [m(1, 'A', null, { support_agents: [{ agent_id: 8, when_to_use: 'x' }] })]
    expect(orgIssues(other, team)).toEqual([
      { level: 'erro', node_id: '1', message: 'Agente de outro time não pode ser apoio.' }
    ])
  })

  it('trocar o principal por um apoio tira o agente da lista de apoio', () => {
    const member = m(1, 'A', null, {
      support_agents: [
        { agent_id: 8, when_to_use: 'revisar' },
        { agent_id: 9, when_to_use: 'testar' }
      ]
    })
    expect(withMainAgent(member, 8)).toEqual({
      agent_id: 8,
      support_agents: [{ agent_id: 9, when_to_use: 'testar' }]
    })
    expect(withMainAgent(member, 5).support_agents).toEqual(member.support_agents)
    const later = { ...member, support_agents: [{ agent_id: 9, when_to_use: 'digitado depois' }] }
    expect(updateMember([later], 1, (x) => withMainAgent(x, 8))[0].support_agents).toEqual([
      { agent_id: 9, when_to_use: 'digitado depois' }
    ])
  })

  it('traduz os ids novos já gravados', () => {
    const draft = [m(1, 'A', null), m(-1, 'B', 1), m(-2, 'C', -1)]
    const payload = orgPayload(draft, new Map([[-1, 40]]))
    expect(payload.map((p) => [p.id, p.reports_to_member_id])).toEqual([
      [1, null],
      [40, 1],
      [-2, 40]
    ])
    expect(payload[0]).not.toHaveProperty('team_id')
    const support = [{ agent_id: 8, when_to_use: 'revisar' }]
    expect(orgPayload([m(1, 'A', null, { support_agents: support })], new Map())[0]).toMatchObject({
      support_agents: support
    })
  })

  it('organiza só quando todos estão empilhados', () => {
    const stacked = org.map((x) => ({ ...x, pos_x: 0, pos_y: 0 }))
    const arranged = arrangeIfStacked(stacked)
    expect(new Set(arranged.map((x) => `${x.pos_x},${x.pos_y}`)).size).toBe(4)
    expect(arranged[0].pos_y).toBeLessThan(arranged[2].pos_y)
    expect(arrangeIfStacked(org)).toBe(org)
  })
})

describe('orgNodeSize', () => {
  it('cresce uma linha com apoio e outra com o modo iterativo', () => {
    expect(orgNodeSize(m(1, 'A', null)).height).toBe(152)
    expect(
      orgNodeSize(
        m(1, 'A', null, { iterative: true, support_agents: [{ agent_id: 8, when_to_use: '' }] })
      ).height
    ).toBe(196)
  })
})
