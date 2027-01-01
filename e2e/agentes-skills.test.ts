import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { api, confirmed, linear, ofAgent, ofMember, tempDir } from './fixtures'
import { at, e2eApp, edge, until, type Json } from './harness'

const app = e2eApp()
const { dir, mcp, fail, calls, waitRun, question, answer } = app
const wf = api(mcp, fail)
const home = join(dir, 'home')

let seq = 0
const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)
const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => callsOf(runId)[0])
const argAfter = (args: string[], name: string): string | undefined =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const agentsJson = (args: string[]): Json => JSON.parse(argAfter(args, '--agents') ?? '{}')
const skill = async (name: string, fields: Json = {}): Promise<number> =>
  (
    await mcp('manage_agents', {
      kind: 'skill',
      action: 'create',
      fields: { name, description: `Skill ${name}.`, body: `corpo ${name}`, ...fields }
    })
  ).id
const updateItem = (kind: string, id: number, fields: Json): Promise<Json> =>
  mcp('manage_agents', { kind, action: 'update', id, fields })
const deleteItem = (kind: string, id: number): Promise<Json> =>
  confirmed(mcp, fail, 'manage_agents', { kind, action: 'delete', id }).catch((error: Error) => ({
    error: error.message
  }))
const claudeFile = (base: string, kind: 'agents' | 'skills', name: string): void => {
  const file =
    kind === 'agents'
      ? join(base, '.claude', 'agents', `${name}.md`)
      : join(base, '.claude', 'skills', name, 'SKILL.md')
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `---\nname: ${name}\ndescription: ${name} do teste.\n---\nFaça ${name}.\n`)
}
const twoAgents = (first: Json, second: Json): Json => ({
  nodes: [
    { id: 'inicio', type: 'inicio', position: at(0) },
    { id: 'a1', type: 'agente', position: at(280), ...first },
    { id: 'q', type: 'pergunta', position: at(560), prompt: 'Seguir?', ask: 'confirmar' },
    { id: 'a2', type: 'agente', position: at(840), ...second },
    { id: 'fim', type: 'fim', position: at(1120) }
  ],
  edges: [
    edge('inicio', 'a1'),
    edge('a1', 'q'),
    edge('q', 'a2', 'sim'),
    edge('q', 'fim', 'nao'),
    edge('a2', 'fim')
  ]
})

afterEach(() => wf.cancelAll())

describe('agentes', () => {
  it('o agente local chega ao passo e a edição vale no passo seguinte', async () => {
    const g = await wf.agent('Agente G', { instructions: 'v1', model: 'claude-opus-5-6' })
    const w = await wf.write(
      'Agente duas vezes',
      twoAgents({ agent_id: g, prompt: 'um' }, { agent_id: g, prompt: 'dois', model: 'claude-sonnet-5-6' }),
      { default_model: 'claude-haiku-5-5' }
    )
    const id = await wf.run(w)
    const item = await question(id)
    await updateItem('agent', g, { instructions: 'v2' })
    await answer(item.id, 'sim')
    await waitRun(id, 'ok')

    const [first, second] = callsOf(id)
    const handle = `crafytask-agent-${g}`
    expect(argAfter(first.args, '--agent')).toBe(handle)
    expect(agentsJson(first.args)[handle].prompt).toBe('v1')
    expect(argAfter(first.args, '--model')).toBe('claude-opus-5-6')
    expect(agentsJson(second.args)[handle].prompt).toBe('v2')
    expect(argAfter(second.args, '--model')).toBe('claude-sonnet-5-6')

    const catalog = await mcp('list_workflows', {})
    expect((catalog.agents as Json[]).find((a) => a.id === g)).not.toHaveProperty('instructions')
    expect((await mcp('manage_agents', { kind: 'agent', action: 'get', id: g })).instructions).toBe(
      'v2'
    )
  })

  it('excluir agente em uso é recusado e o preview mostra onde', async () => {
    const t = await wf.team(`Time agentes ${++seq}`)
    const n = await wf.agent('No nó')
    const m = await wf.agent('Principal')
    const s = await wf.agent('De apoio')
    const l = await wf.agent('Livre')
    const w = await wf.write('Usa N', ofAgent(n, 'eco'))
    const member = await mcp('manage_teams', {
      entity: 'member',
      action: 'create',
      team_id: t,
      fields: { role: 'Usa M', responsibility: 'Testa.', agent_id: m },
      support_agents: [{ agent: s, when_to_use: 'sempre' }]
    })
    const memberWorkflow = await wf.write('Usa membro', ofMember(member.member.id, 'eco'), {
      team_id: t
    })

    const preview = async (id: number): Promise<Json> =>
      (await fail('manage_agents', { kind: 'agent', action: 'delete', id })).preview
    expect(JSON.stringify((await preview(n)).usage)).toContain('Usa N')
    expect(JSON.stringify((await preview(s)).usage)).toContain('"support":true')

    expect((await deleteItem('agent', n)).error).toContain(
      'O agente está em uso nos workflows: Usa N'
    )
    for (const id of [m, s]) {
      expect((await deleteItem('agent', id)).error).toContain('O agente está em uso pelos membros:')
    }
    const other = await fail('manage_agents', { kind: 'agent', action: 'delete', id: l })
    const crossed = await fail('manage_agents', {
      kind: 'agent',
      action: 'delete',
      id: m,
      confirm_token: other.confirm_token
    })
    expect(crossed.code).not.toBe('needs_confirmation')
    expect(await deleteItem('agent', l)).toMatchObject({ deleted: l })

    const ids = ((await mcp('list_workflows', {})).agents as Json[]).map((a) => a.id)
    expect(ids).toEqual(expect.arrayContaining([n, m, s]))
    expect(ids).not.toContain(l)
    await waitRun(await wf.run(w), 'ok')
    await waitRun(await wf.run(memberWorkflow), 'ok')
  })

  it('agente de um time não entra em workflow de outro time nem global', async () => {
    const t1 = await wf.team(`T1 ${++seq}`)
    const t2 = await wf.team(`T2 ${seq}`)
    const a = await wf.agent('Só do T1', { team_id: t1 })
    const ok = await wf.write('No T1', ofAgent(a, 'eco'), { team_id: t1 })
    for (const extra of [{ team_id: t2 }, {}]) {
      const refused = await fail('write_workflow', {
        name: 'Fora',
        graph: ofAgent(a, 'eco'),
        ...extra
      })
      expect(refused.code).toBe('validation')
      expect((refused.issues as Json[]).map((i) => i.code)).toContain('sem_agente')
    }
    const moved = await fail('write_workflow', { workflow_id: ok, team_id: t2 })
    expect((moved.issues as Json[]).map((i) => i.code)).toContain('sem_agente')
    expect((await mcp('list_workflows', { workflow_id: ok })).workflow.team_id).toBe(t1)
  })

  it('agente do Claude Code: referência, só leitura e sumiço do arquivo', async () => {
    claudeFile(home, 'agents', 'revisor')
    const listed = async (): Promise<Json> =>
      ((await mcp('list_workflows', {})).claude_code.agents as Json[]).find(
        (a) => a.name === 'revisor'
      ) as Json
    expect((await listed()).agent_id).toBeNull()

    const create = (): Promise<Json> =>
      mcp('manage_agents', { kind: 'agent', action: 'create', claude_name: 'revisor' })
    const first = await create()
    const second = await create()
    expect(second.id).toBe(first.id)
    expect((await listed()).agent_id).toBe(first.id)
    const missing = await fail('manage_agents', {
      kind: 'agent',
      action: 'create',
      claude_name: 'nao-existe'
    })
    expect(missing.message).toMatch(/^Agente nao-existe não encontrado no Claude Code/)
    const readOnly = await fail('manage_agents', {
      kind: 'agent',
      action: 'update',
      id: first.id,
      fields: { instructions: 'x' }
    })
    expect(readOnly.message).toContain('vem do Claude Code e é só leitura aqui')

    const t = await wf.team(`Time revisor ${++seq}`)
    const m = await wf.member(t, 'Revisor', first.id)
    const w = await wf.write('Revisa', ofMember(m, 'eco'), { team_id: t })
    const done = await waitRun(await wf.run(w), 'ok')
    const args = callsOf(done.id)[0].args
    expect(argAfter(args, '--agent')).toBe('revisor')
    expect(argAfter(args, '--setting-sources')).toBe('project,local')
    expect(agentsJson(args).revisor).toEqual({
      description: 'revisor do teste.',
      prompt: 'Faça revisor.'
    })

    const full = await wf.write('Revisa completo', ofMember(m, 'eco'), {
      team_id: t,
      lean_steps: false
    })
    const fullArgs = callsOf((await waitRun(await wf.run(full), 'ok')).id)[0].args
    expect(argAfter(fullArgs, '--agent')).toBe('revisor')
    expect(fullArgs).not.toContain('--setting-sources')
    expect(agentsJson(fullArgs)).not.toHaveProperty('revisor')

    rmSync(join(home, '.claude', 'agents', 'revisor.md'))
    const gone = await waitRun(await wf.run(w), 'falhou')
    expect(gone.error).toContain('revisor')
    expect(callsOf(gone.id)).toEqual([])
  })

  it('agente de projeto só roda na pasta do projeto', async () => {
    const p = tempDir()
    claudeFile(p, 'agents', 'local-proj')
    await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: `Projeto agente ${++seq}`,
      fields: { working_dir: p }
    })
    const agent = await mcp('manage_agents', {
      kind: 'agent',
      action: 'create',
      claude_name: 'local-proj'
    })
    const inside = await wf.write('Na pasta do projeto', ofAgent(agent.id, 'eco'), {
      working_dir: p
    })
    await waitRun(await wf.run(inside), 'ok')

    const elsewhere = tempDir()
    const saved = await confirmed(mcp, fail, 'write_workflow', {
      name: 'Fora da pasta',
      graph: ofAgent(agent.id, 'eco'),
      working_dir: elsewhere
    })
    expect(saved.warnings).toContainEqual(
      expect.objectContaining({ level: 'aviso', code: 'agente_de_projeto' })
    )
    const failed = await waitRun(await wf.run(saved.workflow.id), 'falhou')
    expect(failed.error).toContain('local-proj')
    expect(callsOf(failed.id)).toEqual([])
  })
})

describe('skills', () => {
  const pluginDirOf = (call: Json): string | undefined => argAfter(call.args, '--plugin-dir')
  const skillDirs = (plugin: string): string[] => readdirSync(join(plugin, 'skills')).sort()

  it('o plugin de skills do passo existe enquanto o passo vive', async () => {
    const s = await skill('Revisão de Código', { body: 'corpo v1', description: 'Revisa código.' })
    const a = await wf.agent('Com skill', { skill_ids: [s] })
    const w = await wf.write('Skill viva', ofAgent(a, 'DORMIR'))
    const id = await wf.run(w)
    const call = await callOf(id)
    const plugin = pluginDirOf(call) as string

    expect(plugin).toBe(join(dir, 'user-data', 'workflow-runs', String(id), `${call.step}.plugin`))
    expect(
      JSON.parse(readFileSync(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')).name
    ).toBe('crafytask')
    const body = readFileSync(join(plugin, 'skills', 'revisao-de-codigo', 'SKILL.md'), 'utf8')
    expect(body).toContain('name: revisao-de-codigo')
    expect(body).toContain('description: "Revisa código."')
    expect(body).toContain('corpo v1')
    expect(statSync(join(plugin, 'bin', 'pamis-check')).mode & 0o111).toBeTruthy()
    expect(statSync(join(plugin, 'bin', 'pamis-diff')).mode & 0o111).toBeTruthy()
  })

  it('entram as skills do agente, do apoio e do nó que o time enxerga, só as locais', async () => {
    const t1 = await wf.team(`Skills T1 ${++seq}`)
    const t2 = await wf.team(`Skills T2 ${seq}`)
    claudeFile(home, 'skills', 'cc-skill')
    const g = await skill('Global G')
    const t1s = await skill('Do T1', { team_id: t1 })
    const t2s = await skill('Do T2', { team_id: t2 })
    const dup = await skill('Global G')
    const cc = (
      await mcp('manage_agents', { kind: 'skill', action: 'create', claude_name: 'cc-skill' })
    ).id
    const main = await wf.agent('Principal skills', { skill_ids: [g, t2s, cc] })
    const support = await wf.agent('Apoio skills', { skill_ids: [t1s] })
    const member = await mcp('manage_teams', {
      entity: 'member',
      action: 'create',
      team_id: t1,
      fields: { role: 'Skills', responsibility: 'Testa.', agent_id: main },
      support_agents: [{ agent: support, when_to_use: 'apoio' }]
    })
    const w = await wf.write(
      'Skills juntas',
      ofMember(member.member.id, 'DORMIR', { skill_ids: [dup] }),
      {
        team_id: t1
      }
    )
    const id = await wf.run(w)
    const plugin = pluginDirOf(await callOf(id)) as string

    expect(skillDirs(plugin)).toEqual(
      ['do-t1', 'global-g', `global-g-${dup}`, 'pamis-ferramentas'].sort()
    )

    const bare = await wf.write('Sem skill', linear('eco'))
    const done = await waitRun(await wf.run(bare), 'ok')
    expect(pluginDirOf(callsOf(done.id)[0])).toBeDefined()
    expect(app.runFiles(done.id).filter((f) => f.endsWith('.plugin'))).toEqual([])
  })

  it('editar a skill entre dois passos da mesma execução vale no segundo', async () => {
    const s = await skill('Mutável', { body: 'corpo v1' })
    const a = await wf.agent('Agente mutável', { skill_ids: [s] })
    const w = await wf.write(
      'Skill muda',
      twoAgents({ agent_id: a, prompt: 'eco' }, { agent_id: a, prompt: 'DORMIR' })
    )
    const id = await wf.run(w)
    const item = await question(id)
    await updateItem('skill', s, { body: 'corpo v2' })
    await answer(item.id, 'sim')
    const second = await until('o segundo passo', async () => callsOf(id)[1])
    const [first] = callsOf(id)

    expect(pluginDirOf(second)).not.toBe(pluginDirOf(first))
    const body = readFileSync(
      join(pluginDirOf(second) as string, 'skills', 'mutavel', 'SKILL.md'),
      'utf8'
    )
    expect(body).toContain('corpo v2')
  })

  it('excluir skill em uso; skill do Claude Code é referência única', async () => {
    const inNode = await skill('No nó')
    const inAgent = await skill('No agente')
    const free = await skill('Livre')
    const nodeAgent = await wf.agent('Agente do nó')
    await wf.write('Skill no nó', ofAgent(nodeAgent, 'eco', { skill_ids: [inNode] }))
    const holder = await wf.agent('Tem skill', { skill_ids: [inAgent] })
    const holderWorkflow = await wf.write('Agente com skill', ofAgent(holder, 'eco'))

    expect((await deleteItem('skill', inNode)).error).toContain(
      'A skill está em uso nos workflows: Skill no nó'
    )
    const linked = await deleteItem('skill', inAgent)
    const skillIds = (await mcp('manage_agents', { kind: 'agent', action: 'get', id: holder }))
      .skill_ids as number[]
    const skills = ((await mcp('list_workflows', {})).skills as Json[]).map((x) => x.id)
    for (const sid of skillIds) expect(skills).toContain(sid)
    if (!linked.error) expect(skillIds).not.toContain(inAgent)
    await waitRun(await wf.run(holderWorkflow), 'ok')
    expect(await deleteItem('skill', free)).toMatchObject({ deleted: free })

    claudeFile(home, 'skills', 'cc-unica')
    const create = (): Promise<Json> =>
      mcp('manage_agents', { kind: 'skill', action: 'create', claude_name: 'cc-unica' })
    const one = await create()
    expect((await create()).id).toBe(one.id)
    const readOnly = await fail('manage_agents', {
      kind: 'skill',
      action: 'update',
      id: one.id,
      fields: { body: 'x' }
    })
    expect(readOnly.message).toContain('só leitura')
    expect(existsSync(join(home, '.claude', 'skills', 'cc-unica', 'SKILL.md'))).toBe(true)
  })
})
