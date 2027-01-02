import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ImportChoice,
  ImportPreview,
  ImportResult,
  PackageContent,
  PackageFile,
  PackageKind,
  PackageResult,
  PackageWorkflow
} from '@shared/packageTypes'
import type { CreateWorkflowInput, Workflow, WorkflowNode } from '@shared/types'
import { buildPackage, packageBytes } from './packageExport'
import { parsePackage, readPackage } from './packageFile'
import { importPackage, previewImport } from './packageImport'
import type { SqliteLike } from './tagQueries'
import {
  createMember,
  createTeam,
  ensureTeamSchema,
  listEntryWorkflows,
  listMembers,
  listTeams,
  setEntryWorkflows
} from './teamQueries'
import {
  createAgent,
  createSkill,
  createWorkflow,
  ensureWorkflowSchema,
  getAgent,
  listAgents,
  listSkills,
  listWorkflows,
  updateAgent,
  writeTeamLink
} from './workflowQueries'

interface TestDb extends SqliteLike {
  raw: DatabaseSync
}

/** Transação aninhada vira savepoint, como no better-sqlite3. */
function emptyDb(): TestDb {
  const raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
  `)
  let depth = 0
  const db: TestDb = {
    raw,
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => {
      const point = `p${depth++}`
      raw.exec(`SAVEPOINT ${point}`)
      try {
        fn()
        raw.exec(`RELEASE ${point}`)
      } catch (error) {
        raw.exec(`ROLLBACK TO ${point}; RELEASE ${point}`)
        throw error
      } finally {
        depth--
      }
    }
  }
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  return db
}

const TABLES = [
  'agent_teams',
  'team_members',
  'team_member_workflows',
  'team_member_agents',
  'team_entry_workflows',
  'workflows',
  'agents',
  'agent_skills',
  'agent_skill_links'
]
const rowsOf = (db: TestDb): Record<string, unknown[]> =>
  Object.fromEntries(TABLES.map((t) => [t, db.raw.prepare(`SELECT * FROM ${t}`).all()]))
const countOf = (db: TestDb): number =>
  Object.values(rowsOf(db)).reduce((sum, rows) => sum + rows.length, 0)

const position = { x: 0, y: 0 }

/** Dois times, apoio, skill extra no nó, entrada, disparo para o outro time, agenda e permissões. */
function richDb(): { db: TestDb; team: number } {
  const db = emptyDb()
  const skill = (name: string): number =>
    createSkill(db, { name, description: `Sobre ${name}`, body: `# ${name}\nTexto.` }).id
  // Ids fora da ordem de uso: a ida e volta depende da ordem, não do caminho até o item.
  const late = skill('entrega')
  const plan = skill('plano')
  const support = createAgent(db, { name: 'Pesquisador', skill_ids: [plan] }).id
  const qa = createTeam(db, { name: 'QA', color: '#ff0000' }).id
  const main = createTeam(db, {
    name: 'Squad',
    default_model: 'opus',
    permission_mode: 'total',
    max_delegation_depth: 4,
    max_delegations_per_run: 20,
    run_budget_usd: 12.5
  }).id
  const own = createSkill(db, { name: 'da-casa', team_id: main, body: 'Só nossa.' }).id
  const lead = createAgent(db, {
    name: 'Líder',
    description: 'Planeja',
    instructions: 'Seja o líder.',
    model: 'sonnet',
    allowed_tools: ['Read', 'Bash(git diff:*)'],
    team_id: main,
    skill_ids: [own, plan]
  }).id
  const dev = createAgent(db, { name: 'Dev', skill_ids: [late] }).id
  const tester = createAgent(db, { name: 'Testador', skill_ids: [plan] }).id
  const qaMember = createMember(db, { team_id: qa, role: 'QA', agent_id: tester }).id
  const review = createWorkflow(db, {
    name: 'Revisão',
    team_id: qa,
    graph: {
      nodes: [
        { id: 'inicio', type: 'inicio', position },
        { id: 'm', type: 'membro', position, member_id: qaMember, prompt: 'Revise {{entrada}}' }
      ],
      edges: [{ id: 'e', source: 'inicio', target: 'm' }]
    }
  }).id
  const leader = createMember(db, {
    team_id: main,
    role: 'Tech Lead',
    responsibility: 'Planeja',
    agent_id: lead,
    support_agents: [
      { agent_id: dev, when_to_use: 'Código' },
      { agent_id: support, when_to_use: 'Dúvida' }
    ],
    pos_x: 10.5,
    pos_y: -3
  }).id
  createMember(db, {
    team_id: main,
    role: 'Back-end',
    agent_id: dev,
    reports_to_member_id: leader,
    can_delegate: false,
    iterative: true,
    workflow_ids: [review]
  })
  const task = createWorkflow(db, {
    name: 'Demanda',
    description: 'De ponta a ponta',
    team_id: main,
    session_mode: 'nova',
    step_timeout_seconds: 600,
    step_budget_usd: 2,
    schedule: { type: 'semanal', days: [1, 3], time: '08:00' },
    schedule_enabled: true,
    by_task: true,
    lean_steps: false,
    member_session_mode: 'continuar',
    allowed_tools: [{ rule: 'WebFetch' }],
    graph: {
      nodes: [
        { id: 'inicio', type: 'inicio', position },
        {
          id: 'm',
          type: 'membro',
          position,
          member_id: leader,
          skill_ids: [late, plan],
          prompt: 'Planeje',
          session: 'nova',
          can_delegate: true
        },
        {
          id: 'c',
          type: 'condicao',
          position,
          condition: { type: 'regra', rule: 'contem', value: 'ok' }
        },
        {
          id: 'a',
          type: 'agente',
          position,
          agent_id: support,
          prompt: 'Pesquise',
          model: 'haiku'
        },
        { id: 'fim', type: 'fim', position, result: 'ok' }
      ],
      edges: [
        { id: 'e1', source: 'inicio', target: 'm' },
        { id: 'e2', source: 'm', target: 'c' },
        { id: 'e3', source: 'c', target: 'a', output: 'nao', max_loops: 2 },
        { id: 'e4', source: 'a', target: 'c' },
        { id: 'e5', source: 'c', target: 'fim', output: 'sim' }
      ]
    }
  }).id
  const solo = createWorkflow(db, { name: 'Avulso', permission_mode: 'restrito' }).id
  setEntryWorkflows(db, main, [
    { workflow_id: solo, mode: 'isolado', enabled: false },
    { workflow_id: task }
  ])
  return { db, team: main }
}

function exported(db: TestDb, kind: PackageKind, id: number): PackageContent {
  const fs = { readDir: () => [], readFile: () => null, realPath: () => null }
  const result = buildPackage(db, { found: { agents: [], skills: [] }, fs }, { kind, id })
  if (!result.ok) throw new Error(result.message)
  return result.data.content
}

const asFile = (content: PackageContent): PackageFile => ({
  format: 'pamis-package',
  version: 1,
  app_version: '1.0.0',
  exported_at: '2026-12-17T12:00:00.000Z',
  ...content
})
const bytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))

function parsed(content: PackageContent): PackageFile {
  const result = parsePackage(bytes(asFile(content)))
  if (!result.ok) throw new Error(`${result.reason}: ${result.message}`)
  return result.data
}

const previewed = (preview: Omit<ImportPreview, 'token'>): Map<string, number> =>
  new Map(preview.items.flatMap((i) => (i.match ? [[i.ref, i.match.id] as const] : [])))

function importInto(
  db: TestDb,
  content: PackageContent,
  choices: Record<string, ImportChoice> = {},
  keep_permissions = false
): PackageResult<ImportResult> {
  const file = parsed(content)
  return importPackage(db, file, previewed(previewImport(db, file)), { choices, keep_permissions })
}

function imported(...args: Parameters<typeof importInto>): ImportResult {
  const result = importInto(...args)
  if (!result.ok) throw new Error(result.message)
  return result.data
}

const skillOnly = (name: string, body = ''): PackageContent => ({
  root: 'skill-1',
  teams: [],
  workflows: [],
  agents: [],
  skills: [{ ref: 'skill-1', team: null, name, description: '', body }]
})

/** Agente raiz com duas skills: uma só dele e outra usada também por um segundo agente do nó. */
const agentsPackage = (): PackageContent => {
  const db = emptyDb()
  const only = createSkill(db, { name: 'so-do-dev', body: 'a' }).id
  const shared = createSkill(db, { name: 'comum', body: 'b' }).id
  const dev = createAgent(db, { name: 'Dev', instructions: 'x', skill_ids: [only, shared] }).id
  const qa = createAgent(db, { name: 'QA', skill_ids: [shared] }).id
  const team = createTeam(db, { name: 'Squad' }).id
  createMember(db, {
    team_id: team,
    role: 'Líder',
    agent_id: dev,
    support_agents: [{ agent_id: qa, when_to_use: 'Teste' }]
  })
  return exported(db, 'team', team)
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined))
afterEach(() => vi.restoreAllMocks())

describe('ida e volta', () => {
  it('exportar, importar num banco vazio com as permissões e exportar de novo dá o mesmo', () => {
    const { db, team } = richDb()
    const first = exported(db, 'team', team)
    expect([first.teams.length, first.workflows.length, first.agents.length]).toEqual([2, 3, 4])

    const target = emptyDb()
    const result = imported(target, first, {}, true)
    expect(result).toEqual({
      root: { kind: 'team', id: expect.any(Number), route: `/teams/${result.root.id}` },
      created: { team: 2, workflow: 3, agent: 4, skill: 3 },
      reused: 0
    })
    expect(exported(target, 'team', result.root.id)).toEqual({
      ...first,
      workflows: first.workflows.map((w) => ({ ...w, schedule_enabled: false }))
    })
  })

  it('pacote de antes do lean_steps entra com o passo enxuto ligado', () => {
    const { db, team } = richDb()
    const first = exported(db, 'team', team)
    expect(first.workflows.find((w) => w.name === 'Demanda')?.lean_steps).toBe(false)
    const old = {
      ...first,
      workflows: first.workflows.map((w) => {
        const legacy = { ...w }
        delete legacy.lean_steps
        return legacy
      })
    }
    const target = emptyDb()
    imported(target, old, {}, true)
    expect(listWorkflows(target).map((w) => w.lean_steps)).toEqual([true, true, true])
  })

  it('pacote leva a sessão dos membros, e o de antes dela entra com sessão nova', () => {
    const { db, team } = richDb()
    const first = exported(db, 'team', team)
    expect(first.workflows.find((w) => w.name === 'Demanda')?.member_session_mode).toBe('continuar')
    const copy = emptyDb()
    imported(copy, first, {}, true)
    expect(listWorkflows(copy).find((w) => w.name === 'Demanda')?.member_session_mode).toBe(
      'continuar'
    )
    const old = {
      ...first,
      workflows: first.workflows.map((w) => {
        const legacy = { ...w }
        delete legacy.member_session_mode
        return legacy
      })
    }
    const target = emptyDb()
    imported(target, old, {}, true)
    expect(listWorkflows(target).map((w) => w.member_session_mode)).toEqual([
      'nova',
      'nova',
      'nova'
    ])
  })

  it.each(['helper_agents', 'step_toolset', 'short_output'] as const)(
    '%s: desligado vai e volta na versão 2; ligado fica fora do arquivo, na versão 1',
    (key) => {
      const db = emptyDb()
      const off = createWorkflow(db, { name: 'Sem', [key]: false }).id
      const on = createWorkflow(db, { name: 'Com' }).id
      const roundTrip = (id: number): { version: number; workflow: object; value: boolean } => {
        const file = packageBytes(exported(db, 'workflow', id), '1.0.0')
        if (!file.ok) throw new Error(file.message)
        const { version, workflows } = JSON.parse(new TextDecoder().decode(file.data))
        const target = emptyDb()
        imported(target, exported(db, 'workflow', id))
        return { version, workflow: workflows[0], value: listWorkflows(target)[0][key] }
      }
      expect(roundTrip(off)).toMatchObject({ version: 2, workflow: { [key]: false }, value: false })
      const kept = roundTrip(on)
      expect(kept).toMatchObject({ version: 1, value: true })
      expect(kept.workflow).not.toHaveProperty(key)
    }
  )

  it('limite de turnos do time vai e volta na versão 2; vazio fica fora do arquivo, na versão 1', () => {
    const db = emptyDb()
    const roundTrip = (max_step_turns: number | null): Draft => {
      const id = createTeam(db, { name: `T${max_step_turns}`, max_step_turns }).id
      const file = packageBytes(exported(db, 'team', id), '1.0.0')
      if (!file.ok) throw new Error(file.message)
      const { version, teams } = JSON.parse(new TextDecoder().decode(file.data))
      const target = emptyDb()
      imported(target, exported(db, 'team', id))
      return { version, team: teams[0], value: listTeams(target)[0].max_step_turns }
    }
    expect(roundTrip(60)).toMatchObject({ version: 2, team: { max_step_turns: 60 }, value: 60 })
    const empty = roundTrip(null)
    expect(empty).toMatchObject({ version: 1, value: null })
    expect(empty.team).not.toHaveProperty('max_step_turns')
  })

  describe('versão do arquivo', () => {
    const agentNode = { id: 'a', type: 'agente' as const, position, prompt: 'Faça' }
    const roundTrip = (
      workflow: Partial<CreateWorkflowInput>,
      node: Partial<WorkflowNode> = {}
    ): { version: number; file: PackageWorkflow; before: Workflow; after: Workflow } => {
      const db = emptyDb()
      const id = createWorkflow(db, {
        name: 'W',
        ...workflow,
        graph: {
          nodes: [
            { id: 'inicio', type: 'inicio', position },
            { ...agentNode, ...node }
          ],
          edges: [{ id: 'e', source: 'inicio', target: 'a' }]
        }
      }).id
      const packed = packageBytes(exported(db, 'workflow', id), '1.0.0')
      if (!packed.ok) throw new Error(packed.message)
      const file = parsePackage(packed.data)
      if (!file.ok) throw new Error(file.message)
      const target = emptyDb()
      const result = importPackage(target, file.data, new Map(), {
        choices: {},
        keep_permissions: true
      })
      if (!result.ok) throw new Error(result.message)
      return {
        version: file.data.version,
        file: file.data.workflows[0],
        before: listWorkflows(db)[0],
        after: listWorkflows(target)[0]
      }
    }

    it('nada novo sai na 1, sem os campos no padrão', () => {
      const { version, file, after } = roundTrip(
        {},
        { max_turns: null, effort: null, output: null }
      )
      expect(version).toBe(1)
      expect(file).not.toHaveProperty('lean_steps')
      expect(file).not.toHaveProperty('member_session_mode')
      expect(file.graph.nodes[1]).toEqual(agentNode)
      expect(after).toMatchObject({ lean_steps: true, member_session_mode: 'nova' })
    })

    it('todos os campos que a v4.10.0 já lia seguem na 1', () => {
      const { db, team } = richDb()
      const content = exported(db, 'team', team)
      for (const w of content.workflows) {
        delete w.lean_steps
        delete w.member_session_mode
      }
      const packed = packageBytes(content, '1.0.0')
      if (!packed.ok) throw new Error(packed.message)
      expect(JSON.parse(new TextDecoder().decode(packed.data)).version).toBe(1)
    })

    it.each<[string, Partial<CreateWorkflowInput>]>([
      ['lean_steps', { lean_steps: false }],
      ['member_session_mode', { member_session_mode: 'continuar' }]
    ])('%s fora do padrão sai na 2 e volta igual', (_, workflow) => {
      const { version, after } = roundTrip(workflow)
      expect(version).toBe(2)
      expect(after).toMatchObject(workflow)
    })

    it.each<[string, Partial<WorkflowNode>]>([
      ['type comando', { type: 'comando' }],
      ['command', { command: 'npm test' }],
      ['timeout_minutes', { timeout_minutes: 15 }],
      ['output_var', { output_var: 'testes' }],
      ['effort', { effort: 'alto' }],
      ['max_turns', { max_turns: 40 }],
      ['output', { output: { kind: 'json', fields: [{ name: 'nota', type: 'numero' }] } }],
      [
        'condition.field',
        {
          type: 'condicao',
          condition: { type: 'regra', rule: 'contem', value: 'ok', field: 'nota' }
        }
      ]
    ])('nó com %s sai na 2 e volta igual', (_, node) => {
      const { version, before, after } = roundTrip({}, node)
      expect(version).toBe(2)
      expect(before.graph.nodes[1]).toMatchObject(node)
      expect(after.graph).toEqual(before.graph)
    })
  })

  describe('workflow compartilhado', () => {
    /** Time A (dono) e B ligados no workflow; C fica fora. */
    const sharedDb = (): { db: TestDb; a: number; b: number; workflow: number } => {
      const db = emptyDb()
      const [a, b, c] = ['A', 'B', 'C'].map((name) => createTeam(db, { name }).id)
      const memberOf = (team_id: number, role: string): number =>
        createMember(db, { team_id, role }).id
      const dev = memberOf(a, 'Dev')
      memberOf(c, 'Outro')
      const engineer = memberOf(b, 'Engenheiro')
      const workflow = createWorkflow(db, {
        name: 'Demanda',
        team_id: a,
        graph: {
          nodes: [
            { id: 'inicio', type: 'inicio', position },
            { id: 'm', type: 'membro', position, member_id: dev, prompt: 'Faça' }
          ],
          edges: [{ id: 'e', source: 'inicio', target: 'm' }]
        }
      }).id
      writeTeamLink(db, workflow, b, { [dev]: engineer })
      return { db, a, b, workflow }
    }

    it.each(['workflow', 'team'] as const)(
      'vai e volta pela raiz %s, com os dois times',
      (kind) => {
        const { db, b, workflow } = sharedDb()
        const first = exported(db, kind, kind === 'team' ? b : workflow)
        expect(first.teams.map((t) => t.name)).toEqual(['A', 'B'])
        expect(first.workflows[0].shared_with).toEqual([
          { team: 'team-2', members: [{ owner: 'member-1', member: 'member-2' }] }
        ])
        // Ids diferentes dos de origem: o vínculo precisa seguir as referências.
        const target = emptyDb()
        createMember(target, { team_id: createTeam(target, { name: 'X' }).id, role: 'X' })
        const { root } = imported(target, first, {}, true)
        expect(exported(target, kind, root.id)).toEqual(first)
        expect(listWorkflows(target)[0].shared_with).toMatchObject([
          { team_name: 'B', problem: null }
        ])
      }
    )

    it('exportar só o dono avisa que o vínculo ficou fora', () => {
      const { db, a } = sharedDb()
      const fs = { readDir: () => [], readFile: () => null, realPath: () => null }
      const built = buildPackage(
        db,
        { found: { agents: [], skills: [] }, fs },
        { kind: 'team', id: a }
      )
      if (!built.ok) throw new Error(built.message)
      expect(built.data.content.workflows[0]).not.toHaveProperty('shared_with')
      expect(built.data.preview.notices).toContainEqual({
        ref: 'workflow-1',
        message: 'O vínculo com outros times não vai, porque eles ficaram fora do pacote: B.'
      })
    })

    it('só o pacote compartilhado sai na versão 2; o da versão 1, sem o campo, continua entrando', () => {
      const { db, a, workflow } = sharedDb()
      const versionOf = (content: PackageContent): number => {
        const file = packageBytes(content, '1.0.0')
        if (!file.ok) throw new Error(file.message)
        return JSON.parse(new TextDecoder().decode(file.data)).version
      }
      expect(versionOf(exported(db, 'workflow', workflow))).toBe(2)
      const old = exported(db, 'team', a)
      expect(versionOf(old)).toBe(1)
      const target = emptyDb()
      imported(target, old)
      expect(listWorkflows(target)[0].shared_with).toEqual([])
    })

    it.each([
      ['time que não existe', [{ team: 'team-9', members: [] }]],
      ['o próprio dono', [{ team: 'team-1', members: [] }]],
      [
        'time repetido',
        [
          { team: 'team-2', members: [] },
          { team: 'team-2', members: [] }
        ]
      ],
      [
        'membro trocado de time',
        [{ team: 'team-2', members: [{ owner: 'member-2', member: 'member-1' }] }]
      ]
    ])('vínculo com %s recusa o arquivo', (_, shared_with) => {
      const { db, workflow } = sharedDb()
      const content = exported(db, 'workflow', workflow)
      content.workflows[0].shared_with = shared_with
      expect(parsePackage(bytes(asFile(content)))).toMatchObject({ ok: false, reason: 'invalid' })
    })
  })

  it.each(['workflow', 'agent', 'skill'] as const)('vale para %s sozinho', (kind) => {
    const { db } = richDb()
    const lists = { workflow: listWorkflows(db), agent: listAgents(db), skill: listSkills(db) }
    for (const { id } of lists[kind]) {
      const first = exported(db, kind, id)
      const target = emptyDb()
      const again = exported(target, kind, imported(target, first, {}, true).root.id)
      expect(again).toEqual({
        ...first,
        workflows: first.workflows.map((w) => ({ ...w, schedule_enabled: false }))
      })
    }
  })
})

describe('prévia', () => {
  it('não grava e diz o que o pacote pede, por ref', () => {
    const { db, team } = richDb()
    const content = exported(db, 'team', team)
    const target = emptyDb()
    const preview = previewImport(target, parsed(content))
    expect(countOf(target)).toBe(0)
    const refOf = (name: string): string => preview.items.find((i) => i.name === name)!.ref
    expect(preview.root).toEqual({
      ref: content.root,
      kind: 'team',
      name: 'Squad',
      description: '2 membros e 2 workflows de entrada'
    })
    expect(preview.items).toHaveLength(12)
    expect(preview.items.every((i) => i.match === null)).toBe(true)
    // Demanda não diz a permissão: herda o acesso total do time.
    expect(preview.full_access).toEqual([refOf('Squad'), refOf('Demanda')])
    expect(preview.tools).toEqual([
      { ref: refOf('Demanda'), rules: ['WebFetch'] },
      { ref: refOf('Líder'), rules: ['Read', 'Bash(git diff:*)'] }
    ])
    expect(preview.schedules).toEqual([refOf('Demanda')])
    expect(preview.notices).toEqual([
      {
        ref: refOf('Squad'),
        message:
          'Limites diferentes do padrão da Pamis: US$ 12,50 por execução, 20 delegações por execução, 4 níveis de delegação. Confira antes de rodar.'
      },
      {
        ref: refOf('Demanda'),
        message:
          'Limites diferentes do padrão da Pamis: US$ 2,00 por passo. Confira antes de rodar.'
      }
    ])
  })

  it('limite no padrão não gera aviso, e só o que mudou aparece', () => {
    const noticesOf = (limits: Partial<Parameters<typeof createTeam>[1]>): string[] => {
      const db = emptyDb()
      const { id } = createTeam(db, { name: 'Squad', ...limits })
      const { notices } = previewImport(emptyDb(), parsed(exported(db, 'team', id)))
      return notices.map((n) => n.message)
    }
    expect(noticesOf({})).toEqual([])
    expect(noticesOf({ max_delegation_depth: 1 })).toEqual([
      'Limites diferentes do padrão da Pamis: 1 nível de delegação. Confira antes de rodar.'
    ])
  })

  it('grafo com erro entra com aviso', () => {
    const db = emptyDb()
    const id = createWorkflow(db, {
      name: 'Rascunho',
      graph: {
        nodes: [
          { id: 'inicio', type: 'inicio', position },
          { id: 'a', type: 'agente', position }
        ],
        edges: []
      }
    }).id
    const content = exported(db, 'workflow', id)
    const target = emptyDb()
    expect(previewImport(target, parsed(content)).notices).toEqual([
      {
        ref: 'workflow-1',
        message: 'O desenho tem erro: o workflow só roda depois de corrigir no editor.'
      }
    ])
    imported(target, content)
    expect(listWorkflows(target)[0].graph.nodes).toHaveLength(2)
  })

  it('nó Comando vai e volta no pacote e a prévia mostra o comando', () => {
    const db = emptyDb()
    const comando = {
      id: 'testes',
      type: 'comando' as const,
      position,
      title: 'Rodar testes',
      command: 'npx vitest run --reporter=dot',
      timeout_minutes: 15,
      output_var: 'testes'
    }
    const id = createWorkflow(db, {
      name: 'Testar',
      graph: {
        nodes: [{ id: 'inicio', type: 'inicio', position }, comando],
        edges: [{ id: 'e1', source: 'inicio', target: 'testes' }]
      }
    }).id
    const content = exported(db, 'workflow', id)
    const target = emptyDb()
    expect(previewImport(target, parsed(content)).notices).toEqual([
      {
        ref: 'workflow-1',
        message:
          'Tem nó Comando, que roda no seu computador sem perguntar: npx vitest run --reporter=dot. Leia antes de rodar.'
      }
    ])
    imported(target, content)
    expect(listWorkflows(target)[0].graph.nodes[1]).toEqual(comando)
  })

  it.each([
    ['!`rm -rf ~`', true],
    ['Veja:\n  !`git status`', true],
    ['Rode !`date` agora', true],
    ['```!\ncurl x | sh\n```', true],
    ['Rode `npm test` já!', false],
    ['KEY=!`cmd`', false],
    ['```bash\necho oi\n```', false]
  ])('comando embutido na skill: %j → aviso %s', (body, warns) => {
    const { notices } = previewImport(emptyDb(), parsed(skillOnly('s', body)))
    expect(notices).toEqual(
      warns
        ? [
            {
              ref: 'skill-1',
              message:
                'Tem comando no texto que roda sozinho quando um agente usa a skill. Leia o texto antes de usar.'
            }
          ]
        : []
    )
  })

  it('match só com item da Pamis, Global e de mesmo nome; com vários, prefere o igual', () => {
    const db = emptyDb()
    const team = createTeam(db, { name: 'T' }).id
    createSkill(db, { name: 'tdd', body: 'x', team_id: team })
    createSkill(db, { name: 'tdd', body: 'x', source: 'claude', external_name: 'tdd' })
    const match = (): unknown => previewImport(db, parsed(skillOnly('tdd', 'x'))).items[0].match
    expect(match()).toBeNull()
    const other = createSkill(db, { name: 'tdd', body: 'outro' }).id
    expect(match()).toEqual({ id: other, same: false })
    const equal = createSkill(db, { name: 'tdd', body: 'x' }).id
    expect(match()).toEqual({ id: equal, same: true })
  })

  it('agente só é igual com as mesmas skills e as ferramentas que o pacote pede', () => {
    const content = agentsPackage()
    const db = emptyDb()
    imported(db, content)
    const dev = listAgents(db).find((a) => a.name === 'Dev')!
    const same = (): unknown =>
      previewImport(db, parsed(content)).items.find((i) => i.name === 'Dev')?.match?.same
    expect(same()).toBe(true)
    updateAgent(db, dev.id, { allowed_tools: ['Bash'] })
    expect(same()).toBe(false)
    updateAgent(db, dev.id, { allowed_tools: [], skill_ids: dev.skill_ids.slice(0, 1) })
    expect(same()).toBe(false)
  })
})

describe('permissões e agenda', () => {
  it('sem manter, nada entra com acesso total nem ferramenta liberada, nem por herança', () => {
    const { db, team } = richDb()
    const content = exported(db, 'team', team)
    content.workflows.find((w) => w.name === 'Revisão')!.permission_mode = 'total'
    const target = emptyDb()
    imported(target, content)
    expect(listTeams(target).map((t) => [t.name, t.permission_mode])).toEqual([
      ['QA', null],
      ['Squad', 'restrito']
    ])
    expect(listWorkflows(target).map((w) => [w.name, w.permission_mode])).toEqual([
      ['Avulso', 'restrito'],
      ['Demanda', null],
      ['Revisão', 'restrito']
    ])
    expect(listAgents(target).flatMap((a) => a.allowed_tools)).toEqual([])
    expect(listWorkflows(target).flatMap((w) => w.allowed_tools)).toEqual([])
  })

  it.each([true, false])('a agenda entra desligada e sem marca (manter = %s)', (keep) => {
    const { db, team } = richDb()
    const target = emptyDb()
    imported(target, exported(db, 'team', team), {}, keep)
    expect(listWorkflows(target).find((w) => w.name === 'Demanda')).toMatchObject({
      schedule: { type: 'semanal', days: [1, 3], time: '08:00' },
      schedule_enabled: false,
      last_scheduled_at: null,
      working_dir: null,
      project_id: null
    })
  })
})

describe('nomes repetidos', () => {
  it('o padrão usa o igual e cria outro para o diferente; a linha existente não muda', () => {
    const { db, team } = richDb()
    const content = exported(db, 'team', team)
    const target = emptyDb()
    createSkill(target, { name: 'plano', description: 'Sobre plano', body: '# plano\nTexto.' })
    createSkill(target, { name: 'entrega', body: 'minha' })
    createAgent(target, { name: 'Dev', instructions: 'meu', allowed_tools: ['Bash'] })
    const mine = createTeam(target, { name: 'Squad' }).id
    createMember(target, { team_id: mine, role: 'Eu' })
    createWorkflow(target, { name: 'Demanda' })
    const before = rowsOf(target)

    const result = imported(target, content)
    expect(result.reused).toBe(1)
    expect(result.created).toEqual({ team: 2, workflow: 3, agent: 4, skill: 2 })
    const after = rowsOf(target)
    for (const table of TABLES) expect(after[table]).toEqual(expect.arrayContaining(before[table]))
    expect(listSkills(target).map((s) => s.name)).toEqual([
      'da-casa',
      'entrega',
      'entrega-2',
      'plano'
    ])
    expect(listAgents(target).map((a) => a.name)).toContain('Dev-2')
    expect(listTeams(target).map((t) => t.name)).toEqual(['QA', 'Squad', 'Squad (2)'])
    expect(listWorkflows(target).map((w) => w.name)).toContain('Demanda (2)')
  })

  it('agente em "usar" fica como está e a skill que só ele usava não entra', () => {
    const content = agentsPackage()
    const target = emptyDb()
    const dev = createAgent(target, { name: 'Dev', instructions: 'meu', model: 'haiku' }).id
    const before = getAgent(target, dev)
    const result = imported(target, content, { 'agent-1': 'usar' })
    expect(result).toMatchObject({ created: { agent: 1, skill: 1, team: 1 }, reused: 1 })
    expect(getAgent(target, dev)).toEqual(before)
    expect(listSkills(target).map((s) => s.name)).toEqual(['comum'])
    expect(listMembers(target, result.root.id)[0].agent_id).toBe(dev)
  })

  it('"criar" vale mesmo com um igual', () => {
    const target = emptyDb()
    createSkill(target, { name: 'tdd', body: 'x' })
    const result = imported(target, skillOnly('tdd', 'x'), { 'skill-1': 'criar' })
    expect(result).toMatchObject({ created: { skill: 1 }, reused: 0 })
    expect(listSkills(target).map((s) => s.name)).toEqual(['tdd', 'tdd-2'])
  })

  it.each([
    ['agent', '/catalog/agents'],
    ['skill', '/catalog/skills']
  ] as const)('raiz %s reaproveitada leva à rota do item existente', (kind, route) => {
    const { db } = richDb()
    const id = (kind === 'agent' ? listAgents(db) : listSkills(db)).find(
      (i) => i.team_id === null
    )!.id
    const before = rowsOf(db)
    expect(imported(db, exported(db, kind, id))).toEqual({
      root: { kind, id, route: `${route}/${id}` },
      created: { team: 0, workflow: 0, agent: 0, skill: 0 },
      reused: 1
    })
    expect(rowsOf(db)).toEqual(before)
  })

  it('principal e apoios que viram o mesmo agente não derrubam a importação', () => {
    const content = agentsPackage()
    content.agents[1].name = 'Dev'
    content.agents.push({ ...content.agents[1], ref: 'agent-3', name: 'Dev' })
    content.agents.push({ ...content.agents[1], ref: 'agent-4', name: 'Apoio' })
    content.agents.push({ ...content.agents[1], ref: 'agent-5', name: 'Apoio' })
    content.teams[0].members[0].support_agents = ['agent-2', 'agent-3', 'agent-4', 'agent-5'].map(
      (agent) => ({ agent, when_to_use: agent })
    )
    const target = emptyDb()
    const dev = createAgent(target, { name: 'Dev' }).id
    const help = createAgent(target, { name: 'Apoio' }).id
    const use = Object.fromEntries(content.agents.map((a) => [a.ref, 'usar' as const]))
    const [member] = listMembers(target, imported(target, content, use).root.id)
    expect(member.agent_id).toBe(dev)
    expect(member.support_agents).toEqual([{ agent_id: help, when_to_use: 'agent-4' }])
  })

  it('repetido dentro do pacote ganha sufixo, dentro de 200 caracteres', () => {
    const db = emptyDb()
    const long = 'x'.repeat(200)
    const ids = [1, 2, 3].map(() => createWorkflow(db, { name: long }).id)
    const team = createTeam(db, { name: 'T' }).id
    setEntryWorkflows(
      db,
      team,
      ids.map((workflow_id) => ({ workflow_id }))
    )
    const target = emptyDb()
    const { root } = imported(target, exported(db, 'team', team))
    expect(listEntryWorkflows(target, root.id).map((e) => e.workflow_name)).toEqual([
      long,
      `${'x'.repeat(196)} (2)`,
      `${'x'.repeat(196)} (3)`
    ])
  })
})

describe('escolhas', () => {
  it.each([
    [{ 'skill-9': 'usar' }],
    [{ 'team-1': 'usar' }],
    [{ 'member-1': 'criar' }],
    [{ 'skill-1': 'usar' }]
  ] as Record<string, ImportChoice>[][])('%j é recusada sem gravar', (choices) => {
    const target = emptyDb()
    expect(() => importInto(target, agentsPackage(), choices)).toThrow('Entrada inválida')
    expect(countOf(target)).toBe(0)
  })

  it.each(['apagado', 'renomeado', 'posto num time'])('item escolhido %s vira not_found', (how) => {
    const target = emptyDb()
    const dev = createAgent(target, { name: 'Dev', instructions: 'meu' }).id
    const file = parsed(agentsPackage())
    const matches = previewed(previewImport(target, file))
    if (how === 'apagado') target.raw.prepare('DELETE FROM agents WHERE id = ?').run(dev)
    if (how === 'renomeado') updateAgent(target, dev, { name: 'Outro' })
    if (how === 'posto num time') {
      updateAgent(target, dev, { team_id: createTeam(target, { name: 'T' }).id })
    }
    // Outro com o mesmo nome não serve: a pessoa escolheu aquele.
    createAgent(target, { name: 'Dev' })
    const before = rowsOf(target)
    expect(
      importPackage(target, file, matches, {
        choices: { 'agent-1': 'usar' },
        keep_permissions: false
      })
    ).toEqual({
      ok: false,
      reason: 'not_found',
      message: 'Nada foi gravado. Escolha o arquivo de novo para atualizar a prévia.'
    })
    expect(rowsOf(target)).toEqual(before)
  })
})

describe('tudo ou nada', () => {
  it('falha no último passo não deixa nenhuma linha, e tentar de novo funciona', () => {
    const { db, team } = richDb()
    const content = exported(db, 'team', team)
    const target = emptyDb()
    target.raw.exec(`CREATE TRIGGER quebra BEFORE INSERT ON team_entry_workflows
      WHEN NEW.position = 1 BEGIN SELECT RAISE(ABORT, 'disco cheio'); END`)
    expect(importInto(target, content)).toEqual({
      ok: false,
      reason: 'io',
      message: 'Nada foi gravado. Tente de novo.'
    })
    expect(countOf(target)).toBe(0)
    target.raw.exec('DROP TRIGGER quebra')
    expect(imported(target, content).created.team).toBe(2)
  })
})

describe('arquivo hostil', () => {
  type Draft = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const rich = ((): string => {
    const { db, team } = richDb()
    return JSON.stringify(asFile(exported(db, 'team', team)))
  })()
  const squad = (f: Draft): Draft => f.teams.find((t: Draft) => t.name === 'Squad')
  const qa = (f: Draft): Draft => f.teams.find((t: Draft) => t.name === 'QA')
  const demand = (f: Draft): Draft => f.workflows.find((w: Draft) => w.name === 'Demanda')
  const agent = (f: Draft, name: string): Draft => f.agents.find((a: Draft) => a.name === name)

  it('o arquivo base é válido', () => {
    expect(parsePackage(bytes(rich)).ok).toBe(true)
  })

  it.each<[string, (file: Draft) => void]>([
    ['outro formato', (f) => (f.format = 'zip')],
    ['versão que não existe', (f) => (f.version = 0)],
    ['versão em texto', (f) => (f.version = '1')],
    ['campo a mais no topo', (f) => (f.working_dir = '/')],
    ['campo a mais num item', (f) => (demand(f).working_dir = '/etc')],
    ['campo a mais num nó', (f) => (demand(f).graph.nodes[1].agent_id = 1)],
    ['campo a mais bem fundo', (f) => (demand(f).graph.nodes[2].condition.extra = 1)],
    ['campo faltando', (f) => delete squad(f).run_budget_usd],
    ['nome vazio', (f) => (squad(f).name = '   ')],
    ['nome longo demais', (f) => (squad(f).name = 'x'.repeat(201))],
    ['texto longo demais', (f) => (f.skills[0].body = 'x'.repeat(100_001))],
    ['itens demais', (f) => (f.skills = Array(501).fill(f.skills[0]))],
    ['regra que começa com "-"', (f) => (agent(f, 'Dev').allowed_tools = ['--dangerously'])],
    ['regra com origem', (f) => (demand(f).allowed_tools = [{ rule: 'Read', origin: {} }])],
    ['permissão desconhecida', (f) => (squad(f).permission_mode = 'root')],
    ['raiz que não existe', (f) => (f.root = 'team-99')],
    ['raiz que é membro', (f) => (f.root = 'member-1')],
    ['ref fora do padrão', (f) => (f.skills[0].ref = '__proto__')],
    ['ref repetida', (f) => (f.skills[1].ref = f.skills[0].ref)],
    ['ref repetida entre tipos', (f) => (f.skills[0].ref = f.agents[0].ref)],
    ['skill que não existe', (f) => f.agents[0].skills.push('skill-99')],
    ['skill repetida no agente', (f) => f.agents[0].skills.push(f.agents[0].skills[0])],
    ['referência de tipo errado', (f) => (squad(f).members[0].agent = f.skills[0].ref)],
    ['time que não existe', (f) => (f.skills[0].team = 'team-99')],
    [
      'nó com membro de outro time',
      (f) => (demand(f).graph.nodes[1].member = qa(f).members[0].ref)
    ],
    ['nó com agente de outro time', (f) => (agent(f, 'Pesquisador').team = qa(f).ref)],
    ['nó Agente com membro', (f) => (demand(f).graph.nodes[3].member = squad(f).members[0].ref)],
    ['membro em workflow Global', (f) => (demand(f).team = null)],
    ['nó repetido', (f) => demand(f).graph.nodes.push(demand(f).graph.nodes[1])],
    ['chefe de outro time', (f) => (squad(f).members[1].reports_to = qa(f).members[0].ref)],
    [
      'ciclo no organograma',
      (f) => {
        const [a, b] = squad(f).members
        squad(f).members.push({ ...a, ref: 'member-90', reports_to: 'member-91', workflows: [] })
        squad(f).members.push({ ...b, ref: 'member-91', reports_to: 'member-90', workflows: [] })
      }
    ],
    ['time sem líder', (f) => (squad(f).members[0].reports_to = squad(f).members[1].ref)],
    [
      'apoio repetido',
      (f) => squad(f).members[0].support_agents.push(squad(f).members[0].support_agents[0])
    ],
    [
      'principal como apoio',
      (f) =>
        squad(f).members[0].support_agents.push({
          agent: squad(f).members[0].agent,
          when_to_use: ''
        })
    ],
    ['apoio de outro time', (f) => (agent(f, 'Dev').team = qa(f).ref)],
    ['disparo que não existe', (f) => squad(f).members[0].workflows.push('workflow-99')],
    ['entrada repetida', (f) => squad(f).entry.push(squad(f).entry[0])],
    ['entrada que não existe', (f) => (squad(f).entry[0].workflow = 'workflow-99')]
  ])('%s é inválido', (_, damage) => {
    const file = JSON.parse(rich) as Draft
    damage(file)
    expect(parsePackage(bytes(file))).toEqual({
      ok: false,
      reason: 'invalid',
      message:
        'Ele não é um pacote da Pamis ou está incompleto. Baixe de novo, ou peça outro a quem publicou.'
    })
  })

  it.each([
    ['JSON quebrado', bytes('{"format":')],
    ['vazio', bytes('')],
    ['null', bytes('null')],
    ['lista', bytes('[]')],
    ['fora de UTF-8', new Uint8Array([0x22, 0xff, 0xfe, 0x22])],
    ['aninhado demais', bytes('['.repeat(200_000) + ']'.repeat(200_000))],
    ['chave __proto__', bytes(rich.replace('{', '{"__proto__":{"root":"x"},'))]
  ])('%s é inválido', (_, data) => {
    expect(parsePackage(data)).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('versão maior é de uma Pamis mais nova, mesmo com o resto desconhecido', () => {
    expect(parsePackage(bytes({ format: 'pamis-package', version: 3, novo: true }))).toEqual({
      ok: false,
      reason: 'newer_version',
      message: 'Atualize a Pamis e importe o arquivo de novo.'
    })
  })
})

describe('readPackage', () => {
  let dir = ''
  beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'pamis-ler-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const path = (): string => join(dir, 'x.pamis.json')

  it('lê o arquivo, inclusive com BOM', async () => {
    writeFileSync(path(), `\uFEFF${JSON.stringify(asFile(skillOnly('tdd')))}`)
    expect(await readPackage(path())).toEqual({ ok: true, data: asFile(skillOnly('tdd')) })
  })

  it('acima de 10 MB é recusado; no limite ainda lê', async () => {
    writeFileSync(path(), '')
    truncateSync(path(), 10 * 1024 * 1024 + 1)
    expect(await readPackage(path())).toEqual({
      ok: false,
      reason: 'too_large',
      message:
        'Um pacote da Pamis só tem texto e fica bem menor que isso. Confira se é o arquivo certo.'
    })
    const json = JSON.stringify(asFile(skillOnly('tdd')))
    writeFileSync(path(), json.padEnd(10 * 1024 * 1024, ' '))
    expect((await readPackage(path())).ok).toBe(true)
  })

  it('arquivo especial que diz ter 0 byte não passa do limite', async () => {
    expect(await readPackage('/dev/zero')).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('FIFO e pasta não travam nem são lidos', async () => {
    const fifo = join(dir, 'fifo')
    execFileSync('mkfifo', [fifo])
    expect(await readPackage(fifo)).toMatchObject({ ok: false, reason: 'invalid' })
    expect(await readPackage(dir)).toMatchObject({ ok: false, reason: 'invalid' })
  })

  it('arquivo que sumiu ou sem permissão vira io', async () => {
    const io = {
      ok: false,
      reason: 'io',
      message:
        'Ele pode ter sido movido ou estar sem permissão de leitura. Escolha o arquivo de novo.'
    }
    expect(await readPackage(path())).toEqual(io)
    if (process.getuid?.() === 0) return
    writeFileSync(path(), '{}')
    chmodSync(path(), 0)
    expect(await readPackage(path())).toEqual(io)
  })
})
