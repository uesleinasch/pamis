import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, ofMember, tempDir } from './fixtures'
import { at, e2eApp, edge, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, getRun, waitRun, question, answer } = app
const wf = api(mcp, fail)

let teamId = 0
let iterativeId = 0

const autoMode = (runId: number, on: boolean): Promise<Json> =>
  mcp('workflow_runs', { action: 'auto_mode', run_id: runId, on })
const itemsOf = async (runId: number): Promise<Json[]> =>
  (await mcp('feed', { action: 'list', run_id: runId })).items
const decisionOf = (output: string): Json => JSON.parse(output.replace(/^PERMISSAO /, ''))
const replyOf = (output: string): Json => JSON.parse(output.replace(/^RESPOSTA /, ''))

beforeAll(async () => {
  const agent = await wf.agent('Agente auto mode')
  teamId = await wf.team('Time auto mode')
  iterativeId = await wf.member(teamId, 'Iterativo auto', agent, { iterative: true })
})

afterEach(() => wf.cancelAll())

describe('auto mode da execução', () => {
  const graph = {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'a', type: 'instrucao', position: at(280), prompt: 'PERMISSAO' },
      { id: 'b', type: 'instrucao', position: at(560), prompt: 'PERMISSAO' },
      { id: 'q', type: 'pergunta', position: at(840), prompt: 'Seguir?', ask: 'confirmar' },
      { id: 'c', type: 'instrucao', position: at(1120), prompt: 'COMANDO_DESTRUTIVO' },
      { id: 'fim', type: 'fim', position: at(1400) }
    ],
    edges: [
      edge('inicio', 'a'),
      edge('a', 'b'),
      edge('b', 'q'),
      edge('q', 'c', 'sim'),
      edge('q', 'fim', 'nao'),
      edge('c', 'fim')
    ]
  }

  it('aprova o pedido aberto, os próximos e a Pergunta; o destrutivo segue esperando', async () => {
    const w = await wf.write('Auto mode', graph, { permission_mode: 'restrito' })
    const runId = await wf.run(w)
    const first = await question(runId)
    expect(first.kind).toBe('permissao')
    expect((await getRun(runId)).auto_mode).toBe(false)

    expect(await autoMode(runId, true)).toMatchObject({ run_id: runId, auto_mode: true })

    const destructive = await until('o pedido do comando destrutivo', async () =>
      (await itemsOf(runId)).find(
        (i) => i.ask_state === 'aguardando' && String(i.permission_input).includes('--force')
      )
    )
    expect(destructive.permission_rule).toBeNull()

    const answered = (await itemsOf(runId))
      .filter((i) => i.ask_state === 'respondida')
      .map((i) => [i.kind, i.answer])
    expect(answered).toEqual(
      expect.arrayContaining([
        ['permissao', 'permitir'],
        ['permissao', 'permitir'],
        ['confirmar', 'sim']
      ])
    )
    expect(answered).toHaveLength(3)

    const midway = await getRun(runId)
    expect(midway.auto_mode).toBe(true)
    for (const node of ['a', 'b']) {
      expect(decisionOf(stepOf(midway, node).output).behavior).toBe('allow')
    }
    expect(stepOf(midway, 'c')).toBeDefined()

    await answer(destructive.id, 'negar')
    const done = await waitRun(runId, 'ok')
    expect(decisionOf(stepOf(done, 'c').output).behavior).toBe('deny')
  })

  it('permite o comando destrutivo dentro da pasta da execução e pede o de fora', async () => {
    const w = await wf.write(
      'Auto mode na pasta',
      {
        nodes: [
          { id: 'inicio', type: 'inicio', position: at(0) },
          { id: 't', type: 'pergunta', position: at(280), prompt: 'Qual?', ask: 'texto' },
          {
            id: 'dentro',
            type: 'instrucao',
            position: at(560),
            prompt: 'PERMISSAO_CMD rm -rf dist'
          },
          {
            id: 'fora',
            type: 'instrucao',
            position: at(840),
            prompt: 'PERMISSAO_CMD rm -rf ../outra'
          },
          { id: 'fim', type: 'fim', position: at(1120) }
        ],
        edges: [
          edge('inicio', 't'),
          edge('t', 'dentro'),
          edge('dentro', 'fora'),
          edge('fora', 'fim')
        ]
      },
      { permission_mode: 'total', working_dir: tempDir() }
    )
    const runId = await wf.run(w)
    const text = await question(runId)
    await autoMode(runId, true)
    await answer(text.id, 'qualquer')

    const outside = await until('o pedido de fora da pasta', async () =>
      (await itemsOf(runId)).find(
        (i) => i.ask_state === 'aguardando' && String(i.permission_input).includes('../outra')
      )
    )
    expect(decisionOf(stepOf(await getRun(runId), 'dentro').output).behavior).toBe('allow')
    await answer(outside.id, 'negar')
    const done = await waitRun(runId, 'ok')
    expect(decisionOf(stepOf(done, 'fora').output).behavior).toBe('deny')
  })

  it('responde Sim ao ask_user Confirmar e deixa a pergunta de texto para o usuário', async () => {
    const w = await wf.write('Auto mode ask_user', ofMember(iterativeId), { team_id: teamId })

    const confirm = await wf.run(w, 'PERGUNTAR confirmar Pode seguir?')
    await question(confirm)
    await autoMode(confirm, true)
    const ok = await waitRun(confirm, 'ok')
    expect(replyOf(stepOf(ok, 'membro').output)).toMatchObject({
      state: 'respondida',
      answer: 'sim'
    })

    const text = await wf.run(w, 'PERGUNTAR texto Qual cor?')
    const item = await question(text)
    await autoMode(text, true)
    expect((await itemsOf(text)).find((i) => i.id === item.id)?.ask_state).toBe('aguardando')
    await answer(item.id, 'azul')
    const done = await waitRun(text, 'ok')
    expect(replyOf(stepOf(done, 'membro').output)).toMatchObject({ answer: 'azul' })
  })

  it('desligado volta a pedir, e on é obrigatório', async () => {
    const w = await wf.write(
      'Auto mode desliga',
      {
        nodes: [
          { id: 'inicio', type: 'inicio', position: at(0) },
          { id: 't', type: 'pergunta', position: at(280), prompt: 'Qual?', ask: 'texto' },
          { id: 'a', type: 'instrucao', position: at(560), prompt: 'PERMISSAO' },
          { id: 'fim', type: 'fim', position: at(840) }
        ],
        edges: [edge('inicio', 't'), edge('t', 'a'), edge('a', 'fim')]
      },
      { permission_mode: 'restrito' }
    )
    const runId = await wf.run(w)
    const text = await question(runId)
    await autoMode(runId, true)
    expect(await autoMode(runId, false)).toMatchObject({ auto_mode: false })
    await answer(text.id, 'qualquer')

    const asked = await until('o pedido de permissão', async () =>
      (await itemsOf(runId)).find((i) => i.kind === 'permissao')
    )
    expect(asked.ask_state).toBe('aguardando')
    await answer(asked.id, 'permitir')
    await waitRun(runId, 'ok')

    const missing = await fail('workflow_runs', { action: 'auto_mode', run_id: runId })
    expect(missing.code).toBe('validation')
  })
})
