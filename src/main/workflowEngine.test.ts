import { describe, expect, it } from 'vitest'
import type { WorkflowEdge, WorkflowGraph, WorkflowNode } from '@shared/types'
import {
  answerRun,
  driveRun,
  evaluateRule,
  questionOutcome,
  stepReplyPrompt,
  subRunReplyPrompt,
  parseConditionAnswer,
  resumeRun,
  startRun,
  type EngineOptions,
  type EngineStepOutcome,
  type EngineStepRequest
} from './workflowEngine'

const at = { x: 0, y: 0 }
const node = (
  id: string,
  type: WorkflowNode['type'],
  extra: Partial<WorkflowNode> = {}
): WorkflowNode => ({ id, type, position: at, ...extra })
const agente = (id: string, extra: Partial<WorkflowNode> = {}): WorkflowNode =>
  node(id, 'agente', { agent_id: 1, prompt: `faça ${id}`, ...extra })
const edge = (source: string, target: string, extra: Partial<WorkflowEdge> = {}): WorkflowEdge => ({
  id: `${source}-${extra.output ?? ''}-${target}`,
  source,
  target,
  ...extra
})
const aprovado = { type: 'regra', rule: 'contem', value: 'APROVADO' } as const

// ini → exec → rev → cond(sim → fim, nao → exec, até 3×)
const REVIEW_LOOP: WorkflowGraph = {
  nodes: [
    node('ini', 'inicio'),
    agente('exec'),
    agente('rev'),
    node('cond', 'condicao', { condition: aprovado }),
    node('fim', 'fim')
  ],
  edges: [
    edge('ini', 'exec'),
    edge('exec', 'rev'),
    edge('rev', 'cond'),
    edge('cond', 'fim', { output: 'sim' }),
    edge('cond', 'exec', { output: 'nao', max_loops: 3 })
  ]
}

type Script = (req: EngineStepRequest, n: number) => EngineStepOutcome | Promise<EngineStepOutcome>

interface Harness {
  calls: EngineStepRequest[]
  opts: EngineOptions
  visited: () => string[]
}

function harness(script: Script, extra: Partial<EngineOptions> = {}): Harness {
  const calls: EngineStepRequest[] = []
  const opts: EngineOptions = {
    sessionMode: 'unica',
    stepTimeoutSeconds: 60,
    runStep: async (req) => {
      calls.push(req)
      return script(req, calls.length)
    },
    ...extra
  }
  return { calls, opts, visited: () => calls.map((c) => `${c.node.id}#${c.iteration}`) }
}

const ok = (output: string, extra: Partial<EngineStepOutcome> = {}): EngineStepOutcome => ({
  ok: true,
  output,
  costUsd: 0.01,
  ...extra
})

function waitForAbort(req: EngineStepRequest): Promise<EngineStepOutcome> {
  return new Promise((resolve) =>
    req.signal.addEventListener('abort', () => resolve({ ok: false, error: 'morto' }))
  )
}

describe('driveRun', () => {
  it('anda do Início ao Fim, troca variáveis e continua a sessão única', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        agente('a', { prompt: 'entrada={{entrada}}' }),
        agente('b', { prompt: '{{anterior}} / {{no.a.saida}} / {{task.nome}}' }),
        node('fim', 'fim')
      ],
      edges: [edge('ini', 'a'), edge('a', 'b'), edge('b', 'fim')]
    }
    const h = harness((req, n) => ok(`saida ${req.node.id}`, { sessionId: `s${n}` }), {
      variables: { entrada: 'oi', 'task.nome': 'Tarefa' }
    })
    const end = await driveRun(startRun(g), h.opts)

    expect(end).toMatchObject({ status: 'ok', output: 'saida b', error: null, costUsd: 0.02 })
    expect(h.calls.map((c) => c.prompt)).toEqual(['entrada=oi', 'saida a / saida a / Tarefa'])
    expect(h.calls.map((c) => c.session)).toEqual([
      { mode: 'nova', id: null, previousIdentity: null },
      { mode: 'continuar', id: 's1', previousIdentity: null }
    ])
  })

  it('repassa a identidade da sessão retomada e respeita Nova e Bifurcar', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        agente('a'),
        agente('b', { session: 'bifurcar' }),
        agente('c', { session: 'nova' })
      ],
      edges: [edge('ini', 'a'), edge('a', 'b'), edge('b', 'c')]
    }
    const h = harness((req, n) => ok('x', { sessionId: `s${n}`, identity: `id-${req.node.id}` }))
    await driveRun(startRun(g), h.opts)
    expect(h.calls.map((c) => c.session)).toEqual([
      { mode: 'nova', id: null, previousIdentity: null },
      { mode: 'bifurcar', id: 's1', previousIdentity: 'id-a' },
      { mode: 'nova', id: null, previousIdentity: null }
    ])
  })

  it('no modo nova, cada passo começa sessão limpa', async () => {
    const h = harness((_, n) => ok('APROVADO', { sessionId: `s${n}` }), { sessionMode: 'nova' })
    await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(h.calls.every((c) => c.session.mode === 'nova' && c.session.id === null)).toBe(true)
  })

  it('pausa no limite do laço, com um passo novo por volta', async () => {
    const h = harness(() => ok('reprovado'))
    const paused = await driveRun(startRun(REVIEW_LOOP), h.opts)

    expect(paused).toMatchObject({
      status: 'pausada',
      pause: { edge_id: 'cond-nao-exec' },
      pauseReason: 'O laço chegou ao limite de 3 voltas.'
    })
    expect(h.visited().filter((v) => v.startsWith('exec'))).toEqual([
      'exec#0',
      'exec#1',
      'exec#2',
      'exec#3'
    ])
  })

  it('retoma a pausa com mais N voltas', async () => {
    const h = harness(() => ok('reprovado'))
    const paused = await driveRun(startRun(REVIEW_LOOP), h.opts)
    const again = await resumeRun(paused, { type: 'continuar', loops: 2 }, h.opts)

    expect(again.status).toBe('pausada')
    expect(
      h
        .visited()
        .filter((v) => v.startsWith('rev'))
        .at(-1)
    ).toBe('rev#5')
    expect(again.pauseReason).toBe('O laço chegou ao limite de 5 voltas.')
  })

  it('retoma a pausa seguindo pela saída do laço', async () => {
    const h = harness(() => ok('reprovado'))
    const paused = await driveRun(startRun(REVIEW_LOOP), h.opts)
    const before = h.calls.length
    const end = await resumeRun(paused, { type: 'sair' }, h.opts)

    expect(end).toMatchObject({ status: 'ok', output: 'reprovado', pause: null })
    expect(h.calls.length).toBe(before)
  })

  it('retoma a pausa encerrando a run', async () => {
    const h = harness(() => ok('reprovado'))
    const paused = await driveRun(startRun(REVIEW_LOOP), h.opts)
    const end = await resumeRun(paused, { type: 'encerrar' }, h.opts)
    expect(end).toMatchObject({ status: 'cancelada', output: 'reprovado', error: null })
  })

  it('Condição por IA com resposta inválida falha a run', async () => {
    const g: WorkflowGraph = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) =>
        n.id === 'cond'
          ? { ...n, condition: { type: 'ia', criterion: 'O {{no.exec.saida}} está bom?' } }
          : n
      )
    }
    const h = harness((req) => ok(req.kind === 'condicao' ? 'talvez' : `saida ${req.node.id}`))
    const end = await driveRun(startRun(g), h.opts)

    expect(end.status).toBe('falhou')
    expect(end.error).toContain('"talvez"')
    const cond = h.calls.find((c) => c.kind === 'condicao')
    expect(cond).toMatchObject({
      node: { id: 'cond', model: 'claude-haiku-5-5' },
      session: { mode: 'nova', id: null }
    })
    expect(cond?.prompt).toContain('Critério: O saida exec está bom?')
    expect(cond?.prompt).toContain('saida rev')
  })

  it('Condição por IA válida escolhe o ramo e soma o custo', async () => {
    const g: WorkflowGraph = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) =>
        n.id === 'cond' ? { ...n, condition: { type: 'ia', criterion: 'ok?' } } : n
      )
    }
    const h = harness((req) => ok(req.kind === 'condicao' ? ' Sim. ' : 'feito'))
    const end = await driveRun(startRun(g), h.opts)
    expect(end).toMatchObject({ status: 'ok', output: 'feito', costUsd: 0.03 })
  })

  it('Condição por IA usa o modelo do nó quando ele define um', async () => {
    const g: WorkflowGraph = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) =>
        n.id === 'cond' ? { ...n, model: 'sonnet', condition: { type: 'ia', criterion: 'ok?' } } : n
      )
    }
    const h = harness((req) => ok(req.kind === 'condicao' ? 'sim' : 'feito'))
    await driveRun(startRun(g), h.opts)
    expect(h.calls.find((c) => c.kind === 'condicao')?.node.model).toBe('sonnet')
  })

  it('passo que falha seguido de Condição "falhou" segue pelo ramo de erro', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        agente('a'),
        node('cond', 'condicao', { condition: { type: 'regra', rule: 'falhou' } }),
        agente('conserta', { prompt: 'erro: {{anterior}}' }),
        node('fim', 'fim')
      ],
      edges: [
        edge('ini', 'a'),
        edge('a', 'cond'),
        edge('cond', 'conserta', { output: 'sim' }),
        edge('cond', 'fim', { output: 'nao' }),
        edge('conserta', 'fim')
      ]
    }
    const recorded: unknown[] = []
    const h = harness(
      (req) => (req.node.id === 'a' ? { ok: false, error: 'quebrou' } : ok('consertado')),
      { recordCondition: (r) => recorded.push([r.node.id, r.iteration, r.branch]) }
    )
    const end = await driveRun(startRun(g), h.opts)

    expect(end).toMatchObject({ status: 'ok', output: 'consertado', error: null })
    expect(h.calls[1].prompt).toBe('erro: quebrou')
    expect(recorded).toEqual([['cond', 0, 'sim']])
  })

  it('passo que falha sem Condição de erro encerra a run', async () => {
    const h = harness(() => ({ ok: false, error: 'quebrou' }))
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(end).toMatchObject({ status: 'falhou', error: 'quebrou' })
    expect(h.calls).toHaveLength(1)
  })

  it('Fim marcado como falha encerra como falhou', async () => {
    const g: WorkflowGraph = {
      ...REVIEW_LOOP,
      nodes: REVIEW_LOOP.nodes.map((n) => (n.id === 'fim' ? { ...n, result: 'falhou' } : n))
    }
    const end = await driveRun(startRun(g), harness(() => ok('APROVADO')).opts)
    expect(end).toMatchObject({ status: 'falhou', output: 'APROVADO' })
    expect(end.error).toContain('Fim')
  })

  it('no laço, o nó Membro com continuar retoma a sessão do próprio membro', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        node('m', 'membro', {
          member_id: 10,
          prompt: 'como {{membro.cargo}}',
          session: 'continuar'
        }),
        agente('rev', { session: 'nova' }),
        node('cond', 'condicao', { condition: aprovado }),
        node('fim', 'fim')
      ],
      edges: [
        edge('ini', 'm'),
        edge('m', 'rev'),
        edge('rev', 'cond'),
        edge('cond', 'fim', { output: 'sim' }),
        edge('cond', 'm', { output: 'nao', max_loops: 3 })
      ]
    }
    let memberCalls = 0
    const h = harness(
      (req) => {
        if (req.node.id === 'rev')
          return ok(memberCalls >= 3 ? 'APROVADO' : 'não', { sessionId: 'rev' })
        memberCalls += 1
        return ok('feito', { sessionId: 'membro-10' })
      },
      { memberRoles: { 10: 'Engenheiro' } }
    )
    const end = await driveRun(startRun(g), h.opts)

    expect(end.status).toBe('ok')
    const member = h.calls.filter((c) => c.node.id === 'm')
    expect(member.map((c) => [c.iteration, c.session.mode, c.session.id])).toEqual([
      [0, 'nova', null],
      [1, 'continuar', 'membro-10'],
      [2, 'continuar', 'membro-10']
    ])
    expect(member[0].prompt).toBe('como Engenheiro')
  })

  it('no padrão, o nó Membro começa sessão nova em toda volta e em todo nó', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        node('m', 'membro', { member_id: 10, prompt: 'faça' }),
        node('m2', 'membro', { member_id: 10, prompt: 'de novo' }),
        node('fim', 'fim')
      ],
      edges: [edge('ini', 'm'), edge('m', 'm2'), edge('m2', 'fim')]
    }
    const h = harness(() => ok('feito', { sessionId: 'membro-10', identity: 'id' }), {
      sessionMode: 'unica'
    })
    const end = await driveRun(startRun(g), h.opts)

    expect(end.status).toBe('ok')
    expect(h.calls.map((c) => c.session)).toEqual([
      { mode: 'nova', id: null, previousIdentity: null },
      { mode: 'nova', id: null, previousIdentity: null }
    ])
    expect(h.calls[1].memberSessions[10]).toEqual({ id: 'membro-10', identity: 'id' })
  })

  it('cada passo recebe só o que sobra do teto e a run falha quando ele acaba', async () => {
    const h = harness(() => ok('reprovado', { costUsd: 0.6 }), { budgetUsd: 1 })
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)

    expect(h.calls.map((c) => c.budgetUsd)).toEqual([1, expect.closeTo(0.4)])
    expect(end).toMatchObject({ status: 'falhou', error: 'O teto de gasto da run acabou.' })
    expect(end.costUsd).toBeCloseTo(1.2)
  })

  it('cancelar no meio mata o passo em curso e encerra a run', async () => {
    const run = new AbortController()
    const h = harness(
      (req, n) => {
        if (n === 1) return ok('um')
        queueMicrotask(() => run.abort())
        return waitForAbort(req)
      },
      { signal: run.signal }
    )
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)

    expect(end).toMatchObject({ status: 'cancelada', output: 'um', error: null })
    expect(h.calls).toHaveLength(2)
    expect(h.calls[1].signal.aborted).toBe(true)
  })

  it('passo que passa do tempo limite é abortado e falha', async () => {
    const h = harness((req) => waitForAbort(req), { stepTimeoutSeconds: 0.01 })
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(end.status).toBe('falhou')
    expect(end.error).toContain('tempo limite')
    expect(h.calls[0].timeoutSeconds).toBe(0.01)
  })

  it('o tempo em que o passo espera um filho não conta no tempo limite', async () => {
    const h = harness(
      async (req) => {
        const release = req.hold()
        await new Promise((r) => setTimeout(r, 60))
        release()
        return ok('APROVADO')
      },
      { stepTimeoutSeconds: 0.03 }
    )
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(end.status).toBe('ok')
    expect(h.calls.every((c) => !c.signal.aborted)).toBe(true)
  })

  it('passos filhos: custo da árvore na run e sessão do subordinado no nó seguinte', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        node('chefe', 'membro', { member_id: 1, prompt: 'chefie' }),
        node('sub', 'membro', { member_id: 2, prompt: 'continue', session: 'continuar' }),
        node('fim', 'fim')
      ],
      edges: [edge('ini', 'chefe'), edge('chefe', 'sub'), edge('sub', 'fim')]
    }
    const h = harness(
      (req) =>
        req.node.id === 'chefe'
          ? ok('delegado', {
              sessionId: 'chefe-s',
              costUsd: 0.5,
              memberSessions: { 2: { id: 'sub-s', identity: 'sub-id' } }
            })
          : ok('fim', { sessionId: 'sub-s' }),
      { budgetUsd: 2 }
    )
    const end = await driveRun(startRun(g), h.opts)

    expect(end.status).toBe('ok')
    expect(end.costUsd).toBeCloseTo(0.51)
    expect(h.calls[1].session).toEqual({
      mode: 'continuar',
      id: 'sub-s',
      previousIdentity: 'sub-id'
    })
    expect(h.calls[1]).toMatchObject({ runCostUsd: 0.5, budgetUsd: 1.5 })
    expect(h.calls[1].memberSessions[2]).toEqual({ id: 'sub-s', identity: 'sub-id' })
    expect(h.calls[1].memberSessions[1]?.id).toBe('chefe-s')
  })

  it('workflow com sessão dos membros em continuar: o nó Membro no padrão segue a do membro', async () => {
    const g: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        node('chefe', 'membro', { member_id: 1, prompt: 'chefie' }),
        node('sub', 'membro', { member_id: 2, prompt: 'continue' }),
        node('fim', 'fim')
      ],
      edges: [edge('ini', 'chefe'), edge('chefe', 'sub'), edge('sub', 'fim')]
    }
    const chefe = (req: EngineStepRequest): EngineStepOutcome =>
      req.node.id === 'chefe'
        ? ok('delegado', {
            sessionId: 'chefe-s',
            memberSessions: { 2: { id: 'sub-s', identity: 'sub-id' } }
          })
        : ok('fim', { sessionId: 'sub-s' })

    const kept = harness(chefe, { memberSessionMode: 'continuar' })
    await driveRun(startRun(g), kept.opts)
    expect(kept.calls[1].session).toEqual({
      mode: 'continuar',
      id: 'sub-s',
      previousIdentity: 'sub-id'
    })

    const fresh = harness(chefe)
    await driveRun(startRun(g), fresh.opts)
    expect(fresh.calls[1].session).toEqual({ mode: 'nova', id: null, previousIdentity: null })
  })

  it('erro lançado pelo runner vira passo que falhou', async () => {
    const h = harness(() => {
      throw new Error('spawn ENOENT')
    })
    const end = await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(end).toMatchObject({ status: 'falhou', error: 'spawn ENOENT' })
  })

  it('workflow sem Início falha sem rodar nada', async () => {
    const h = harness(() => ok('x'))
    const end = await driveRun(startRun({ nodes: [agente('a')], edges: [] }), h.opts)
    expect(end).toMatchObject({ status: 'falhou', error: 'O workflow não tem Início.' })
    expect(h.calls).toHaveLength(0)
  })
})

describe('evaluateRule', () => {
  const prev = { ok: true, output: 'Revisão: APROVADO com ressalvas' }
  it('avalia contém sem diferenciar maiúsculas e regex', () => {
    expect(evaluateRule({ type: 'regra', rule: 'contem', value: 'aprovado' }, prev)).toBe('sim')
    expect(evaluateRule({ type: 'regra', rule: 'regex', value: '^Revis' }, prev)).toBe('sim')
    expect(evaluateRule({ type: 'regra', rule: 'regex', value: '^APROVADO' }, prev)).toBe('nao')
    expect(evaluateRule({ type: 'regra', rule: 'regex', value: '(' }, prev)).toBeNull()
  })
  it('regex catastrófica para no tempo limite em vez de travar o main', () => {
    const started = Date.now()
    const slow = { ok: true, output: `${'a'.repeat(40)}!` }
    expect(evaluateRule({ type: 'regra', rule: 'regex', value: '(a+)+$' }, slow)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })
  it('contém e regex leem só o campo pedido quando a saída é JSON', () => {
    const json = { ok: true, output: '{"veredito":"REPROVADO","notas":"nada APROVADO aqui"}' }
    const rule = (r: 'contem' | 'regex', value: string, field?: string): string | null =>
      evaluateRule({ type: 'regra', rule: r, value, field }, json)
    expect(rule('contem', 'aprovado')).toBe('sim')
    expect(rule('contem', 'aprovado', 'veredito')).toBe('nao')
    expect(rule('contem', 'reprovado', 'veredito')).toBe('sim')
    expect(rule('regex', '^REPROVADO$', 'veredito')).toBe('sim')
    expect(rule('regex', '^REPROVADO$', 'falta')).toBe('nao')
  })
  it('avalia deu certo e falhou pelo passo anterior', () => {
    expect(evaluateRule({ type: 'regra', rule: 'deu_certo' }, prev)).toBe('sim')
    expect(evaluateRule({ type: 'regra', rule: 'falhou' }, prev)).toBe('nao')
  })
})

describe('parseConditionAnswer', () => {
  it('aceita só sim ou nao', () => {
    expect(parseConditionAnswer(' Sim. ')).toBe('sim')
    expect(parseConditionAnswer('NÃO')).toBe('nao')
    expect(parseConditionAnswer('"nao"')).toBe('nao')
    expect(parseConditionAnswer('sim, porque...')).toBeNull()
  })
})

// ini → notas → ok? (sim → tag → fim, nao → adiada)
const QUESTION: WorkflowGraph = {
  nodes: [
    node('ini', 'inicio'),
    agente('notas'),
    node('ok', 'pergunta', { prompt: 'Publicar {{entrada}}?\n{{no.notas.saida}}' }),
    agente('tag', { prompt: 'tag depois de {{anterior}} ({{no.ok.saida}})' }),
    node('fim', 'fim'),
    node('adiada', 'fim', { result: 'falhou' })
  ],
  edges: [
    edge('ini', 'notas'),
    edge('notas', 'ok'),
    edge('ok', 'tag', { output: 'sim' }),
    edge('ok', 'adiada', { output: 'nao' }),
    edge('tag', 'fim')
  ]
}

const TEXT_QUESTION: WorkflowGraph = {
  nodes: [
    node('ini', 'inicio'),
    node('q', 'pergunta', { ask: 'texto', prompt: 'Qual o nome?' }),
    agente('usa', { prompt: 'use {{anterior}}' }),
    node('fim', 'fim')
  ],
  edges: [edge('ini', 'q'), edge('q', 'usa'), edge('usa', 'fim')]
}

describe('nó Pergunta', () => {
  const vars = { variables: { entrada: 'v3.17.0' } }

  it('para em aguardando com a pergunta preenchida, sem chamar o Claude Code', async () => {
    const h = harness(() => ok('notas prontas'), vars)
    const s = await driveRun(startRun(QUESTION), h.opts)
    expect(s.status).toBe('aguardando')
    expect(s.waiting).toEqual({
      kind: 'pergunta',
      node_id: 'ok',
      iteration: 0,
      step_id: null,
      question: 'Publicar v3.17.0?\nnotas prontas',
      session_id: null
    })
    expect(h.visited()).toEqual(['notas#0'])
  })

  it('Confirmar segue por Sim; a saída do nó é Sim e {{anterior}} fica a do passo antes', async () => {
    const h = harness(() => ok('notas prontas'), vars)
    const waiting = await driveRun(startRun(QUESTION), h.opts)
    const s = await answerRun(waiting, { answer: 'sim' }, h.opts)
    expect(s.status).toBe('ok')
    expect(h.calls[1].prompt).toBe('tag depois de notas prontas (Sim)')
  })

  it('Negar segue por Não', async () => {
    const h = harness(() => ok('notas'), vars)
    const s = await answerRun(await driveRun(startRun(QUESTION), h.opts), { answer: 'nao' }, h.opts)
    expect(s.status).toBe('falhou')
    expect(s.outputs.ok).toBe('Não')
    expect(h.visited()).toEqual(['notas#0'])
  })

  it('confirmar sem resposta no prazo segue por Não; texto falha', async () => {
    expect(questionOutcome({ type: 'pergunta' }, { expired: 'venceu' })).toEqual({
      output: 'Não',
      branch: 'nao'
    })
    expect(questionOutcome({ type: 'pergunta', ask: 'texto' }, { expired: 'venceu' })).toEqual({
      error: 'venceu'
    })
    const h = harness(() => ok('feito'))
    const waiting = await driveRun(startRun(TEXT_QUESTION), h.opts)
    const s = await answerRun(waiting, { expired: 'O prazo venceu.' }, h.opts)
    expect(s).toMatchObject({ status: 'falhou', error: 'O prazo venceu.' })
  })

  it('a resposta em texto vira a saída do nó e o {{anterior}} do próximo', async () => {
    const h = harness(() => ok('feito'))
    const s = await answerRun(
      await driveRun(startRun(TEXT_QUESTION), h.opts),
      { answer: 'Ana' },
      h.opts
    )
    expect(s.status).toBe('ok')
    expect(s.outputs.q).toBe('Ana')
    expect(h.calls[0].prompt).toBe('use Ana')
  })

  it('sobrevive ao JSON: o estado gravado no banco responde igual', async () => {
    const h = harness(() => ok('notas'), vars)
    const waiting = JSON.parse(JSON.stringify(await driveRun(startRun(QUESTION), h.opts)))
    expect((await answerRun(waiting, { answer: 'sim' }, h.opts)).status).toBe('ok')
  })

  it('answerRun ignora execução que não está aguardando', async () => {
    const h = harness(() => ok('x'))
    const s = startRun(TEXT_QUESTION)
    expect(await answerRun(s, { answer: 'x' }, h.opts)).toBe(s)
  })
})

describe('passo que parou no limite de turnos', () => {
  const stop = { ok: false, error: 'limite', sessionId: 'sess-rev', costUsd: 1, stoppedStepId: 9 }

  it('falha e guarda o estado que retoma o mesmo nó, na mesma volta do laço', async () => {
    let stops = 0
    const h = harness((req, n) => {
      if (req.node.id === 'rev' && req.iteration === 1 && stops++ === 0) return stop
      const approved = req.node.id === 'rev' && req.iteration === 1
      return ok(approved ? 'APROVADO' : 'refaça', { sessionId: `s${n}` })
    })
    const failed = await driveRun(startRun(REVIEW_LOOP), h.opts)
    expect(failed).toMatchObject({ status: 'falhou', error: 'limite' })
    expect(failed.stopped).toMatchObject({
      status: 'aguardando',
      waiting: { kind: 'passo', node_id: 'rev', iteration: 1, step_id: 9, session_id: 'sess-rev' },
      costUsd: failed.costUsd
    })

    const saved = JSON.parse(JSON.stringify(failed.stopped))
    const s = await answerRun(saved, { answer: '', prompt: 'continue' }, h.opts)
    expect(h.calls.at(-1)).toMatchObject({
      iteration: 1,
      prompt: 'continue',
      resumeStepId: 9,
      session: { mode: 'continuar', id: 'sess-rev' }
    })
    expect(s).toMatchObject({ status: 'ok', output: 'APROVADO', stopped: null })
    expect(s.costUsd).toBeCloseTo(failed.costUsd + 0.01)
  })

  it('se uma Condição decide a falha, a execução segue e nada fica para retomar', async () => {
    const graph: WorkflowGraph = {
      nodes: [
        node('ini', 'inicio'),
        agente('a'),
        node('c', 'condicao', { condition: { type: 'regra', rule: 'falhou' } }),
        node('fim', 'fim', { result: 'falhou' })
      ],
      edges: [edge('ini', 'a'), edge('a', 'c'), edge('c', 'fim', { output: 'sim' })]
    }
    const s = await driveRun(startRun(graph), harness(() => stop).opts)
    expect(s).toMatchObject({ status: 'falhou', stopped: null })
  })

  it('falha por outro motivo não guarda estado', async () => {
    const h = harness(() => ({ ok: false, error: 'quebrou', sessionId: 's' }))
    expect((await driveRun(startRun(REVIEW_LOOP), h.opts)).stopped).toBeNull()
  })
})

describe('passo que espera resposta (pergunta do Claude Code)', () => {
  const graph: WorkflowGraph = {
    nodes: [node('ini', 'inicio'), agente('a'), agente('b'), node('fim', 'fim')],
    edges: [edge('ini', 'a'), edge('a', 'b'), edge('b', 'fim')]
  }

  it('processo acabou com a pergunta aberta: a execução para em aguardando com a sessão', async () => {
    const h = harness(() => ({ ok: false, sessionId: 'sess-a', waitingStepId: 7 }))
    const s = await driveRun(startRun(graph), h.opts)
    expect(s.status).toBe('aguardando')
    expect(s.waiting).toEqual({
      kind: 'passo',
      node_id: 'a',
      iteration: 0,
      step_id: 7,
      question: null,
      session_id: 'sess-a'
    })
    expect(h.calls[0].state.visits).toEqual({ a: 1 })
  })

  it('a resposta relança o mesmo passo com --resume da sessão e a resposta como prompt', async () => {
    let first = true
    const h = harness((req) => {
      if (first) {
        first = false
        return { ok: false, sessionId: 'sess-a', waitingStepId: 7 }
      }
      return ok(`saída de ${req.node.id}`, { sessionId: 'sess-a' })
    })
    const waiting = await driveRun(startRun(graph), h.opts)
    const s = await answerRun(waiting, { answer: 'sim', prompt: 'responda sim' }, h.opts)
    expect(s.status).toBe('ok')
    expect(h.calls[1]).toMatchObject({
      node: { id: 'a' },
      iteration: 0,
      prompt: 'responda sim',
      resumeStepId: 7,
      session: { mode: 'continuar', id: 'sess-a' }
    })
    expect(h.visited()).toEqual(['a#0', 'a#0', 'b#0'])
    expect(s.outputs.a).toBe('saída de a')
  })

  it('sem sessão para retomar ou com o prazo vencido, falha', async () => {
    const h = harness(() => ({ ok: false, waitingStepId: 7 }))
    const waiting = await driveRun(startRun(graph), h.opts)
    expect((await answerRun(waiting, { answer: 'x' }, h.opts)).status).toBe('falhou')
    const h2 = harness(() => ({ ok: false, sessionId: 's', waitingStepId: 7 }))
    const w2 = await driveRun(startRun(graph), h2.opts)
    expect(await answerRun(w2, { expired: 'venceu' }, h2.opts)).toMatchObject({
      status: 'falhou',
      error: 'venceu'
    })
  })

  it('stepReplyPrompt leva a pergunta e a resposta legível', () => {
    const text = stepReplyPrompt('Pode apagar a pasta?', 'nao')
    expect(text).toContain('Pergunta: Pode apagar a pasta?')
    expect(text).toContain('Resposta do usuário: Não')
    expect(stepReplyPrompt('Nome?', 'Ana')).toContain('Resposta do usuário: Ana')
  })

  it('subRunReplyPrompt leva o workflow, o status e a saída ou o erro da sub-execução', () => {
    const base = { id: 9, workflow_name: 'Revisão', output: null, error: null }
    const ok = subRunReplyPrompt({ ...base, status: 'ok', output: 'Tudo certo' })
    expect(ok).toContain('workflow "Revisão"')
    expect(ok).toContain('A execução #9 terminou como ok.')
    expect(ok).toContain('Saída:\nTudo certo')
    expect(ok).not.toContain('Erro:')
    const failed = subRunReplyPrompt({ ...base, status: 'falhou', error: 'Sem acesso' })
    expect(failed).toContain('Erro: Sem acesso')
    expect(failed).not.toContain('Saída:')
  })
})

describe('nó Comando', () => {
  const comando = (extra: Partial<WorkflowNode> = {}): WorkflowNode =>
    node('testes', 'comando', { command: 'npm test', output_var: 'suite', ...extra })
  const linear = (after: WorkflowNode[], edges: WorkflowEdge[]): WorkflowGraph => ({
    nodes: [node('ini', 'inicio'), comando(), ...after],
    edges: [edge('ini', 'testes'), ...edges]
  })
  const saiu = (code: number, output: string): EngineStepOutcome => ({
    ok: code === 0,
    output,
    error: code === 0 ? null : `O comando saiu com o código ${code}.`,
    costUsd: 0
  })

  it('roda sem sessão, com o tempo limite do nó, e a saída vai para a variável do nó', async () => {
    const g = linear(
      [
        agente('rev', {
          prompt: 'a: {{anterior}} | v: {{no.suite.saida}} | id: {{no.testes.saida}}'
        })
      ],
      [edge('testes', 'rev')]
    )
    g.nodes[1] = comando({ timeout_minutes: 15 })
    const h = harness((req) =>
      req.kind === 'comando' ? saiu(0, 'Tests 42 passed') : ok('revisado')
    )
    const end = await driveRun(startRun(g), h.opts)

    expect(end).toMatchObject({ status: 'ok', output: 'revisado' })
    expect(h.calls[0]).toMatchObject({
      kind: 'comando',
      prompt: 'npm test',
      timeoutSeconds: 900,
      session: { mode: 'nova', id: null }
    })
    expect(h.calls[1].prompt).toBe('a: Tests 42 passed | v: Tests 42 passed | id: Tests 42 passed')
    expect(h.calls[1].session).toMatchObject({ mode: 'nova', id: null })
  })

  it('sem tempo limite no nó, usa 10 minutos, não o do workflow', async () => {
    const g = linear([], [])
    g.nodes[1] = comando({ timeout_minutes: undefined })
    const h = harness(() => saiu(0, 'ok'), { stepTimeoutSeconds: 3600 })
    await driveRun(startRun(g), h.opts)
    expect(h.calls[0].timeoutSeconds).toBe(600)
  })

  it('código diferente de zero sem Condição depois encerra a execução como falhou', async () => {
    const g = linear(
      [agente('rev'), node('fim', 'fim')],
      [edge('testes', 'rev'), edge('rev', 'fim')]
    )
    const h = harness(() => saiu(1, 'FAIL src/a.test.ts'))
    const end = await driveRun(startRun(g), h.opts)

    expect(end).toMatchObject({ status: 'falhou', error: 'O comando saiu com o código 1.' })
    expect(h.calls).toHaveLength(1)
  })

  it.each([
    [{ type: 'regra', rule: 'deu_certo' } as const, 'nao', 'conserta'],
    [{ type: 'regra', rule: 'falhou' } as const, 'sim', 'conserta'],
    [{ type: 'regra', rule: 'contem', value: 'FAIL' } as const, 'sim', 'conserta']
  ])(
    'código diferente de zero seguido de Condição %j: a Condição decide (%s)',
    async (condition, branch, next) => {
      const g = linear(
        [
          node('cond', 'condicao', { condition }),
          agente('conserta', { prompt: 'corrija: {{no.suite.saida}}' }),
          node('fim', 'fim')
        ],
        [
          edge('testes', 'cond'),
          edge('cond', branch === 'sim' ? 'conserta' : 'fim', { output: 'sim' }),
          edge('cond', branch === 'sim' ? 'fim' : 'conserta', { output: 'nao' }),
          edge('conserta', 'fim')
        ]
      )
      const recorded: unknown[] = []
      const h = harness(
        (req) => (req.kind === 'comando' ? saiu(1, 'FAIL src/a.test.ts') : ok('consertado')),
        { recordCondition: (r) => recorded.push(r.branch) }
      )
      const end = await driveRun(startRun(g), h.opts)

      expect(recorded).toEqual([branch])
      expect(end).toMatchObject({ status: 'ok', output: 'consertado', error: null })
      expect(h.visited()).toEqual(['testes#0', `${next}#0`])
      expect(h.calls[1].prompt).toBe('corrija: FAIL src/a.test.ts')
    }
  )

  it('passou do tempo limite do nó: o comando é abortado e conta como falhou', async () => {
    const g = linear([node('fim', 'fim')], [edge('testes', 'fim')])
    g.nodes[1] = comando({ timeout_minutes: 0.0002 })
    const h = harness((req) => waitForAbort(req), { stepTimeoutSeconds: 3600 })
    const end = await driveRun(startRun(g), h.opts)

    expect(h.calls[0].signal.aborted).toBe(true)
    expect(end.status).toBe('falhou')
    expect(end.error).toContain('tempo limite')
  })

  it('cancelar a execução aborta o comando e encerra como cancelada', async () => {
    const run = new AbortController()
    const g = linear([node('fim', 'fim')], [edge('testes', 'fim')])
    const h = harness(
      (req) => {
        queueMicrotask(() => run.abort())
        return waitForAbort(req)
      },
      { signal: run.signal }
    )
    const end = await driveRun(startRun(g), h.opts)

    expect(end).toMatchObject({ status: 'cancelada', error: null })
    expect(h.calls[0].signal.aborted).toBe(true)
  })

  it('app fechado com o comando esperando permissão: a resposta falha a execução', async () => {
    const g = linear([node('fim', 'fim')], [edge('testes', 'fim')])
    const h = harness(() => ({ ok: false, waitingStepId: 7 }))
    const waiting = await driveRun(startRun(g), h.opts)
    expect(waiting).toMatchObject({ status: 'aguardando', waiting: { kind: 'passo', step_id: 7 } })

    const end = await answerRun(waiting, { answer: 'permitir' }, h.opts)
    expect(end).toMatchObject({
      status: 'falhou',
      error: 'O comando esperava a sua permissão quando o app fechou.'
    })
    expect(h.calls).toHaveLength(1)
  })
})
