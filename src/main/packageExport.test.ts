import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'
import type { WorkflowGraph, WorkflowNode } from '@shared/types'
import type { PackageKind, PackageNotice, PackageResult } from '@shared/packageTypes'
import { discoverClaude, parseToolList, type DiscoveryFs } from './claudeDiscovery'
import { buildPackage, packageBytes, packageFileName, type BuiltPackage } from './packageExport'
import { parsePackage } from './packageFile'
import { createMember, createTeam, ensureTeamSchema, setEntryWorkflows } from './teamQueries'
import { createAgent, createSkill, createWorkflow, ensureWorkflowSchema } from './workflowQueries'
import type { SqliteLike } from './tagQueries'

let raw: DatabaseSync
let db: SqliteLike
let claudeFiles: Record<string, string>

beforeEach(() => {
  raw = new DatabaseSync(':memory:')
  raw.exec(`
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
    INSERT INTO projects (name) VALUES ('Projeto secreto');
  `)
  db = {
    prepare: (sql) => raw.prepare(sql),
    transaction: (fn) => () => fn()
  }
  ensureWorkflowSchema(db)
  ensureTeamSchema(db)
  claudeFiles = {}
})

const memoryFs: DiscoveryFs = {
  readDir: (path) => [
    ...new Set(
      Object.keys(claudeFiles)
        .filter((f) => f.startsWith(`${path}/`))
        .map((f) => f.slice(path.length + 1).split('/')[0])
    )
  ],
  readFile: (path) => claudeFiles[path] ?? null,
  realPath: (path) => path
}

const build = (kind: PackageKind, id: number): ReturnType<typeof buildPackage> =>
  buildPackage(
    db,
    { found: discoverClaude({ home: '/home/ana', projects: [], fs: memoryFs }), fs: memoryFs },
    { kind, id }
  )

function built(kind: PackageKind, id: number): BuiltPackage {
  const result = build(kind, id)
  if (!result.ok) throw new Error(result.message)
  return result.data
}

const START: WorkflowNode = { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } }

const graphOf = (...nodes: Partial<WorkflowNode>[]): WorkflowGraph => ({
  nodes: [
    START,
    ...nodes.map((n, i) => ({
      id: `n${i + 1}`,
      type: 'agente' as const,
      position: { x: 280 * (i + 1), y: 0 },
      prompt: 'Faça.',
      ...n
    }))
  ],
  edges: nodes.map((_, i) => ({
    id: `e${i + 1}`,
    source: i === 0 ? 'inicio' : `n${i}`,
    target: `n${i + 1}`
  }))
})

const names = (items: { name: string }[]): string[] => items.map((i) => i.name)
const messages = (notices: PackageNotice[]): string[] => notices.map((n) => n.message)

function keysOf(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, found)
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key)
      keysOf(inner, found)
    }
  }
  return found
}

const FORBIDDEN_KEYS = [
  'working_dir',
  'project_id',
  'origin',
  'external_name',
  'team_id',
  'agent_id',
  'member_id',
  'skill_ids',
  'workflow_id',
  'workflow_ids',
  'reports_to_member_id',
  'last_scheduled_at',
  'created_at',
  'updated_at'
]

/** O squad dono (2 membros) dispara um workflow do squad QA, que tem outro workflow só dele. */
function squads(): { squad: number; main: number; qa: number; shared: number; other: number } {
  const skill = (name: string): number => createSkill(db, { name, body: `# ${name}` }).id
  const agent = (name: string, skillIds: number[] = []): number =>
    createAgent(db, { name, instructions: `Seja ${name}.`, skill_ids: skillIds }).id

  const qa = createTeam(db, { name: 'Squad QA', working_dir: '/srv/qa' }).id
  const qaAgent = agent('Testador', [skill('roteiro')])
  const shared = createWorkflow(db, { name: 'Validar entrega', team_id: qa }).id
  const other = createWorkflow(db, { name: 'Auditoria interna', team_id: qa }).id
  const tester = createMember(db, {
    team_id: qa,
    role: 'QA',
    agent_id: qaAgent,
    workflow_ids: [shared, other]
  }).id
  raw
    .prepare('UPDATE workflows SET graph = ? WHERE id = ?')
    .run(JSON.stringify(graphOf({ type: 'membro', member_id: tester })), shared)
  setEntryWorkflows(db, qa, [{ workflow_id: other }, { workflow_id: shared }])

  const squad = createTeam(db, {
    name: 'Squad Full-stack',
    color: '#1677ff',
    working_dir: '/home/ana/cliente',
    default_model: 'opus',
    permission_mode: 'total'
  }).id
  const lead = createMember(db, {
    team_id: squad,
    role: 'Tech Lead',
    agent_id: agent('Líder', [skill('plano')]),
    support_agents: [{ agent_id: agent('Pesquisador'), when_to_use: 'Dúvida de API' }]
  }).id
  createMember(db, {
    team_id: squad,
    role: 'Back-end',
    agent_id: agent('Dev', [skill('tdd')]),
    reports_to_member_id: lead,
    workflow_ids: [shared],
    iterative: true
  })
  const main = createWorkflow(db, {
    name: 'Demanda',
    team_id: squad,
    project_id: 1,
    working_dir: '/home/ana/cliente/app',
    schedule: { type: 'diario', time: '08:00' },
    schedule_enabled: true,
    allowed_tools: [
      { rule: 'Read' },
      { rule: 'Bash(ls /home/ana)', origin: { run_id: 7, feed_item_id: 9, at: '2026-12-01' } }
    ],
    graph: graphOf({ type: 'membro', member_id: lead, skill_ids: [skill('entrega')] })
  }).id
  setEntryWorkflows(db, squad, [{ workflow_id: main, mode: 'isolado' }])
  return { squad, main, qa, shared, other }
}

describe('exportar uma skill', () => {
  it('leva só ela', () => {
    createSkill(db, { name: 'outra' })
    const id = createSkill(db, { name: 'tdd', description: 'Teste primeiro', body: '# TDD' }).id
    const { content, preview } = built('skill', id)
    expect(content).toEqual({
      root: 'skill-1',
      teams: [],
      workflows: [],
      agents: [],
      skills: [
        { ref: 'skill-1', team: null, name: 'tdd', description: 'Teste primeiro', body: '# TDD' }
      ]
    })
    const root = { ref: 'skill-1', kind: 'skill', name: 'tdd', description: 'Teste primeiro' }
    expect(preview).toEqual({ root, items: [root], notices: [] })
  })
})

describe('exportar um agente', () => {
  it('leva ele e as skills vinculadas, e o time some quando não vai no pacote', () => {
    const team = createTeam(db, { name: 'Squad' }).id
    const a = createSkill(db, { name: 'a', team_id: team }).id
    createSkill(db, { name: 'solta' })
    const b = createSkill(db, { name: 'b' }).id
    const id = createAgent(db, {
      name: 'Dev',
      team_id: team,
      description: 'Programa',
      instructions: 'Programe.',
      model: 'sonnet',
      allowed_tools: ['Read', 'Edit'],
      skill_ids: [b, a]
    }).id
    const { content } = built('agent', id)
    expect(content.agents).toEqual([
      {
        ref: 'agent-1',
        team: null,
        name: 'Dev',
        description: 'Programa',
        instructions: 'Programe.',
        model: 'sonnet',
        allowed_tools: ['Read', 'Edit'],
        skills: ['skill-1', 'skill-2']
      }
    ])
    expect(content.skills.map((s) => [s.ref, s.name, s.team])).toEqual([
      ['skill-1', 'a', null],
      ['skill-2', 'b', null]
    ])
    expect(content.root).toBe('agent-1')
  })
})

describe('exportar um workflow', () => {
  it('sem nó Membro, leva agentes e skills dos nós e sai Global com o que herdava do time', () => {
    const team = createTeam(db, {
      name: 'Squad',
      default_model: 'opus',
      permission_mode: 'total'
    }).id
    const inner = createSkill(db, { name: 'do-agente' }).id
    const agent = createAgent(db, { name: 'Dev', skill_ids: [inner] }).id
    const step = createSkill(db, { name: 'do-passo' }).id
    const id = createWorkflow(db, {
      name: 'Solo',
      team_id: team,
      graph: graphOf({ agent_id: agent, skill_ids: [step] }, { type: 'fim' })
    }).id
    const { content } = built('workflow', id)
    expect(content.teams).toEqual([])
    expect(content.workflows[0]).toMatchObject({
      team: null,
      default_model: 'opus',
      permission_mode: 'total'
    })
    expect(content.workflows[0].graph.nodes[1]).toEqual({
      id: 'n1',
      type: 'agente',
      position: { x: 280, y: 0 },
      prompt: 'Faça.',
      agent: 'agent-1',
      skills: ['skill-2']
    })
    expect(names(content.skills)).toEqual(['do-agente', 'do-passo'])
  })

  it('o modelo e a permissão do próprio workflow vencem os do time', () => {
    const team = createTeam(db, {
      name: 'Squad',
      default_model: 'opus',
      permission_mode: 'total'
    }).id
    const id = createWorkflow(db, {
      name: 'Solo',
      team_id: team,
      default_model: 'haiku',
      permission_mode: 'restrito'
    }).id
    expect(built('workflow', id).content.workflows[0]).toMatchObject({
      default_model: 'haiku',
      permission_mode: 'restrito'
    })
  })

  it('com nó Membro, leva o time só com o organograma e avisa do disparo retirado', () => {
    const { shared } = squads()
    const { content, preview } = built('workflow', shared)
    expect(names(content.workflows)).toEqual(['Validar entrega'])
    expect(content.workflows[0].team).toBe('team-1')
    expect(content.workflows[0].graph.nodes[1].member).toBe('member-1')
    expect(content.teams).toHaveLength(1)
    expect(content.teams[0]).toMatchObject({ name: 'Squad QA', entry: [] })
    expect(content.teams[0].members[0]).toMatchObject({
      role: 'QA',
      agent: 'agent-1',
      workflows: ['workflow-1']
    })
    expect(names(content.agents)).toEqual(['Testador'])
    expect(names(content.skills)).toEqual(['roteiro'])
    expect(preview.notices).toEqual([
      {
        ref: null,
        message:
          'O time Squad QA não leva os disparos destes workflows, que ficaram fora do pacote: Auditoria interna.'
      }
    ])
  })

  it('mantém o texto, a agenda e os limites, e tira a regra que veio de "Sempre permitir"', () => {
    const { main } = squads()
    const { content } = built('workflow', main)
    expect(content.workflows[0]).toMatchObject({
      name: 'Demanda',
      schedule: { type: 'diario', time: '08:00' },
      schedule_enabled: true,
      allowed_tools: ['Read'],
      default_model: null,
      permission_mode: null
    })
  })

  it('ferramenta com comando ou caminho vira aviso; nome puro e "Sempre permitir", não', () => {
    const agent = createAgent(db, { name: 'Dev', allowed_tools: ['Bash(ls /home/ana)'] }).id
    const plain = createAgent(db, { name: 'QA' }).id
    const origin = { run_id: 7, feed_item_id: 9, at: '2026-12-01' }
    const workflow = (allowed_tools: { rule: string; origin?: typeof origin }[]): number =>
      createWorkflow(db, {
        name: 'Demanda',
        allowed_tools,
        graph: graphOf({ agent_id: agent }, { agent_id: plain })
      }).id
    const notice = (ref: string, rules: string): { ref: string; message: string } => ({
      ref,
      message: `Ferramentas com comando ou caminho: ${rules}. Confira antes de publicar.`
    })
    const fromAgent = notice('agent-1', 'Bash(ls /home/ana)')
    const rules = [{ rule: 'Read' }, { rule: 'Bash(npm test)' }, { rule: 'Edit(/srv/**)' }]
    expect(built('workflow', workflow(rules)).preview.notices).toEqual([
      notice('workflow-1', 'Bash(npm test), Edit(/srv/**)'),
      fromAgent
    ])
    expect(built('workflow', workflow([{ rule: 'Read' }])).preview.notices).toEqual([fromAgent])
    expect(
      built('workflow', workflow([{ rule: 'Bash(npm test)', origin }])).preview.notices
    ).toEqual([fromAgent])
  })

  it('nó que aponta para item apagado sai sem a referência, com um aviso por workflow', () => {
    const team = createTeam(db, { name: 'Squad' }).id
    const skill = createSkill(db, { name: 'viva' }).id
    const id = createWorkflow(db, {
      name: 'Quebrado',
      team_id: team,
      graph: graphOf({ agent_id: 999, skill_ids: [998, skill] }, { type: 'membro', member_id: 997 })
    }).id
    const { content, preview } = built('workflow', id)
    const [, agentNode, memberNode] = content.workflows[0].graph.nodes
    expect(agentNode).not.toHaveProperty('agent')
    expect(agentNode.skills).toEqual(['skill-1'])
    expect(memberNode).not.toHaveProperty('member')
    expect(preview.notices).toEqual([
      {
        ref: 'workflow-1',
        message:
          'Um passo usa agente, membro ou skill que não existe mais. Ele vai sem essa ligação.'
      }
    ])
  })
})

describe('exportar um time', () => {
  it('leva organograma, entrada, agentes principais e de apoio, skills e workflows', () => {
    const { squad } = squads()
    const { content, preview } = built('team', squad)
    const root = content.teams.find((t) => t.ref === content.root)
    expect(root).toMatchObject({
      name: 'Squad Full-stack',
      color: '#1677ff',
      default_model: 'opus',
      permission_mode: 'total',
      entry: [{ workflow: 'workflow-2', mode: 'isolado', enabled: true }]
    })
    expect(root?.members).toEqual([
      expect.objectContaining({
        ref: 'member-2',
        role: 'Tech Lead',
        agent: 'agent-2',
        reports_to: null,
        workflows: [],
        support_agents: [{ agent: 'agent-3', when_to_use: 'Dúvida de API' }]
      }),
      expect.objectContaining({
        ref: 'member-3',
        role: 'Back-end',
        agent: 'agent-4',
        reports_to: 'member-2',
        iterative: true,
        workflows: ['workflow-1']
      })
    ])
    expect(names(content.agents)).toEqual(['Testador', 'Líder', 'Pesquisador', 'Dev'])
    expect(names(content.skills).sort()).toEqual(['entrega', 'plano', 'roteiro', 'tdd'])
    expect(preview.root).toMatchObject({
      kind: 'team',
      name: 'Squad Full-stack',
      description: '2 membros e 1 workflow de entrada'
    })
    expect(preview.items).toContainEqual(preview.root)
    expect(preview.items).toHaveLength(2 + 2 + 4 + 4)
  })

  it('[workflow 16] o disparo de outro time leva aquele time só com o organograma', () => {
    const { squad } = squads()
    const { content, preview } = built('team', squad)
    expect(names(content.workflows)).toEqual(['Validar entrega', 'Demanda'])
    const qa = content.teams.find((t) => t.name === 'Squad QA')
    expect(qa).toMatchObject({ ref: 'team-1', entry: [] })
    expect(qa?.members[0].workflows).toEqual(['workflow-1'])
    expect(content.workflows[0].team).toBe('team-1')
    expect(preview.items.find((i) => i.name === 'Squad QA')?.description).toBe('1 membro')
    expect(messages(preview.notices)).toEqual([
      'O time Squad QA não leva os disparos destes workflows, que ficaram fora do pacote: Auditoria interna.'
    ])
  })

  it('leva os workflows do time que não estão na entrada nem em disparo', () => {
    const team = createTeam(db, { name: 'Squad', default_model: 'opus' }).id
    createWorkflow(db, { name: 'Avulso', team_id: team })
    const outside = createWorkflow(db, { name: 'De entrada' }).id
    setEntryWorkflows(db, team, [{ workflow_id: outside, enabled: false }])
    const { content } = built('team', team)
    expect(content.workflows.map((w) => [w.name, w.team, w.default_model])).toEqual([
      ['Avulso', 'team-1', null],
      ['De entrada', null, null]
    ])
    expect(content.teams[0].entry).toEqual([
      { workflow: 'workflow-2', mode: 'cadeia', enabled: false }
    ])
  })

  it('agente e skill mantêm a ligação só com time que está no pacote', () => {
    const team = createTeam(db, { name: 'Squad' }).id
    const away = createTeam(db, { name: 'Outro' }).id
    const own = createSkill(db, { name: 'daqui', team_id: team }).id
    const foreign = createSkill(db, { name: 'de-fora', team_id: away }).id
    const agent = createAgent(db, { name: 'Dev', team_id: team, skill_ids: [own, foreign] }).id
    createMember(db, { team_id: team, role: 'Dev', agent_id: agent })
    const { content } = built('team', team)
    expect(content.agents[0].team).toBe('team-1')
    expect(content.skills.map((s) => s.team)).toEqual(['team-1', null])
  })

  it('agente e skill de um time usados por outro saem Globais, senão a importação recusaria', () => {
    const { squad, shared } = squads()
    const skill = createSkill(db, { name: 'do-squad', team_id: squad }).id
    const agent = createAgent(db, { name: 'do-squad', team_id: squad, skill_ids: [skill] }).id
    const onlyHere = createSkill(db, { name: 'so-do-squad', team_id: squad }).id
    const own = createAgent(db, { name: 'proprio', team_id: squad, skill_ids: [onlyHere] }).id
    createMember(db, { team_id: squad, role: 'Um', agent_id: agent })
    createMember(db, { team_id: squad, role: 'Dois', agent_id: own })
    const graph = JSON.parse(
      (raw.prepare('SELECT graph FROM workflows WHERE id = ?').get(shared) as { graph: string })
        .graph
    ) as WorkflowGraph
    graph.nodes.push({ id: 'x', type: 'agente', position: { x: 9, y: 9 }, agent_id: agent })
    raw.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify(graph), shared)

    const { content } = built('team', squad)
    const teamOf = (list: { name: string; team: string | null }[], name: string): unknown =>
      list.find((i) => i.name === name)?.team
    expect(teamOf(content.agents, 'do-squad')).toBeNull()
    expect(teamOf(content.skills, 'do-squad')).toBeNull()
    expect(teamOf(content.agents, 'proprio')).toBe('team-2')
    expect(teamOf(content.skills, 'so-do-squad')).toBe('team-2')
  })

  it('os disparos retirados viram um aviso por time, sem repetir workflow', () => {
    const team = createTeam(db, { name: 'Squad' }).id
    const [a, b] = ['A', 'B'].map((name) => createWorkflow(db, { name, team_id: team }).id)
    const first = createMember(db, { team_id: team, role: 'Um', workflow_ids: [a, b] }).id
    createMember(db, { team_id: team, role: 'Dois', workflow_ids: [b] })
    const root = createWorkflow(db, {
      name: 'Raiz',
      team_id: team,
      graph: graphOf({ type: 'membro', member_id: first })
    }).id
    expect(built('workflow', root).preview.notices).toEqual([
      {
        ref: null,
        message:
          'O time Squad não leva os disparos destes workflows, que ficaram fora do pacote: A, B.'
      }
    ])
  })

  it('não leva id do banco, pasta, projeto, origem, datas nem caminho desta máquina', () => {
    const { squad } = squads()
    const { content } = built('team', squad)
    const keys = keysOf(content)
    expect(FORBIDDEN_KEYS.filter((key) => keys.has(key))).toEqual([])
    const text = JSON.stringify(content)
    expect(text).not.toContain('/home/ana')
    expect(text).not.toContain('/srv/qa')
    for (const list of [content.teams, content.workflows, content.agents, content.skills])
      for (const item of list) expect(item).not.toHaveProperty('id')
  })
})

describe('agente e skill do Claude Code', () => {
  const adoptAgent = (name: string): number =>
    createAgent(db, { name, source: 'claude', external_name: name }).id
  const adoptSkill = (name: string): number =>
    createSkill(db, { name, source: 'claude', external_name: name }).id

  it('o agente vai como cópia do texto, com o modelo e as ferramentas do arquivo', () => {
    claudeFiles['/home/ana/.claude/agents/revisor.md'] = [
      '---',
      'name: revisor',
      'description: Revisa código',
      'model: opus',
      'tools: Read, Bash(git diff:*), Read',
      '---',
      '',
      '# Revisor',
      'Revise.'
    ].join('\n')
    const id = adoptAgent('revisor')
    const { content, preview } = built('agent', id)
    expect(content.agents[0]).toEqual({
      ref: 'agent-1',
      team: null,
      name: 'revisor',
      description: 'Revisa código',
      instructions: '# Revisor\nRevise.',
      model: 'opus',
      allowed_tools: ['Read', 'Bash(git diff:*)'],
      skills: []
    })
    expect(preview.root.description).toBe('Revisa código')
    expect(preview.notices).toEqual([
      {
        ref: 'agent-1',
        message:
          'Copiado do Claude Code. Quem importar recebe um agente da Pamis, sem o limite de ferramentas do original.'
      },
      {
        ref: 'agent-1',
        message: 'Ferramentas com comando ou caminho: Bash(git diff:*). Confira antes de publicar.'
      }
    ])
    expect([...keysOf(content)]).not.toContain('source')
  })

  it('o modelo e as ferramentas gravados na Pamis valem junto com os do arquivo', () => {
    claudeFiles['/home/ana/.claude/agents/revisor.md'] =
      '---\nname: revisor\nmodel: opus\ntools: Read\n---\nRevise.'
    const id = createAgent(db, {
      name: 'revisor',
      source: 'claude',
      external_name: 'revisor',
      model: 'haiku',
      allowed_tools: ['WebFetch']
    }).id
    expect(built('agent', id).content.agents[0]).toMatchObject({
      model: 'haiku',
      allowed_tools: ['WebFetch', 'Read']
    })
  })

  it('agente sem limite de ferramentas no arquivo não ganha aviso', () => {
    claudeFiles['/home/ana/.claude/agents/livre.md'] = '---\nname: livre\n---\nFaça.'
    const { content, preview } = built('agent', adoptAgent('livre'))
    expect(content.agents[0]).toMatchObject({ model: null, allowed_tools: [] })
    expect(preview.notices).toEqual([])
  })

  it('texto de plugin e skill com outros arquivos ganham aviso', () => {
    const plugin = '/home/ana/.claude/plugins/cache/kit'
    claudeFiles['/home/ana/.claude/settings.json'] = '{"enabledPlugins":{"kit@loja":true}}'
    claudeFiles['/home/ana/.claude/plugins/installed_plugins.json'] = JSON.stringify({
      plugins: { 'kit@loja': [{ scope: 'user', installPath: plugin }] }
    })
    claudeFiles[`${plugin}/skills/pesquisa/SKILL.md`] = '---\nname: pesquisa\n---\nPesquise.'
    claudeFiles[`${plugin}/skills/pesquisa/scripts/run.sh`] = 'echo'
    const { content, preview } = built('skill', adoptSkill('kit:pesquisa'))
    expect(content.skills[0]).toMatchObject({ name: 'kit:pesquisa', body: 'Pesquise.' })
    expect(preview.notices).toEqual([
      {
        ref: 'skill-1',
        message: 'Copiada do Claude Code só com o texto. Os outros arquivos da skill não vão.'
      },
      {
        ref: 'skill-1',
        message: 'Texto de terceiros, do plugin kit. Confira a licença antes de publicar.'
      }
    ])
  })

  it('arquivo sumido recusa a exportação e diz qual é', () => {
    const agent = adoptAgent('code-reviewer')
    const id = createWorkflow(db, { name: 'Revisão', graph: graphOf({ agent_id: agent }) }).id
    expect(build('workflow', id)).toEqual({
      ok: false,
      reason: 'claude_missing',
      message:
        'O agente code-reviewer não está mais no Claude Code, então o texto dele não pode ir no pacote. Instale de novo ou troque o agente, e tente outra vez.'
    })
    expect(build('skill', adoptSkill('sumida'))).toEqual({
      ok: false,
      reason: 'claude_missing',
      message:
        'A skill sumida não está mais no Claude Code, então o texto dela não pode ir no pacote. Instale de novo ou troque a skill, e tente outra vez.'
    })
  })
})

describe('todo pacote exportado pode ser importado', () => {
  const bytesOf = (kind: PackageKind, id: number): PackageResult<Uint8Array> =>
    packageBytes(built(kind, id).content, '1.0.0')
  const LIMIT = 100_000

  it('no limite sai; o texto do Claude Code acima dele é recusado e diz o item', () => {
    const file = '/home/ana/.claude/agents/revisor.md'
    const write = (size: number): void => {
      claudeFiles[file] = `---\nname: revisor\n---\n${'a'.repeat(size)}`
    }
    write(LIMIT)
    const id = createAgent(db, {
      name: 'revisor',
      source: 'claude',
      external_name: 'revisor'
    }).id
    const ok = bytesOf('agent', id)
    expect(ok.ok && parsePackage(ok.data).ok).toBe(true)
    write(LIMIT + 1)
    expect(bytesOf('agent', id)).toEqual({
      ok: false,
      reason: 'too_large',
      message:
        'Um texto do agente revisor passa de 100.000 caracteres. Encurte o texto e tente outra vez.'
    })
  })

  it('diz a skill que vai junto, não a raiz', () => {
    const skill = createSkill(db, { name: 'enorme', body: 'a'.repeat(LIMIT + 1) }).id
    const id = createAgent(db, { name: 'Dev', skill_ids: [skill] }).id
    expect(bytesOf('agent', id)).toMatchObject({
      reason: 'too_large',
      message: expect.stringContaining('Um texto da skill enorme passa')
    })
  })

  it('o arquivo inteiro acima de 10 MB é recusado', () => {
    const skill_ids = Array.from(
      { length: 106 },
      (_, i) => createSkill(db, { name: `s${i}`, body: 'a'.repeat(LIMIT) }).id
    )
    const id = createAgent(db, { name: 'Dev', skill_ids }).id
    expect(bytesOf('agent', id)).toEqual({
      ok: false,
      reason: 'too_large',
      message: 'Com tudo o que vai junto, o arquivo passa de 10 MB. Exporte um item menor.'
    })
  })

  it('outro campo que a importação recusa também barra e diz o item', () => {
    const id = createTeam(db, { name: 'Squad', color: 'azul' }).id
    expect(bytesOf('team', id)).toEqual({
      ok: false,
      reason: 'invalid',
      message: 'Um campo do time Squad impede a importação. Confira os campos e tente outra vez.'
    })
  })

  it('ligação que a importação recusa barra sem culpar um item', () => {
    const id = createSkill(db, { name: 'tdd' }).id
    const { content } = built('skill', id)
    expect(packageBytes({ ...content, root: 'skill-9' }, '1.0.0')).toEqual({
      ok: false,
      reason: 'invalid',
      message:
        'Um dos itens tem um erro que impede a importação. Confira os itens e tente outra vez.'
    })
  })
})

describe('item que não existe', () => {
  it.each(['team', 'workflow', 'agent', 'skill'] as const)('%s vira not_found', (kind) => {
    expect(build(kind, 404)).toEqual({
      ok: false,
      reason: 'not_found',
      message: `${kind === 'skill' ? 'Ela pode ter sido excluída' : 'Ele pode ter sido excluído'} em outra janela. Feche e confira a lista.`
    })
  })
})

describe('parseToolList', () => {
  it.each([
    ['Read, Grep , Edit', ['Read', 'Grep', 'Edit']],
    ['["Read", \'Grep\']', ['Read', 'Grep']],
    ['- Read - Bash(git log -- a, b)', ['Read', 'Bash(git log -- a, b)']],
    ['Agent(a, b), Read', ['Agent(a, b)', 'Read']],
    ['*', []],
    ['', []]
  ])('%s', (value, expected) => {
    expect(parseToolList(value)).toEqual(expected)
  })
})

describe('packageFileName', () => {
  it.each([
    ['Squad Full-stack', 'squad-full-stack.pamis.json'],
    ['Revisão: código/ação', 'revisao-codigo-acao.pamis.json'],
    ['???', 'pacote.pamis.json']
  ])('%s', (name, file) => {
    expect(packageFileName(name)).toBe(file)
  })
})
