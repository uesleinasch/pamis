import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, asking, confirmed, failing, linear, ofMember, tempDir, toolReplies } from './fixtures'
import { e2eApp, isAlive, stepOf, until, type Json } from './harness'

// A delegação estaciona depois de 8 s aqui (50 min no app); as outras delegações do arquivo acabam antes.
const PARK_MS = 8_000
const app = e2eApp({ env: { PAMIS_E2E_DELEGATION_PARK_MS: String(PARK_MS) } })
const { dir, mcp, fail, calls, getRun, waitRun, question, restart, waitTask } = app
const wf = api(mcp, fail)
const RESTART_WAIT = 40_000

let agentId = 0
let seq = 0

const chamar = (tool: string, args: Json): string => `CHAMAR ${tool} ${JSON.stringify(args)}`
const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)
const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => callsOf(runId)[0])
const argAfter = (args: string[], name: string): string => args[args.indexOf(name) + 1]
const member = (teamId: number, role: string, fields: Json = {}): Promise<number> =>
  wf.member(teamId, role, agentId, fields)
const update = (id: number, fields: Json): Promise<Json> =>
  mcp('manage_teams', { entity: 'member', action: 'update', id, fields })
const refuseUpdate = (id: number, fields: Json): Promise<Json> =>
  fail('manage_teams', { entity: 'member', action: 'update', id, fields })
const teamGet = (id: number): Promise<Json> =>
  mcp('manage_teams', { entity: 'team', action: 'get', id })
const membersOf = async (teamId: number): Promise<Json[]> => (await teamGet(teamId)).members
const memberOf = async (teamId: number, id: number): Promise<Json> =>
  (await membersOf(teamId)).find((m) => m.id === id) as Json
const history = async (taskId: number): Promise<string> =>
  JSON.stringify(await mcp('task_history', { action: 'read', task_id: taskId }))
const runsOfTask = async (taskId: number): Promise<Json[]> =>
  (await mcp('workflow_runs', { action: 'list', task_id: taskId, limit: 100 })).runs
const newTask = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created
const teamName = (): string => `Time ${++seq}`
const setEntry = (teamId: number, entries: Json[]): Promise<Json> =>
  mcp('manage_teams', { entity: 'entry', action: 'set', team_id: teamId, entries })

beforeAll(async () => {
  agentId = await wf.agent('Agente times')
})

afterEach(() => wf.cancelAll())

describe('organograma', () => {
  it('chefe, líder e ciclo', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    const a = await member(t, 'A')
    const b = await member(t, 'B', { reports_to_member_id: a })
    const u = await wf.team(teamName())
    const x = await member(u, 'X')
    const before = await membersOf(t)

    expect((await memberOf(t, l)).is_leader).toBe(true)
    expect((await memberOf(t, a)).reports_to_member_id).toBe(l)
    expect((await refuseUpdate(l, { reports_to_member_id: b })).message).toBe(
      'Ligação recusada: fecharia um ciclo no organograma.'
    )
    expect((await refuseUpdate(b, { reports_to_member_id: x })).message).toBe(
      'O chefe precisa ser do mesmo time.'
    )
    expect((await refuseUpdate(b, { reports_to_member_id: 99_999 })).message).toBe(
      'Chefe não encontrado.'
    )
    expect(await membersOf(t)).toEqual(before)

    await update(a, { reports_to_member_id: null })
    const leaders = (await membersOf(t)).filter((m) => m.is_leader).map((m) => m.id)
    expect(leaders.sort()).toEqual([l, a].sort())
    expect((await memberOf(t, b)).reports_to_member_id).toBe(a)
  })

  it('make_leader reorganiza o topo e muda quem pode delegar', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    const a = await member(t, 'A', { reports_to_member_id: l })
    const b = await member(t, 'B', { reports_to_member_id: a })

    await mcp('manage_teams', { entity: 'member', action: 'make_leader', id: b })

    expect((await memberOf(t, b)).is_leader).toBe(true)
    expect((await memberOf(t, l)).reports_to_member_id).toBe(b)
    const myTeam = async (m: number): Promise<{ view: Json; args: string[] }> => {
      const w = await wf.write(`Meu time ${m}`, ofMember(m, chamar('my_team', {})), {
        team_id: t
      })
      const done = await waitRun(await wf.run(w), 'ok')
      const [reply] = toolReplies(stepOf(done, 'membro').output)
      return { view: reply, args: callsOf(done.id)[0].args }
    }
    const top = await myTeam(b)
    expect(top.view.boss).toBeNull()
    expect(top.view.reports.map((r: Json) => r.member_id)).toEqual([l])
    expect(top.view.can_delegate).toBe(true)
    expect(top.args.join(' ')).not.toContain('mcp__pamis__delegate_to_member')
    expect((await myTeam(l)).view.boss).toMatchObject({ member_id: b })
  })

  it('excluir membro: confirmação, uso em nó e líder com subordinados', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    const a = await member(t, 'A', { reports_to_member_id: l })
    const b = await member(t, 'B', { reports_to_member_id: a })
    const c = await member(t, 'C', { reports_to_member_id: a })
    const w = await wf.write('Usa B', ofMember(b, 'eco'), { team_id: t })
    const del = { entity: 'member', action: 'delete' }

    const preview = await fail('manage_teams', { ...del, id: a })
    expect(preview.code).toBe('needs_confirmation')
    expect(preview.preview).toHaveProperty('usage')
    expect(await memberOf(t, a)).toBeTruthy()

    await mcp('manage_teams', { ...del, id: a, confirm_token: preview.confirm_token })
    expect(await memberOf(t, a)).toBeUndefined()
    expect((await memberOf(t, b)).reports_to_member_id).toBe(l)
    expect((await memberOf(t, c)).reports_to_member_id).toBe(l)

    const usedPreview = await fail('manage_teams', { ...del, id: b })
    const used = await fail('manage_teams', {
      ...del,
      id: b,
      confirm_token: usedPreview.confirm_token
    })
    expect(used.message).toBe('O membro está em uso nos workflows: Usa B.')
    const leaderPreview = await fail('manage_teams', { ...del, id: l })
    const leader = await fail('manage_teams', {
      ...del,
      id: l,
      confirm_token: leaderPreview.confirm_token
    })
    expect(leader.message).toBe(
      'O líder tem subordinados: promova outro membro a líder antes de apagar.'
    )
    expect(await memberOf(t, b)).toBeTruthy()
    await waitRun(await wf.run(w), 'ok')
  })

  it('agentes de apoio: a lista é validada e recusa não muda o que está gravado', async () => {
    const t = await wf.team(teamName())
    const other = await wf.team(teamName())
    const p = await wf.agent('Principal P')
    const s1 = await wf.agent('Apoio S1')
    const s2 = await wf.agent('Apoio S2')
    const o = await wf.agent('De outro time', { team_id: other })
    const m = await wf.member(t, 'Com apoio', p)
    const set = (support_agents: Json[]): Promise<Json> =>
      fail('manage_teams', { entity: 'member', action: 'update', id: m, support_agents })
    const ok = (support_agents: Json[]): Promise<Json> =>
      mcp('manage_teams', { entity: 'member', action: 'update', id: m, support_agents })

    await ok([
      { agent: s1, when_to_use: 'primeiro' },
      { agent: s2, when_to_use: 'segundo' }
    ])
    const saved = (await memberOf(t, m)).support_agents
    expect(saved.map((s: Json) => [s.agent_id, s.when_to_use])).toEqual([
      [s1, 'primeiro'],
      [s2, 'segundo']
    ])

    expect((await set([{ agent: s1 }, { agent: s1 }])).message).toBe(
      'O agente já está na lista de apoio.'
    )
    expect((await set([{ agent: p }])).message).toBe('O agente principal não entra como apoio.')
    expect((await set([{ agent: o }])).message).toBe('Agente de outro time não pode ser apoio.')
    const nine = await Promise.all(
      Array.from({ length: 9 }, (_, i) => wf.agent(`Nove ${seq}-${i}`))
    )
    expect((await set(nine.map((agent) => ({ agent })))).code).toBe('invalid_params')
    expect((await memberOf(t, m)).support_agents).toEqual(saved)

    await ok([])
    expect((await memberOf(t, m)).support_agents).toEqual([])
  })

  it('agentes de apoio viram subagentes do passo, com lista fechada', async () => {
    const agentsDir = join(dir, 'home', '.claude', 'agents')
    mkdirSync(agentsDir, { recursive: true })
    for (const name of ['cc-x', 'cc-fora']) {
      writeFileSync(
        join(agentsDir, `${name}.md`),
        `---\nname: ${name}\ndescription: Agente ${name} do teste.\n---\nFaça ${name}.\n`
      )
    }
    const t = await wf.team(teamName())
    const p = await wf.agent('Principal apoio')
    const s1 = await wf.agent('Apoio local')
    const withSupport = await mcp('manage_teams', {
      entity: 'member',
      action: 'create',
      team_id: t,
      fields: { role: 'Com apoio', responsibility: 'Testa.', agent_id: p },
      support_agents: [
        { agent: s1, when_to_use: 'local' },
        { agent: 'cc-x', when_to_use: 'claude' }
      ]
    })
    const without = await wf.member(t, 'Sem apoio', p)

    const argsOf = async (m: number): Promise<Json> => {
      const w = await wf.write(`Apoio ${m}`, ofMember(m, 'eco'), { team_id: t })
      const done = await waitRun(await wf.run(w), 'ok')
      return callsOf(done.id)[0]
    }
    const call = await argsOf(withSupport.member.id)
    const agents = JSON.parse(argAfter(call.args, '--agents'))
    expect(Object.keys(agents).sort()).toEqual(
      [
        `crafytask-agent-${p}`,
        `crafytask-agent-${s1}`,
        'cc-x',
        'pamis-coletor',
        'pamis-resumidor'
      ].sort()
    )
    const supportOnly = [
      'Agent',
      'mcp__pamis__delegate_to_member',
      'mcp__pamis__run_workflow',
      'mcp__pamis__ask_user'
    ]
    expect(agents[`crafytask-agent-${s1}`].disallowedTools).toEqual(supportOnly)
    expect(agents['cc-x']).toEqual({
      description: 'claude',
      prompt: 'Faça cc-x.',
      disallowedTools: supportOnly
    })
    expect(argAfter(call.args, '--append-system-prompt')).toContain('Seus agentes de apoio')
    const disallowed = call.args.slice(call.args.indexOf('--disallowedTools') + 1)
    expect(disallowed).toContain('Agent(cc-fora)')
    expect(disallowed).not.toContain('Agent(cc-x)')
    expect(call.env.CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS).toBe('1')

    const plain = await argsOf(without)
    expect(plain.args.join(' ')).not.toMatch(/Agent\(/)
    expect(plain.env.CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS).toBeUndefined()
  })

  it('o modo iterativo aparece só na identidade do membro iterativo', async () => {
    const t = await wf.team(teamName())
    const it_ = await member(t, 'Iterativo', { iterative: true })
    const plain = await member(t, 'Direto')
    const text =
      'Se faltar uma decisão que só o usuário pode tomar, pergunte com `ask_user` e espere a resposta; no resto, decida e siga.'
    const step = async (m: number): Promise<{ identity: string; tools: string }> => {
      const w = await wf.write(`Identidade ${m}-${++seq}`, ofMember(m, 'LISTAR_TOOLS'), {
        team_id: t
      })
      const done = await waitRun(await wf.run(w), 'ok')
      return {
        identity: argAfter(callsOf(done.id)[0].args, '--append-system-prompt'),
        tools: done.output
      }
    }
    expect((await step(it_)).identity).toContain(text)
    expect((await step(plain)).identity).not.toContain(text)

    await update(it_, { iterative: false })
    const after = await step(it_)
    expect(after.identity).not.toContain(text)
    expect(after.tools.split(',')).not.toContain('ask_user')
  })
})

describe('delegação', () => {
  it('líder delega, o subordinado responde e a segunda delegação começa sessão nova com o resumo', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    const a = await member(t, 'Analista', { reports_to_member_id: l })
    const prompt = [
      chamar('delegate_to_member', { member: 'Analista', instruction: 'parte 1' }),
      chamar('delegate_to_member', { member: 'Analista', instruction: 'parte 2' }),
      chamar('my_team', {})
    ].join('\n')
    const w = await wf.write('Delega duas', ofMember(l, prompt), { team_id: t })

    const done = await waitRun(await wf.run(w), 'ok')
    const children = stepOf(done, 'membro').children as Json[]
    expect(children).toHaveLength(2)
    children.forEach((child, i) => {
      expect(child).toMatchObject({
        node_type: 'delegacao',
        member_id: a,
        status: 'ok',
        instruction: `parte ${i + 1}`
      })
    })
    const recap = [
      '## O que você já entregou nesta execução',
      'Esta é uma sessão nova. Seus passos anteriores nesta execução terminaram com estas saídas:',
      `### Passo ${children[0].id}\nECO: parte 1`,
      '## Pedido de agora',
      'parte 2'
    ].join('\n\n')
    expect(children[0].output).toBe('ECO: parte 1')
    expect(children[1].output).toBe(`ECO: ${recap}`)
    const launches = callsOf(done.id)
    expect(launches).toHaveLength(3)
    expect(launches[1]).toMatchObject({ resumed: null, prompt: 'parte 1' })
    expect(launches[2]).toMatchObject({ resumed: null, prompt: recap })
    const [, , view] = toolReplies(stepOf(done, 'membro').output)
    expect(view.delegations.used).toBe(2)
    expect(done.cost_usd).toBeCloseTo(0.03)
  })

  it('líder delega a dois membros ao mesmo tempo; o mesmo membro e o terceiro são recusados', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    for (const role of ['Ana', 'Bia', 'Caio']) await member(t, role, { reports_to_member_id: l })
    const to = (role: string): [string, Json] => [
      'delegate_to_member',
      { member: role, instruction: 'DORMIR 3' }
    ]
    const prompt = `CHAMAR_JUNTOS ${JSON.stringify(['Ana', 'Bia', 'Ana', 'Caio'].map(to))}`
    const w = await wf.write('Delega junto', ofMember(l, prompt), { team_id: t })
    const id = await wf.run(w)

    await until('os dois membros rodando juntos', async () => {
      const children = (stepOf(await getRun(id), 'membro')?.children ?? []) as Json[]
      return children.filter((c) => c.status === 'rodando').length === 2
    })
    const done = await waitRun(id, 'ok')
    const step = stepOf(done, 'membro')
    const status = (step.children as Json[]).map((c) => c.status).sort()
    expect(status).toEqual(['ok', 'ok', 'recusada', 'recusada'])
    const replies = toolReplies(step.output)
    expect(replies.map((r) => r.ok)).toEqual([true, true, false, false])
    expect(JSON.stringify(replies[2])).toContain('ainda está trabalhando')
    expect(JSON.stringify(replies[3])).toContain('No máximo 2 membros')
    const files = callsOf(done.id).map(
      (call) => /\/passos\/[\w-]+\.md/.exec(argAfter(call.args, '--append-system-prompt'))?.[0]
    )
    expect(files).toHaveLength(3)
    expect(files.every(Boolean)).toBe(true)
    expect(new Set(files).size).toBe(3)
    expect(done.cost_usd).toBeCloseTo(0.03)
  })

  it('recusas de delegação ficam registradas e não lançam processo', async () => {
    const t = await wf.team(teamName(), { max_delegations_per_run: 1, max_delegation_depth: 1 })
    const l = await member(t, 'L')
    const a = await member(t, 'A', { reports_to_member_id: l })
    await member(t, 'B', { reports_to_member_id: a })
    await member(t, 'C', { reports_to_member_id: null })
    const delegate = (to: string, instruction = 'oi'): string =>
      chamar('delegate_to_member', { member: to, instruction })
    const runOf = async (
      name: string,
      m: number,
      prompt: string,
      node: Json = {}
    ): Promise<Json> => {
      const w = await wf.write(name, ofMember(m, prompt, node), { team_id: t })
      return waitRun(await wf.run(w), 'ok')
    }
    const refusals = (run: Json): Json[] =>
      (stepOf(run, 'membro').children as Json[]).filter((c) => c.status === 'recusada')

    const notMine = await runOf('Não subordinado', l, [delegate('C'), delegate('B')].join('\n'))
    for (const reply of toolReplies(stepOf(notMine, 'membro').output)) {
      expect(reply.ok).toBe(false)
      expect(reply.message).toContain(
        `não é subordinado direto seu. Você pode delegar a: A (membro ${a}).`
      )
    }
    expect(refusals(notMine)).toHaveLength(2)
    expect(callsOf(notMine.id)).toHaveLength(1)

    const limit = await runOf('Limite', l, [delegate('A'), delegate('A')].join('\n'))
    const [first, second] = toolReplies(stepOf(limit, 'membro').output)
    expect(first.ok).toBe(true)
    expect(second.message).toContain('A execução chegou ao limite de delegações (1).')
    expect(refusals(limit)).toHaveLength(1)
    expect(callsOf(limit.id)).toHaveLength(2)

    const deep = await runOf('Profundo', l, delegate('A', delegate('B')))
    const [child] = stepOf(deep, 'membro').children as Json[]
    const [, childCall] = callsOf(deep.id)
    expect(childCall.args.slice(childCall.args.indexOf('--disallowedTools') + 1)).toContain(
      'mcp__pamis__delegate_to_member'
    )
    const [nested] = toolReplies(child.output)
    expect(nested.message).toMatch(
      /O time permite no máximo 1 saltos de delegação\.|Este passo roda sem delegação\./
    )
    expect(callsOf(deep.id)).toHaveLength(2)

    const blocked = await runOf('Sem delegar', l, delegate('A'), { can_delegate: false })
    const [noDelegation] = toolReplies(stepOf(blocked, 'membro').output)
    expect(noDelegation.message).toContain('Este passo roda sem delegação.')
    expect(refusals(blocked)).toHaveLength(1)
    expect(refusals(blocked)[0].error).toContain('Este passo roda sem delegação.')
    expect(callsOf(blocked.id)).toHaveLength(1)
  })

  it('a delegação recebe o limite de turnos do time e, parada nele, o chefe decide', async () => {
    const t = await wf.team(teamName(), { max_step_turns: 60 })
    const l = await member(t, 'L')
    await member(t, 'Longo', { reports_to_member_id: l })
    const prompt = chamar('delegate_to_member', {
      member: 'Longo',
      instruction: 'LIMITE_DE_TURNOS'
    })
    const w = await wf.write('Limite do time', ofMember(l, prompt), { team_id: t })

    const done = await waitRun(await wf.run(w), 'ok')
    expect(callsOf(done.id).map((c) => argAfter(c.args, '--max-turns'))).toEqual(['60', '60'])
    const step = stepOf(done, 'membro')
    const [reply] = toolReplies(step.output)
    expect(reply.ok).toBe(false)
    expect(JSON.stringify(reply)).toContain('delegue o restante em parte menor')
    expect(step.children[0]).toMatchObject({
      status: 'falhou',
      stop_reason: 'turns',
      max_turns: 60
    })

    const own = await wf.write('Limite do nó', ofMember(l, 'oi', { max_turns: 12 }), { team_id: t })
    const ran = await waitRun(await wf.run(own), 'ok')
    expect(argAfter(callsOf(ran.id)[0].args, '--max-turns')).toBe('12')
  })

  it('o teto de gasto vai ao passo e recusa a delegação depois de estourar', async () => {
    const t = await wf.team(teamName(), { run_budget_usd: 0.5 })
    const l = await member(t, 'L')
    await member(t, 'Caro', { reports_to_member_id: l })
    const prompt = [
      'CUSTO 0.45',
      chamar('delegate_to_member', { member: 'Caro', instruction: 'CUSTO 0.6' }),
      chamar('delegate_to_member', { member: 'Caro', instruction: 'de novo' })
    ].join('\n')
    const w = await wf.write('Teto', ofMember(l, prompt), { team_id: t })

    const done = await waitRun(await wf.run(w), 'ok')
    const [leader, child] = callsOf(done.id)
    expect(argAfter(leader.args, '--max-budget-usd')).toBe('0.5')
    expect(Number(argAfter(child.args, '--max-budget-usd'))).toBeLessThanOrEqual(0.5)
    const [, refused] = toolReplies(stepOf(done, 'membro').output)
    expect(refused.message).toContain('O teto de gasto da execução acabou.')
    expect(callsOf(done.id)).toHaveLength(2)
    expect(done.cost_usd).toBeCloseTo(1.05)
    const { items } = await mcp('feed', { action: 'list', run_id: done.id })
    expect(
      (items as Json[]).filter((i) => i.title.includes('passou de 80% do teto de gasto'))
    ).toHaveLength(1)
  })

  it('delegação longa estaciona o líder: o processo dele acaba e volta na mesma sessão com os dois resultados', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    for (const role of ['Ana', 'Bia']) await member(t, role, { reports_to_member_id: l })
    const to = (role: string): [string, Json] => [
      'delegate_to_member',
      { member: role, instruction: `${role}\nDORMIR 14` }
    ]
    const prompt = `CHAMAR_JUNTOS ${JSON.stringify(['Ana', 'Bia'].map(to))}`
    const w = await wf.write('Delega e estaciona', ofMember(l, prompt), { team_id: t })
    const id = await wf.run(w)
    const leader = await callOf(id)

    await until('o líder encerrar o processo', async () => !isAlive(leader.pid), PARK_MS + 10_000)
    const parked = await getRun(id)
    const waiting = stepOf(parked, 'membro')
    expect(parked.status).toBe('rodando')
    expect(waiting.status).toBe('rodando')
    expect((waiting.children as Json[]).map((c) => c.status)).toEqual(['rodando', 'rodando'])

    const done = await waitRun(id, 'ok')
    const step = stepOf(done, 'membro')
    const children = step.children as Json[]
    expect(children.map((c) => c.status)).toEqual(['ok', 'ok'])
    const launches = callsOf(done.id).filter((c) => c.step === step.id)
    expect(launches).toHaveLength(2)
    expect(launches[0].resumed).toBeNull()
    expect(launches[1].resumed).toEqual(expect.any(String))
    expect(children.map((c) => c.member_role).sort()).toEqual(['Ana', 'Bia'])
    // as duas estacionam na ordem em que começaram, a mesma dos passos filhos
    const reply = [
      'Você delegou, encerrou a sua vez enquanto esperava e as delegações terminaram.',
      ...children.map(
        (c) =>
          `### ${c.member_role} (passo ${c.id}): concluiu\nSaída:\nECO: ${c.member_role}\nDORMIR 14`
      ),
      'Continue o trabalho a partir destes resultados.'
    ].join('\n\n')
    expect(launches[1].prompt).toBe(reply)
    expect(step.output).toBe(`RETOMADA: ${reply}`)
    // o --resume conta a sessão inteira (0,02): o passo guarda só o próprio gasto das duas rodadas
    expect(step.cost_usd).toBeCloseTo(0.02)
    expect(done.cost_usd).toBeCloseTo(0.04)
    expect(step.telemetry.num_turns).toBe(2)

    const durable = await mcp('workflow_runs', { action: 'telemetry', workflow_id: w })
    expect(durable.workflows).toEqual([
      expect.objectContaining({ workflow_id: w, runs: 1, steps: 3, num_turns: 4 })
    ])
    expect(durable.workflows[0].cost_usd).toBeCloseTo(0.04)
    const roles = (durable.steps as Json[]).map((s) => s.member_role).sort()
    expect(roles).toEqual(['Ana', 'Bia', 'L'])
    const lead = (durable.steps as Json[]).find((s) => s.member_role === 'L') as Json
    expect(lead).toMatchObject({ node_id: 'membro', steps: 1, num_turns: 2, input_tokens: 2400 })
    expect(lead.cost_usd).toBeCloseTo(0.02)

    const { rows } = await mcp('workflow_runs', { action: 'telemetry', run_id: id })
    expect(rows).toEqual([
      expect.objectContaining({ step_id: step.id, parent_step_id: null, status: 'ok' }),
      ...children.map((c) =>
        expect.objectContaining({ step_id: c.id, parent_step_id: step.id, status: 'ok' })
      )
    ])
    for (const row of rows as Json[]) expect(row.seconds).toBeGreaterThan(0)
  })

  it('cancelar com o líder estacionado cancela a delegação e o passo dele', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    await member(t, 'Lento', { reports_to_member_id: l })
    const w = await wf.write(
      'Estaciona e cancela',
      ofMember(l, chamar('delegate_to_member', { member: 'Lento', instruction: 'DORMIR' })),
      { team_id: t }
    )
    const id = await wf.run(w)
    const [leader, child] = await until('os dois processos', async () => {
      const both = callsOf(id)
      return both.length === 2 && both
    })
    await until('o líder encerrar o processo', async () => !isAlive(leader.pid), PARK_MS + 10_000)
    expect(isAlive(child.pid)).toBe(true)

    await wf.cancel(id)

    const run = await waitRun(id, 'cancelada')
    const step = await until('o passo do líder encerrado', async () => {
      const s = stepOf(await getRun(id), 'membro')
      const [c] = s.children as Json[]
      return !['rodando', 'aguardando'].includes(c.status) && s
    })
    expect(step).toMatchObject({ status: 'cancelada', error: 'Execução cancelada.' })
    expect((step.children as Json[])[0]).toMatchObject({
      status: 'cancelada',
      error: 'Delegação cancelada.'
    })
    await until(`o fim do processo ${child.pid}`, async () => !isAlive(child.pid))
    expect(callsOf(run.id)).toHaveLength(2)
  })

  it('cancelar a run com delegação em curso mata os dois processos', async () => {
    const t = await wf.team(teamName())
    const l = await member(t, 'L')
    await member(t, 'Dorminhoco', { reports_to_member_id: l })
    const w = await wf.write(
      'Delega e dorme',
      ofMember(l, chamar('delegate_to_member', { member: 'Dorminhoco', instruction: 'DORMIR' })),
      { team_id: t }
    )
    const id = await wf.run(w)
    const [parent, child] = await until('os dois processos', async () => {
      const both = callsOf(id)
      return both.length === 2 && both
    })

    await wf.cancel(id)

    await waitRun(id, 'cancelada')
    // a delegação só é gravada quando o processo dela sai, que pode ser depois do pai
    const delegation = await until('a delegação encerrada', async () => {
      const [child] = stepOf(await getRun(id), 'membro').children as Json[]
      return child && !['rodando', 'aguardando'].includes(child.status) && child
    })
    expect(delegation).toMatchObject({ status: 'cancelada', error: 'Delegação cancelada.' })
    for (const pid of [parent.pid, child.pid]) {
      await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
    }
    expect((await mcp('feed', { action: 'list', state: 'aguardando', run_id: id })).items).toEqual(
      []
    )
  })
})

describe('recebimento de tarefa', () => {
  async function teamWithEntry(
    entries: [string, Json, 'cadeia' | 'isolado'][],
    fields: Json = {}
  ): Promise<{ id: number; name: string; workflows: number[] }> {
    const name = teamName()
    const id = await wf.team(name, fields)
    const workflows: number[] = []
    for (const [wname, graph] of entries) {
      workflows.push(await wf.write(`${name} ${wname}`, graph, { team_id: id }))
    }
    await setEntry(
      id,
      workflows.map((workflow_id, i) => ({ workflow_id, mode: entries[i][2] }))
    )
    return { id, name, workflows }
  }
  const assign = (task: number, team: string | null): Promise<Json> =>
    mcp('update_task', { id: task, team })
  const runOf = async (taskId: number, workflowId: number): Promise<Json> =>
    until(`a execução do workflow ${workflowId}`, async () =>
      (await runsOfTask(taskId)).find((r) => r.workflow_id === workflowId)
    )

  it('fila do time pelo MCP: lista, cancela com confirmação, reenvia e lê o log', async () => {
    const team = await teamWithEntry([
      ['Lento', linear('DORMIR'), 'isolado'],
      ['Depois', linear('segundo'), 'isolado']
    ])
    const k = await newTask('Fila pelo MCP')
    await assign(k, team.name)
    const first = await runOf(k, team.workflows[0])
    await waitRun(first.id, 'rodando')

    const queue = async (): Promise<string[]> =>
      (await mcp('team_queue', { action: 'list', team: team.name })).runs.map((r: Json) => r.status)
    expect((await queue()).sort()).toEqual(['fila', 'rodando'])
    const busy = await fail('team_queue', { action: 'resend', task_id: k })
    expect(JSON.stringify(busy)).toMatch(/envio|recebimento|execu/i)

    const args = { action: 'cancel', team: team.name, task_id: k }
    expect(await confirmed(mcp, fail, 'team_queue', args)).toMatchObject({ cancelled: 1 })
    expect(await queue()).toEqual(['rodando'])
    await wf.cancel(first.id)
    await waitRun(first.id, 'cancelada')

    await mcp('team_queue', { action: 'resend', task_id: k })
    const again = await until('a execução do reenvio', async () =>
      (await runsOfTask(k)).find(
        (r) => r.workflow_id === team.workflows[0] && r.id !== first.id && r.status === 'rodando'
      )
    )
    await confirmed(mcp, fail, 'team_queue', args)
    await wf.cancel(again.id)

    const w = await wf.write('Com log', linear('oi'))
    const done = await waitRun(await wf.run(w), 'ok')
    const step_id = (done.steps as Json[]).find((s) => s.output === 'ECO: oi')?.id
    const { log } = await mcp('workflow_runs', { action: 'log', run_id: done.id, step_id })
    expect(log).toContain('ECO: oi')
  })

  it('entregar a tarefa ao time põe a entrada na fila, em cadeia', async () => {
    const team = await teamWithEntry([
      ['E1', linear('um {{entrada}}'), 'cadeia'],
      ['E2', linear('dois {{entrada}}'), 'cadeia']
    ])
    const k = await newTask('Recebida em cadeia')

    await assign(k, team.name)

    const e1 = await waitRun((await runOf(k, team.workflows[0])).id, 'ok')
    const e2 = await waitRun((await runOf(k, team.workflows[1])).id, 'ok')
    expect(e2.output).toContain('ECO: dois ECO: um')
    expect(Date.parse(e2.started_at)).toBeGreaterThanOrEqual(Date.parse(e1.ended_at))
    expect(await runsOfTask(k)).toHaveLength(2)
    await waitTask(k, 'proximas')
    const text = await history(k)
    expect(text).toContain(`Recebida pelo time ${team.name}: 2 workflows na fila.`)
    expect(text).toContain(`Time ${team.name}, workflow \\"${team.name} E1\\" (1/2): concluída`)
    expect(text).toContain(`Time ${team.name}, workflow \\"${team.name} E2\\" (2/2): concluída`)
    expect((await mcp('get_task', { id: k })).team).toBeTruthy()
  })

  it('a tarefa fica executando enquanto a entrada roda', async () => {
    const team = await teamWithEntry([['Longo', linear('DORMIR'), 'isolado']])
    const k = await newTask('Executando no time')
    await assign(k, team.name)
    await waitRun((await runOf(k, team.workflows[0])).id, 'rodando')
    await waitTask(k, 'executando')
  })

  it('cadeia interrompida: a falha cancela o resto da cadeia e a tarefa pede atenção', async () => {
    const team = await teamWithEntry([
      ['F', failing(), 'cadeia'],
      ['E2', linear('dois'), 'cadeia'],
      ['I', linear('isolado'), 'isolado']
    ])
    const k = await newTask('Cadeia quebrada')

    await assign(k, team.name)

    await waitRun((await runOf(k, team.workflows[0])).id, 'falhou')
    const e2 = await waitRun((await runOf(k, team.workflows[1])).id, 'cancelada')
    expect(e2.error).toBe('Cadeia interrompida: uma execução anterior da cadeia não terminou bem.')
    await waitRun((await runOf(k, team.workflows[2])).id, 'ok')
    expect(callsOf(e2.id)).toEqual([])
    await waitTask(k, 'aguardando')
  })

  it('tarefa bloqueada é recusada pelo time', async () => {
    const team = await teamWithEntry([['Entrada', linear('eco'), 'isolado']])
    const d = await newTask('Dependência')
    const k = await newTask('Bloqueada')
    await mcp('task_dependencies', { action: 'add', task_id: k, depends_on_id: d })

    const refused = await fail('update_task', { id: k, team: team.name })
    expect(refused.message).toContain(
      'Tarefa bloqueada por dependências não concluídas: foi recusada e não entrou na fila do time.'
    )
    expect((await mcp('get_task', { id: k })).task.team_id ?? null).toBeNull()
    expect(await runsOfTask(k)).toEqual([])
    expect(await history(k)).not.toContain('Recebida')

    await mcp('update_task', { id: d, status: 'finalizada' })
    await assign(k, team.name)
    await waitRun((await runOf(k, team.workflows[0])).id, 'ok')
    expect(await history(k)).toContain(`Recebida pelo time ${team.name}`)
  })

  it('trocar de time cancela a fila do antigo; a execução em curso termina sem mover a tarefa', async () => {
    const a = await teamWithEntry([
      ['A1', linear('DORMIR'), 'isolado'],
      ['A2', linear('eco'), 'isolado']
    ])
    const b = await teamWithEntry([['B1', linear('eco'), 'isolado']])
    const hold = await wf.write(`${b.name} segura`, linear('DORMIR'), { team_id: b.id })
    const holding = await wf.run(hold)
    await callOf(holding)
    const k = await newTask('Troca de time')

    await assign(k, a.name)
    const a1 = await runOf(k, a.workflows[0])
    const { pid } = await callOf(a1.id)
    const a2 = await runOf(k, a.workflows[1])
    expect((await getRun(a2.id)).status).toBe('fila')

    await assign(k, b.name)
    expect((await waitRun(a2.id, 'cancelada')).error).toBe('A tarefa saiu do time.')
    expect((await getRun(a1.id)).status).toBe('rodando')
    expect(isAlive(pid)).toBe(true)
    const b1 = await runOf(k, b.workflows[0])
    expect((await getRun(b1.id)).status).toBe('fila')
    let text = await history(k)
    expect(text).toContain(`Saiu do time ${a.name}: 1 execução da fila cancelada.`)
    expect(text).toContain(`Recebida pelo time ${b.name}: 1 workflow na fila.`)

    await assign(k, null)
    await waitRun(b1.id, 'cancelada')
    expect((await mcp('get_task', { id: k })).task.team_id ?? null).toBeNull()
    text = await history(k)
    expect(text).toContain(`Saiu do time ${b.name}: 1 execução da fila cancelada.`)

    const status = (await mcp('get_task', { id: k })).task.status
    await wf.cancel(a1.id)
    await waitRun(a1.id, 'cancelada')
    expect((await mcp('get_task', { id: k })).task.status).toBe(status)
  })

  it('mesmo time não dispara de novo; time sem entrada só registra', async () => {
    const team = await teamWithEntry([['Uma', linear('eco'), 'isolado']])
    const k = await newTask('Mesmo time')
    await assign(k, team.name)
    await waitRun((await runOf(k, team.workflows[0])).id, 'ok')
    const before = await history(k)

    await assign(k, team.name)
    expect(await runsOfTask(k)).toHaveLength(1)
    expect(await history(k)).toBe(before)

    const empty = teamName()
    await wf.team(empty)
    const lone = await newTask('Sem entrada')
    const status = (await mcp('get_task', { id: lone })).task.status
    await assign(lone, empty)
    const after = await mcp('get_task', { id: lone })
    expect(after.task.team_id).toBeTruthy()
    expect(after.task.status).toBe(status)
    expect(await history(lone)).toContain(
      `Recebida pelo time ${empty}: o time não tem workflow de entrada.`
    )

    const off = await teamWithEntry([['Desligada', linear('eco'), 'isolado']])
    await setEntry(off.id, [{ workflow_id: off.workflows[0], enabled: false }])
    const third = await newTask('Entrada desligada')
    await assign(third, off.name)
    expect(await runsOfTask(third)).toEqual([])
    expect((await mcp('get_task', { id: third })).task.status).toBe(status)
  })

  it('o recebimento atravessa um crash', async () => {
    const team = await teamWithEntry([
      ['C1', linear('DORMIR'), 'cadeia'],
      ['C2', linear('dois'), 'cadeia'],
      ['I', linear('isolado'), 'isolado']
    ])
    const k = await newTask('Crash no recebimento')
    await assign(k, team.name)
    const c1 = await runOf(k, team.workflows[0])
    const { pid } = await callOf(c1.id)

    await restart('SIGKILL')

    expect((await waitRun(c1.id, 'falhou')).error).toBe('O app fechou com a execução em andamento.')
    const c2 = await waitRun((await runOf(k, team.workflows[1])).id, 'cancelada')
    expect(c2.error).toBe('Cadeia interrompida: uma execução anterior da cadeia não terminou bem.')
    await waitRun((await runOf(k, team.workflows[2])).id, 'ok', undefined, RESTART_WAIT)
    await waitTask(k, 'aguardando')
    expect(await history(k)).toContain(`workflow \\"${team.name} C1\\" (1/3): falhou`)
    await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
  })

  describe('apagar a tarefa', () => {
    async function scene(): Promise<Json> {
      const t = await wf.team(teamName())
      const iterative = await member(t, 'Iterativo', { iterative: true })
      const sleepy = await wf.write(`Dorme ${seq}`, linear('DORMIR'))
      const quick = await wf.write(`Rápido ${seq}`, linear('eco'))
      const ask = await wf.write(`Pergunta ${seq}`, asking('eco'))
      const live = await wf.write(`Vivo ${seq}`, ofMember(iterative), { team_id: t })
      const k = await newTask('Apagada')
      const s = await newTask('Subtarefa apagada', { parent_task_id: k })
      const rOk = await wf.run(quick, undefined, { task_id: k })
      await waitRun(rOk, 'ok')
      const rRun = await wf.run(sleepy, undefined, { task_id: k })
      const rFila = await wf.run(sleepy, undefined, { task_id: k })
      const rQ = await wf.run(ask, undefined, { task_id: s })
      const rVivo = await wf.run(live, 'PERGUNTAR texto Qual?', { task_id: k })
      return {
        k,
        sleepy,
        rOk,
        rRun,
        rFila,
        rQ,
        rVivo,
        qItem: await question(rQ),
        vivoItem: await question(rVivo),
        runCall: await callOf(rRun),
        vivoCall: await callOf(rVivo)
      }
    }

    it('cancela as execuções ativas dela e das subtarefas e guarda as encerradas', async () => {
      const s = await scene()
      const active = [s.rRun, s.rFila, s.rQ, s.rVivo]

      const preview = await fail('delete_tasks', { ids: [s.k] })
      expect(preview.code).toBe('needs_confirmation')
      expect(preview.preview).toEqual([
        expect.objectContaining({ id: s.k, subtasks: 1, workflow_runs: active.length })
      ])
      await mcp('delete_tasks', { ids: [s.k], confirm_token: preview.confirm_token })

      for (const id of [s.rFila, s.rQ]) {
        expect((await waitRun(id, 'cancelada')).error).toBe('A tarefa foi apagada.')
      }
      await waitRun(s.rRun, 'cancelada')
      await waitRun(s.rVivo, 'cancelada')
      for (const pid of [s.runCall.pid, s.vivoCall.pid]) {
        await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
      }
      for (const item of [s.qItem, s.vivoItem]) {
        expect((await mcp('feed', { action: 'get', id: item.id })).item.ask_state).toBe('expirada')
      }
      expect(await getRun(s.rOk)).toMatchObject({ status: 'ok', task_id: null })
      const next = await wf.run(s.sleepy)
      await waitRun(next, 'rodando')
    })

    it('[WF-16] as execuções com processo vivo guardam o motivo "A tarefa foi apagada."', async () => {
      const s = await scene()
      await confirmed(mcp, fail, 'delete_tasks', { ids: [s.k] })
      for (const pid of [s.runCall.pid, s.vivoCall.pid]) {
        await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
      }
      const errors = {
        rodando: (await waitRun(s.rRun, 'cancelada')).error,
        pergunta_viva: (await waitRun(s.rVivo, 'cancelada')).error
      }
      expect(errors).toEqual({
        rodando: 'A tarefa foi apagada.',
        pergunta_viva: 'A tarefa foi apagada.'
      })
    })
  })

  it('pelo MCP, erro no mesmo salvar não deixa o time trocado', async () => {
    const team = await teamWithEntry([['Salvar', linear('eco'), 'isolado']])
    const k = await newTask('Salvar com erro')
    const refused = await fail('update_task', { id: k, team: team.name, working_dir: '/etc' })
    expect(refused.message).toContain('/etc')
    expect((await mcp('get_task', { id: k })).task.team_id ?? null).toBeNull()
    expect(await runsOfTask(k)).toEqual([])
    expect(await history(k)).not.toContain('Recebida')
  })
})

describe('configuração e exclusão do time', () => {
  it('permissão total do time pede confirmação e o workflow herda; limites são validados', async () => {
    const t = await wf.team(teamName(), { working_dir: tempDir() })
    const w = await wf.write(`Herda ${seq}`, linear('eco'), { team_id: t })
    const argsOfRun = async (): Promise<string[]> => {
      const done = await waitRun(await wf.run(w), 'ok')
      return callsOf(done.id)[0].args
    }
    const totalUpdate = {
      entity: 'team',
      action: 'update',
      id: t,
      fields: { permission_mode: 'total' }
    }

    const preview = await fail('manage_teams', totalUpdate)
    expect(preview.code).toBe('needs_confirmation')
    expect((await teamGet(t)).permission_mode ?? null).not.toBe('total')
    expect(await argsOfRun()).not.toContain('--dangerously-skip-permissions')

    await mcp('manage_teams', { ...totalUpdate, confirm_token: preview.confirm_token })
    expect(await argsOfRun()).toContain('--dangerously-skip-permissions')

    for (const fields of [
      { max_delegation_depth: 0 },
      { max_delegation_depth: 6 },
      { run_budget_usd: 0.1 }
    ]) {
      const refused = await fail('manage_teams', {
        entity: 'team',
        action: 'update',
        id: t,
        fields
      })
      expect(refused.code, JSON.stringify(fields)).toBe('validation')
    }
  })

  it('excluir time é recusado com tarefa, workflow ou execução ativa', async () => {
    const name = teamName()
    const t = await wf.team(name)
    await member(t, 'Único')
    const del = (): Promise<Json> =>
      confirmed(mcp, fail, 'manage_teams', { entity: 'team', action: 'delete', id: t }).catch(
        (error: Error) => ({ error: error.message })
      )
    const k = await newTask('Atrelada')
    await mcp('update_task', { id: k, team: name })
    expect((await del()).error).toContain('O time tem 1 tarefa(s) atrelada(s).')

    await mcp('update_task', { id: k, team: null })
    const w = await wf.write(`Do time ${name}`, asking('eco'), { team_id: t })
    expect((await del()).error).toContain(`O time é usado pelos workflows: Do time ${name}.`)

    const runId = await wf.run(w)
    await question(runId)
    await mcp('write_workflow', { workflow_id: w, team_id: null })
    expect((await del()).error).toContain('O time tem execução na fila, rodando ou parada.')
    expect((await membersOf(t)).map((m) => m.role)).toEqual(['Único'])

    await wf.cancel(runId)
    await waitRun(runId, 'cancelada')
    expect(await del()).toMatchObject({ deleted: t })
    const catalog = await mcp('list_workflows', {})
    expect((catalog.teams as Json[]).map((x) => x.name)).not.toContain(name)
  })
})
