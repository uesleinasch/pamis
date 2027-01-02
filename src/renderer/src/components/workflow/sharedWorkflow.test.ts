import { describe, expect, it } from 'vitest'
import type { Workflow, WorkflowNode, WorkflowRunSummary, WorkflowShare } from '@shared/types'
import {
  activeRunFor,
  initialRunTeam,
  missingRoles,
  missingText,
  roleRows,
  sharedMark,
  sharesOf,
  skillsLeftOut,
  teamWorkflowOptions,
  teamWorkflowProblem,
  unseenAgents
} from './sharedWorkflow'

const OWNER = 1
const OTHER = 2

const members = [
  { id: 10, team_id: OWNER, role: 'Engenheiro' },
  { id: 11, team_id: OWNER, role: 'Revisor' },
  { id: 20, team_id: OTHER, role: 'Dev' },
  { id: 21, team_id: OTHER, role: 'QA' }
]
const ofOther = members.filter((m) => m.team_id === OTHER)

const node = (id: string, member_id: number, title?: string): WorkflowNode => ({
  id,
  type: 'membro',
  position: { x: 0, y: 0 },
  member_id,
  title
})

const share = (over: Partial<WorkflowShare> = {}): WorkflowShare => ({
  team_id: OTHER,
  team_name: 'Plataforma',
  member_map: { 10: 20 },
  problem: null,
  notice: null,
  ...over
})

const workflow = (over: Partial<Workflow> = {}): Workflow =>
  ({
    id: 5,
    name: 'Implementar',
    team_id: OWNER,
    graph: { nodes: [node('a', 10)], edges: [] },
    shared_with: [share()],
    ...over
  }) as Workflow

describe('quem faz cada passo', () => {
  it('junta os títulos do mesmo membro e não repete o cargo', () => {
    const nodes = [
      node('a', 10, 'Engenheiro'),
      node('b', 11, 'Conferir a integração'),
      node('c', 11, 'Aprovar')
    ]
    expect(roleRows({ nodes, edges: [] }, members)).toEqual([
      { member_id: 10, label: 'Engenheiro' },
      { member_id: 11, label: 'Conferir a integração, Aprovar · Revisor' }
    ])
  })

  it('membro novo no grafo fica faltando, e o que aponta para fora do time também', () => {
    const map = { 10: 20 }
    const before = roleRows({ nodes: [node('a', 10)], edges: [] }, members)
    expect(missingRoles(before, map, ofOther)).toEqual([])
    const after = roleRows({ nodes: [node('a', 10), node('b', 11)], edges: [] }, members)
    expect(missingRoles(after, map, ofOther).map((r) => r.member_id)).toEqual([11])
    expect(missingRoles(before, { 10: 11 }, ofOther)).toHaveLength(1)
  })

  it('texto no singular e no plural', () => {
    expect(missingText(1)).toBe('Falta escolher 1 membro')
    expect(missingText(2)).toBe('Falta escolher 2 membros')
  })

  it('avisa a skill de outro time usada num passo', () => {
    const skills = [
      { id: 1, name: 'global', team_id: null },
      { id: 2, name: 'do dono', team_id: OWNER },
      { id: 3, name: 'sem uso', team_id: OWNER }
    ]
    const nodes = [{ ...node('a', 10), skill_ids: [1, 2] }]
    expect(skillsLeftOut({ nodes, edges: [] }, skills, OTHER)).toEqual(['do dono'])
  })

  it('acha o agente que só outro time enxerga', () => {
    const agents = [
      { id: 1, name: 'global', team_id: null },
      { id: 2, name: 'do dono', team_id: OWNER },
      { id: 3, name: 'do outro', team_id: OTHER }
    ]
    const nodes = agents.map((a) => ({
      ...node(`n${a.id}`, 0),
      type: 'agente' as const,
      agent_id: a.id
    }))
    expect(unseenAgents({ nodes, edges: [] }, agents, OTHER)).toEqual(['do dono'])
  })
})

describe('marca', () => {
  const teams = [
    { id: OWNER, name: 'Jacto' },
    { id: OTHER, name: 'Plataforma' }
  ]

  it('diz o dono e, na dica, os outros times', () => {
    expect(sharedMark(workflow(), teams)).toEqual({
      text: 'Compartilhado · de Jacto',
      hint: 'Compartilhado · de Jacto. Também usado por Plataforma'
    })
  })

  it('some sem vínculo, no global e quando o time ligado vira o dono', () => {
    expect(sharedMark(workflow({ shared_with: [] }), teams)).toBeNull()
    expect(sharedMark(workflow({ team_id: null }), teams)).toBeNull()
    expect(sharesOf(workflow({ team_id: OTHER }))).toEqual([])
  })
})

describe('workflows que o time pode usar', () => {
  const complete = workflow()
  const incomplete = workflow({ id: 6, name: 'Revisar', shared_with: [share({ member_map: {} })] })
  const foreign = workflow({ id: 7, name: 'Alheio', shared_with: [] })
  const global = workflow({ id: 8, name: 'Global', team_id: null, shared_with: [] })
  const all = [complete, incomplete, foreign, global]

  it('oferece o ligado, trava o incompleto com o motivo e esconde o de outro time', () => {
    expect(teamWorkflowOptions(all, OTHER)).toEqual([
      { value: 5, label: 'Implementar', disabled: false },
      { value: 6, label: 'Revisar · falta escolher membros', disabled: true },
      { value: 8, label: 'Global', disabled: false }
    ])
  })

  it('o já escolhido continua na lista e pode sair', () => {
    expect(teamWorkflowOptions(all, OTHER, [6, 7]).filter((o) => o.disabled)).toEqual([])
    expect(teamWorkflowOptions(all, OTHER, [7]).map((o) => o.value)).toContain(7)
  })

  it('diz por que o time não roda', () => {
    expect(teamWorkflowProblem(complete, OWNER)).toBeNull()
    expect(teamWorkflowProblem(complete, OTHER)).toBeNull()
    expect(teamWorkflowProblem(global, OTHER)).toBeNull()
    expect(teamWorkflowProblem(incomplete, OTHER)).toBe('falta escolher membros')
    expect(teamWorkflowProblem(foreign, OTHER)).toBe('o time não está ligado a ele')
    const blind = workflow({ shared_with: [share({ problem: 'o time não enxerga «X»' })] })
    expect(teamWorkflowProblem(blind, OTHER)).toBe('o time não enxerga «X»')
  })
})

describe('rodar com o time', () => {
  it('começa no time do filtro quando ele está pronto, senão no dono', () => {
    expect(initialRunTeam(workflow(), OTHER)).toBe(OTHER)
    expect(initialRunTeam(workflow(), null)).toBe(OWNER)
    expect(initialRunTeam(workflow(), 99)).toBe(OWNER)
    expect(initialRunTeam(workflow({ shared_with: [share({ member_map: {} })] }), OTHER)).toBe(
      OWNER
    )
  })

  it('a fila é por time no compartilhado e por workflow nos outros', () => {
    const active = [{ id: 1, team_id: OTHER }] as WorkflowRunSummary[]
    expect(activeRunFor(active, workflow(), OWNER)).toBeNull()
    expect(activeRunFor(active, workflow(), OTHER)?.id).toBe(1)
    expect(activeRunFor(active, workflow({ shared_with: [] }), OWNER)?.id).toBe(1)
    expect(activeRunFor([], workflow(), OWNER)).toBeNull()
  })
})
