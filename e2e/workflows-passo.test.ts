import { existsSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, asking, failing, linear, loop, ofMember, toolReplies } from './fixtures'
import { e2eApp, isAlive, stepOf, until, type Json } from './harness'
import { rpc } from './mcp.mjs'

const app = e2eApp()
const { mcp, fail, calls, getRun, waitRun, question, answer, listTools, restart } = app
const wf = api(mcp, fail)

const ids = { agent: 0, team: 0, listed: 0, unlisted: 0, iterative: 0, s1: 0, s2: 0 }
const chamar = (tool: string, args: Json): string => `CHAMAR ${tool} ${JSON.stringify(args)}`

const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => calls().find((c) => c.run === runId))

/** Roda o grafo e devolve as respostas das linhas CHAMAR do passo `nodeId`. */
async function replies(workflowId: number, nodeId: string): Promise<Json[]> {
  const done = await waitRun(await wf.run(workflowId), 'ok')
  return toolReplies(stepOf(done, nodeId).output)
}

beforeAll(async () => {
  ids.agent = await wf.agent('Agente passo')
  ids.team = await wf.team('Time passo')
  ids.s1 = await wf.write('S1', linear('eco s1'))
  ids.s2 = await wf.write('S2', linear('eco s2'))
  ids.listed = await wf.member(ids.team, 'Com lista', ids.agent, { workflow_ids: [ids.s1] })
  ids.unlisted = await wf.member(ids.team, 'Sem lista', ids.agent)
  ids.iterative = await wf.member(ids.team, 'Iterativo', ids.agent, { iterative: true })
})

afterEach(() => wf.cancelAll())

describe('run_workflow do passo', () => {
  it('só roda workflow da lista do membro; o passo recebe o motivo e segue', async () => {
    const call = chamar('run_workflow', { workflow_id: ids.s2 })
    const cases: [number, string][] = [
      [
        await wf.write('Lista m1', ofMember(ids.listed, call), { team_id: ids.team }),
        `O workflow ${ids.s2} não está na sua lista. Seus workflows: ${ids.s1}.`
      ],
      [
        await wf.write('Lista m2', ofMember(ids.unlisted, call), { team_id: ids.team }),
        'Você não tem workflows na sua lista.'
      ],
      [await wf.write('Lista global', linear(call)), 'Só um membro de time pode rodar um workflow.']
    ]
    for (const [workflowId, reason] of cases) {
      const node = workflowId === cases[2][0] ? 'a' : 'membro'
      const [reply] = await replies(workflowId, node)
      expect(reply).toMatchObject({ ok: false, code: 'app_state' })
      expect(reply.message).toContain(reason)
    }
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: ids.s2 })
    expect(runs).toEqual([])
  })

  it('sub-execução que falha devolve estado, erro e custo ao passo pai', async () => {
    const sub = await wf.write('Sub falha', failing())
    const member = await wf.member(ids.team, 'Chama falha', ids.agent, { workflow_ids: [sub] })
    const parent = await wf.write(
      'Pai falha',
      ofMember(member, chamar('run_workflow', { workflow_id: sub, input: 'x' })),
      { team_id: ids.team }
    )
    const id = await wf.run(parent)
    const done = await waitRun(id, 'ok')
    const [reply] = toolReplies(stepOf(done, 'membro').output)
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: sub })

    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ status: 'falhou' })
    expect(reply).toMatchObject({ ok: false, status: 'falhou', run_id: runs[0].id })
    expect(reply.message).toMatch(/^O workflow terminou como falhou: /)
    expect(done.cost_usd).toBeGreaterThanOrEqual(0.02 - 1e-9)
  })

  // Decisão do usuário: run_workflow de membro conta no limite de delegações da árvore da run
  // raiz; passou do limite, recusa com erro claro.
  it('[WF-06] sub-execuções repetidas contam no limite de delegações da execução raiz', async () => {
    const team = await wf.team('Time limite', { max_delegations_per_run: 1 })
    const sub = await wf.write('Sub limite', linear('eco'))
    const member = await wf.member(team, 'Repete', ids.agent, { workflow_ids: [sub] })
    const call = chamar('run_workflow', { workflow_id: sub })
    const parent = await wf.write('Pai limite', ofMember(member, [call, call, call].join('\n')), {
      team_id: team
    })

    const out = await replies(parent, 'membro')

    expect(out.map((r) => r.ok)).toEqual([true, false, false])
    for (const refused of out.slice(1)) {
      expect(refused.message).toContain('A execução chegou ao limite de delegações (1).')
    }
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: sub })
    expect(runs).toHaveLength(1)
  })

  it('[WF-11] sub-execução parada no limite do laço não avisa que pausou', async () => {
    const sub = await wf.write('Sub laço', loop(1))
    const member = await wf.member(ids.team, 'Chama laço', ids.agent, { workflow_ids: [sub] })
    const parent = await wf.write(
      'Pai laço',
      ofMember(member, chamar('run_workflow', { workflow_id: sub, input: 'x' })),
      { team_id: ids.team }
    )
    await waitRun(await wf.run(parent), 'ok')
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: sub })
    const subRun = await getRun(runs[0].id)

    expect(subRun).toMatchObject({
      status: 'cancelada',
      error: 'A sub-execução parou: O laço chegou ao limite de 1 volta.'
    })
    const { items } = await mcp('feed', { action: 'list', run_id: subRun.id })
    const texts = (items as Json[]).map((i) => `${i.title} | ${i.body}`).join('\n')
    expect(texts).not.toMatch(/paus/i)
  })
})

describe('token de passo', () => {
  const PRESENT = [
    'my_team',
    'delegate_to_member',
    'ask_permission',
    'run_workflow',
    'workflow_runs',
    'list_workflows',
    'workflow_guide',
    'parallel_guide',
    'task_capsule',
    'task_graph',
    'project_memory',
    'feed'
  ]
  const HIDDEN = [
    'manage_agents',
    'manage_teams',
    'write_workflow',
    'delete_tasks',
    'integrations',
    'project_delivery',
    'timer'
  ]

  it('o catálogo do passo mostra as tools de time e esconde as de escrita', async () => {
    const graphs = [
      await wf.write('Catálogo membro', ofMember(ids.unlisted, 'LISTAR_TOOLS esquema'), {
        team_id: ids.team
      }),
      await wf.write('Catálogo iterativo', ofMember(ids.iterative, 'LISTAR_TOOLS esquema'), {
        team_id: ids.team
      }),
      await wf.write('Catálogo global', linear('LISTAR_TOOLS esquema'))
    ]
    for (const workflowId of graphs) {
      const done = await waitRun(await wf.run(workflowId), 'ok')
      const tools = JSON.parse(done.output.replace(/^TOOLS_ESQUEMA /, '')) as Json[]
      const names = tools.map((t) => t.name)
      expect(names).toEqual(expect.arrayContaining(PRESENT))
      for (const hidden of HIDDEN) expect(names).not.toContain(hidden)
      const runWorkflow = tools.find((t) => t.name === 'run_workflow') as Json
      expect(Object.keys(runWorkflow.inputSchema.properties)).not.toContain('confirm_token')
    }

    const user = await listTools()
    for (const stepOnly of ['my_team', 'delegate_to_member', 'ask_user', 'ask_permission']) {
      expect(user).not.toContain(stepOnly)
    }
  })

  it('o passo não apaga, não confirma, não responde e não entrega tarefa a time', async () => {
    const { created: k } = await mcp('create_task', { name: 'Tarefa protegida' })
    const project = await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Projeto protegido'
    })
    const notebook = await mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'create',
      name: 'Caderno protegido'
    })
    const section = await mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: notebook.created,
      name: 'Seção'
    })
    const { page_id } = await mcp('create_page', { section_id: section.created, title: 'Página' })
    const ask = (await mcp('feed', { action: 'publish', kind: 'confirmar', title: 'Pode?' })).item
    const other = await wf.write('Outra run', asking('eco'))
    const otherRun = await wf.run(other)
    await question(otherRun)

    const lines = [
      chamar('delete_tasks', { ids: [k] }),
      chamar('delete_page', { page_id }),
      chamar('bulk_update_tasks', { ids: [k], archive: true }),
      chamar('manage_structure', {
        entity: 'project',
        action: 'delete',
        target: 'Projeto protegido'
      }),
      chamar('manage_structure', { entity: 'tag', action: 'merge_tag', target: 'a', into: 'b' }),
      chamar('manage_notebooks', { entity: 'page', action: 'delete', id: page_id }),
      chamar('feed', { action: 'answer', id: ask.id, answer: 'sim' }),
      chamar('feed', { action: 'delete', ids: [ask.id] }),
      chamar('update_task', { id: k, team: 'Time passo' }),
      chamar('create_task', { name: 'Nova do passo', team: 'Time passo' }),
      chamar('update_task', { id: k, name: 'Renomeada', confirm_token: 'qualquer' })
    ]
    const step = await wf.write('Passo proibido', linear(lines.join('\n')))
    const out = await replies(step, 'a')

    expect(out).toHaveLength(lines.length)
    for (const reply of out) expect(reply).toMatchObject({ ok: false, code: 'forbidden' })

    const cancel = await replies(
      await wf.write(
        'Passo cancela',
        linear(chamar('workflow_runs', { action: 'cancel', run_id: otherRun }))
      ),
      'a'
    )
    expect(cancel[0].message).toBe('Um passo de workflow não cancela nem retoma execuções.')

    const kept = await mcp('get_task', { id: k })
    expect(kept.task.name).toBe('Tarefa protegida')
    expect(kept.task.archived).toBeFalsy()
    expect(kept.task.team_id ?? null).toBeNull()
    expect(project.created).toBeTruthy()
    const { projects } = await mcp('list_structure', {})
    expect((projects as Json[]).map((p) => p.name)).toContain('Projeto protegido')
    expect((await mcp('read_page', { page_id })).page_id).toBe(page_id)
    expect((await mcp('feed', { action: 'get', id: ask.id })).item.ask_state).toBe('aguardando')
    expect((await getRun(otherRun)).status).toBe('aguardando')
    expect((await mcp('search_tasks', { search: 'Nova do passo' })).total).toBe(0)
  })

  it('o token morre com o passo, cancelado ou encerrado, e no reinício', async () => {
    const listWith = (mcpRef: { url: string; authorization: string }): Promise<Json> =>
      rpc(mcpRef.url, mcpRef.authorization, 'tools/list', {})

    const sleeping = await wf.write('Token dormindo', linear('DORMIR'))
    const id = await wf.run(sleeping)
    const live = await callOf(id)
    const configFile = live.args[live.args.indexOf('--mcp-config') + 1]
    expect(existsSync(configFile)).toBe(true)
    expect((await listWith(live.mcp)).tools.length).toBeGreaterThan(0)

    await wf.cancel(id)
    await waitRun(id, 'cancelada')
    await expect(listWith(live.mcp)).rejects.toThrow(/HTTP 401/)
    expect(existsSync(configFile)).toBe(false)

    const quick = await wf.write('Token rápido', linear('eco'))
    const okRun = await wf.run(quick)
    await waitRun(okRun, 'ok')
    const finished = await callOf(okRun)
    await expect(listWith(finished.mcp)).rejects.toThrow(/HTTP 401/)
    expect(existsSync(finished.args[finished.args.indexOf('--mcp-config') + 1])).toBe(false)

    const again = await wf.run(sleeping)
    const beforeRestart = await callOf(again)
    await restart()
    await until(`o fim do processo ${beforeRestart.pid}`, async () => !isAlive(beforeRestart.pid))
    await expect(listWith(beforeRestart.mcp)).rejects.toThrow(/HTTP 401/)
  })

  // Decisão do usuário: o token de passo vê só a própria run, as sub-runs dela e os itens do Feed
  // ligados a elas; integrações são recusadas para o token de passo.
  it('[WF-09] um passo não lê execuções e respostas de outro time nem usa integrações', async () => {
    const teamA = await wf.team('Time A')
    const memberA = await wf.member(teamA, 'Dono A', ids.agent)
    const graphA = asking('SEGREDO-A')
    graphA.nodes[2] = { ...graphA.nodes[2], type: 'membro', member_id: memberA }
    const secret = await wf.write('Segredo A', graphA, { team_id: teamA })
    const runA = await wf.run(secret)
    const ask = await question(runA)
    const asked = (
      await mcp('feed', { action: 'publish', kind: 'texto', title: 'Qual?', run_id: runA })
    ).item
    await answer(asked.id, 'resposta-A')
    await answer(ask.id, 'sim')
    await waitRun(runA, 'ok')

    const teamB = await wf.team('Time B')
    const memberB = await wf.member(teamB, 'Curioso B', ids.agent)
    const lines = [
      chamar('workflow_runs', { action: 'get', run_id: runA }),
      chamar('workflow_runs', { action: 'list' }),
      chamar('feed', { action: 'list' }),
      chamar('feed', { action: 'get', id: asked.id }),
      chamar('integrations', { action: 'backup' })
    ]
    const spy = await wf.write('Espião B', ofMember(memberB, lines.join('\n')), { team_id: teamB })
    const done = await waitRun(await wf.run(spy), 'ok')
    const output = stepOf(done, 'membro').output as string

    expect(output).not.toContain('SEGREDO-A')
    expect(output).not.toContain('resposta-A')
    expect(toolReplies(output).at(-1)).toMatchObject({ ok: false })
  })

  it('[WF-03] membro não iterativo não pergunta ao usuário pelo feed', async () => {
    const lines = [
      chamar('feed', { action: 'publish', kind: 'confirmar', title: 'Posso?' }),
      chamar('feed', { action: 'publish', kind: 'informativo', title: 'Só aviso' })
    ]
    const w = await wf.write('Pergunta escondida', ofMember(ids.unlisted, lines.join('\n')), {
      team_id: ids.team
    })
    const id = await wf.run(w)
    const done = await waitRun(id, 'ok')
    const [question_, notice] = toolReplies(stepOf(done, 'membro').output)

    expect(notice.ok).toBe(true)
    expect(question_.ok).toBe(false)
    const { items } = await mcp('feed', { action: 'list', state: 'aguardando', run_id: id })
    expect(items).toEqual([])
  })
})

describe('chaves dos apoios', () => {
  const off = { helper_agents: false, step_toolset: false, short_output: false }
  const launchOf = (runId: number): { args: string; path: string } => {
    const call = calls().find((c) => c.run === runId) as Json
    return { args: call.args.join(' '), path: call.env.PATH }
  }

  it('desligadas, o passo sai sem apoios, toolset nem pasta de material longo', async () => {
    const on = await waitRun(await wf.run(await wf.write('Apoios ligados', linear('eco'))), 'ok')
    const withAll = launchOf(on.id)
    expect(withAll.args).toContain('pamis-coletor')
    expect(withAll.args).toContain('--add-dir')
    expect(withAll.path).toContain('.plugin/bin')

    const none = await waitRun(
      await wf.run(await wf.write('Apoios desligados', linear('eco'), off)),
      'ok'
    )
    const without = launchOf(none.id)
    expect(without.args).not.toContain('pamis-coletor')
    expect(without.args).not.toContain('--add-dir')
    expect(without.path).not.toContain('.plugin/bin')
  })

  it('a retomada usa o valor de quando a execução começou', async () => {
    const workflowId = await wf.write('Apoios no retrato', asking('eco'), off)
    const id = await wf.run(workflowId)
    const item = await question(id)
    await mcp('write_workflow', {
      workflow_id: workflowId,
      helper_agents: true,
      step_toolset: true,
      short_output: true
    })
    await answer(item.id, 'sim')
    await waitRun(id, 'ok')
    const resumed = launchOf(id)
    expect(resumed.args).not.toContain('pamis-coletor')
    expect(resumed.args).not.toContain('--add-dir')
    expect(resumed.path).not.toContain('.plugin/bin')
  })
})
