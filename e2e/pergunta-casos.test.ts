import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { at, edge, isAlive, stepOf, until, e2eApp, type Json } from './harness'

const { dir, mcp, calls, getRun, waitRun, question, answer, stop, start, restart, sql } = e2eApp()

const ids = {
  iterativo: 0,
  executor: 0,
  permissao: 0,
  destrutivo: 0,
  prazoConfirmar: 0,
  prazoTexto: 0,
  topo: 0,
  dormir: 0
}

const run = async (workflowId: number, input?: string): Promise<number> =>
  (await mcp('run_workflow', { workflow_id: workflowId, input })).run_id

const write = async (name: string, graph: Json, extra: Json = {}): Promise<number> =>
  (await mcp('write_workflow', { name, graph, ...extra })).workflow.id

const outputAfter = (prefix: string, text: string): Json => {
  expect(text.startsWith(prefix)).toBe(true)
  return JSON.parse(text.slice(prefix.length))
}

beforeAll(async () => {
  const agent = await mcp('manage_agents', {
    kind: 'agent',
    action: 'create',
    fields: { name: 'Agente E2E', instructions: 'Faça o que o prompt pede.' }
  })
  const team = await mcp('manage_teams', {
    entity: 'team',
    action: 'create',
    fields: { default_model: 'Haiku 5.5', name: 'Time E2E' }
  })
  const member = async (role: string, iterative: boolean): Promise<number> =>
    (
      await mcp('manage_teams', {
        entity: 'member',
        action: 'create',
        team_id: team.id,
        fields: { role, responsibility: 'Testa.', agent_id: agent.id, iterative }
      })
    ).member.id
  const executor = await member('Executor', false)
  const iterativo = await member('Iterativo', true)
  const ofMember = (memberId: number): Json => ({
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      {
        id: 'membro',
        type: 'membro',
        position: at(280),
        member_id: memberId,
        prompt: '{{entrada}}'
      },
      { id: 'fim', type: 'fim', position: at(560) }
    ],
    edges: [edge('inicio', 'membro'), edge('membro', 'fim')]
  })
  ids.executor = await write('E2E executor', ofMember(executor), { team_id: team.id })
  ids.iterativo = await write('E2E iterativo', ofMember(iterativo), { team_id: team.id })

  ids.permissao = await write(
    'E2E permissão',
    {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        { id: 'a', type: 'instrucao', position: at(280), prompt: 'PERMISSAO' },
        { id: 'b', type: 'instrucao', position: at(560), prompt: 'depois' },
        { id: 'fim', type: 'fim', position: at(840) }
      ],
      edges: [edge('inicio', 'a'), edge('a', 'b'), edge('b', 'fim')]
    },
    { permission_mode: 'restrito' }
  )

  ids.destrutivo = await write(
    'E2E destrutivo',
    {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        { id: 'a', type: 'instrucao', position: at(280), prompt: 'COMANDO_DESTRUTIVO' },
        { id: 'fim', type: 'fim', position: at(560) }
      ],
      edges: [edge('inicio', 'a'), edge('a', 'fim')]
    },
    { permission_mode: 'restrito' }
  )

  ids.prazoConfirmar = await write(
    'E2E prazo confirmar',
    {
      nodes: [
        { id: 'inicio', type: 'inicio', position: at(0) },
        {
          id: 'c',
          type: 'pergunta',
          position: at(280),
          prompt: 'Prazo?',
          ask: 'confirmar',
          deadline_minutes: 60
        },
        {
          id: 'membro',
          type: 'membro',
          position: at(560, 160),
          member_id: executor,
          prompt: 'depois do prazo'
        },
        { id: 'fim', type: 'fim', position: at(840) }
      ],
      edges: [
        edge('inicio', 'c'),
        edge('c', 'fim', 'sim'),
        edge('c', 'membro', 'nao'),
        edge('membro', 'fim')
      ]
    },
    { team_id: team.id }
  )
  ids.prazoTexto = await write('E2E prazo texto', {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      {
        id: 't',
        type: 'pergunta',
        position: at(280),
        prompt: 'Nome?',
        ask: 'texto',
        deadline_minutes: 60
      },
      { id: 'fim', type: 'fim', position: at(560) }
    ],
    edges: [edge('inicio', 't'), edge('t', 'fim')]
  })

  ids.topo = await write('E2E topo', {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'p1', type: 'pergunta', position: at(280), prompt: 'Seguir?', ask: 'confirmar' },
      { id: 'p2', type: 'pergunta', position: at(560), prompt: 'Qual o nome?', ask: 'texto' },
      { id: 'eco', type: 'instrucao', position: at(840), prompt: '{{anterior}}' },
      { id: 'fim', type: 'fim', position: at(1120) }
    ],
    edges: [
      edge('inicio', 'p1'),
      edge('p1', 'p2', 'sim'),
      edge('p1', 'fim', 'nao'),
      edge('p2', 'eco'),
      edge('eco', 'fim')
    ]
  })

  ids.dormir = await write('E2E dormir', {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'd', type: 'instrucao', position: at(280), prompt: 'DORMIR' },
      { id: 'fim', type: 'fim', position: at(560) }
    ],
    edges: [edge('inicio', 'd'), edge('d', 'fim')]
  })
})

describe('ask_user (membro iterativo)', () => {
  it('a resposta chega ao processo vivo como retorno da tool', async () => {
    const runId = await run(ids.iterativo, 'PERGUNTAR texto Qual a cor?')
    const item = await question(runId)
    expect(item).toMatchObject({ kind: 'texto', title: 'Qual a cor?', origin: 'time' })
    const waiting = await waitRun(runId, 'aguardando')
    expect(stepOf(waiting, 'membro').status).toBe('aguardando')

    await answer(item.id, 'azul')

    const done = await waitRun(runId, 'ok')
    expect(outputAfter('RESPOSTA ', done.output)).toMatchObject({
      state: 'respondida',
      answer: 'azul'
    })
  })

  it('com o processo morto, a resposta relança o passo por --resume na mesma sessão', async () => {
    const runId = await run(ids.iterativo, 'PERGUNTAR confirmar Pode seguir? DESISTIR')
    const item = await question(runId)
    expect(item.kind).toBe('confirmar')
    writeFileSync(join(dir, 'desistir'), '')
    try {
      await waitRun(runId, 'aguardando', (r) => r.cost_usd > 0)
    } finally {
      rmSync(join(dir, 'desistir'))
    }

    await answer(item.id, 'sim')

    const done = await waitRun(runId, 'ok')
    expect(done.output).toMatch(/^RETOMADA: /)
    expect(done.output).toContain('Pergunta: Pode seguir?')
    expect(done.output).toContain('Resposta do usuário: Sim')
    const [first, resumed] = calls().filter((c) => c.run === runId)
    expect(first.resumed).toBeNull()
    expect(resumed.step).toBe(first.step)
    expect(resumed.resumed).toBe(
      readFileSync(join(dir, 'sessions', `passo-${runId}-${first.step}`), 'utf8')
    )
  })

  it('só o membro iterativo tem ask_user no tools/list', async () => {
    const tools = async (workflowId: number): Promise<string[]> => {
      const done = await waitRun(await run(workflowId, 'LISTAR_TOOLS'), 'ok')
      return (done.output as string).replace(/^TOOLS /, '').split(',')
    }
    expect(await tools(ids.executor)).not.toContain('ask_user')
    expect(await tools(ids.iterativo)).toContain('ask_user')
  })
})

describe('ask_permission (passo restrito)', () => {
  const ask = async (reply: string): Promise<{ runId: number; item: Json; decision: Json }> => {
    const runId = await run(ids.permissao)
    const item = await question(runId)
    expect(item).toMatchObject({ kind: 'permissao', permission_tool: 'Bash' })
    await answer(item.id, reply)
    const done = await waitRun(runId, 'ok')
    return { runId, item, decision: outputAfter('PERMISSAO ', stepOf(done, 'a').output) }
  }
  const argsOf = (runId: number, nth: number): string[] =>
    calls().filter((c) => c.run === runId)[nth].args

  it('permitir e negar voltam ao passo como allow e deny', async () => {
    const allowed = await ask('permitir')
    expect(allowed.decision).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' } })
    const args = argsOf(allowed.runId, 0)
    expect(args[args.indexOf('--permission-prompt-tool') + 1]).toBe('mcp__pamis__ask_permission')

    const denied = await ask('negar')
    expect(denied.decision.behavior).toBe('deny')
  })

  it('sempre permitir grava a regra no workflow e o passo seguinte a recebe', async () => {
    const { runId, item, decision } = await ask('sempre')
    expect(decision.behavior).toBe('allow')

    const { workflow } = await mcp('list_workflows', { workflow_id: ids.permissao })
    expect(workflow.allowed_tools).toContainEqual(
      expect.objectContaining({
        rule: 'Bash(npm test)',
        origin: expect.objectContaining({ run_id: runId, feed_item_id: item.id })
      })
    )
    expect(argsOf(runId, 0)).not.toContain('Bash(npm test)')
    expect(argsOf(runId, 1)).toContain('Bash(npm test)')
  })
})

describe('comando destrutivo', () => {
  it('pede ao usuário com o hook no passo e "sempre" não grava regra', async () => {
    const runId = await run(ids.destrutivo)
    const item = await question(runId)
    expect(item).toMatchObject({
      kind: 'permissao',
      permission_tool: 'Bash',
      permission_rule: null
    })
    await answer(item.id, 'sempre')
    const done = await waitRun(runId, 'ok')
    expect(outputAfter('PERMISSAO ', stepOf(done, 'a').output).behavior).toBe('allow')

    const { workflow } = await mcp('list_workflows', { workflow_id: ids.destrutivo })
    expect(workflow.allowed_tools).toEqual([])
    const args = calls().find((c) => c.run === runId)!.args
    const settings = JSON.parse(args[args.indexOf('--settings') + 1])
    expect(settings.hooks.PreToolUse[0].hooks[0]).toMatchObject({
      type: 'command',
      onFailure: 'block',
      command: expect.stringMatching(/ELECTRON_RUN_AS_NODE=1 .*commandGuardHook/)
    })
  })
})

describe('prazo vencido', () => {
  it('confirmar segue pelo Não e texto falha a run', async () => {
    const confirmRun = await run(ids.prazoConfirmar)
    const textRun = await run(ids.prazoTexto)
    const confirmItem = await question(confirmRun)
    const textItem = await question(textRun)
    expect(confirmItem.expires_at).toBeTruthy()

    await stop()
    sql(
      "UPDATE feed_items SET expires_at = '2000-01-01 00:00:00' WHERE ask_state = 'aguardando' AND expires_at IS NOT NULL"
    )
    await start()

    const confirmed = await waitRun(confirmRun, 'ok')
    expect(stepOf(confirmed, 'c').output).toBe('Não')
    expect(stepOf(confirmed, 'membro').status).toBe('ok')
    await waitRun(textRun, 'falhou')
    for (const id of [confirmItem.id, textItem.id]) {
      expect((await mcp('feed', { action: 'get', id })).item.ask_state).toBe('expirada')
    }
  })
})

describe('app morto com SIGKILL', () => {
  it('a run aguardando segue depois, e a pergunta de texto atravessa o app fechado', async () => {
    const runId = await run(ids.topo)
    const confirm = await question(runId)

    await restart('SIGKILL')

    expect((await getRun(runId)).status).toBe('aguardando')
    await answer(confirm.id, 'sim')
    const text = await question(runId)

    await restart()

    expect((await getRun(runId)).status).toBe('aguardando')
    await answer(text.id, 'Joana')
    const done = await waitRun(runId, 'ok')
    expect(stepOf(done, 'p2').output).toBe('Joana')
    expect(done.output).toBe('ECO: Joana')
  })

  it('o passo que rodava falha e o processo órfão é morto na abertura', async () => {
    const runId = await run(ids.dormir)
    const step = await until('o passo rodando', async () => calls().find((c) => c.run === runId))
    expect(isAlive(step.pid)).toBe(true)

    await restart('SIGKILL')

    await waitRun(runId, 'falhou')
    await until(`o fim do processo ${step.pid}`, async () => !isAlive(step.pid))
  })
})
