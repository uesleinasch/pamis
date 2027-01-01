import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, linear, ofAgent, ofMember, tempDir } from './fixtures'
import { at, e2eApp, edge, isAlive, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { dir, mcp, fail, calls, getRun, waitRun, question, answer } = app
const wf = api(mcp, fail)

let teamId = 0
let iterativeId = 0

const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)
const callOf = (runId: number): Promise<Json> =>
  until(`o processo da execução #${runId}`, async () => callsOf(runId)[0])
const openQuestions = async (runId: number): Promise<Json[]> =>
  (await mcp('feed', { action: 'list', state: 'aguardando', run_id: runId })).items
const allowedTools = async (workflowId: number): Promise<Json[]> =>
  (await mcp('list_workflows', { workflow_id: workflowId })).workflow.allowed_tools
const decisionOf = (output: string): Json => JSON.parse(output.replace(/^PERMISSAO /, ''))
const argAfter = (args: string[], name: string): string => args[args.indexOf(name) + 1]

beforeAll(async () => {
  const agent = await wf.agent('Agente permissão')
  teamId = await wf.team('Time permissão')
  iterativeId = await wf.member(teamId, 'Iterativo', agent, { iterative: true })
})

afterEach(() => wf.cancelAll())

describe('argumentos de permissão do passo', () => {
  it('restrito soma as regras do agente e do workflow; total pula a lista mas mantém prompt e hook', async () => {
    const agent = await wf.agent('Agente Read', { allowed_tools: ['Read'] })
    const graph = ofAgent(agent, 'eco')
    const restricted = await wf.write('Args restrito', graph, {
      permission_mode: 'restrito',
      allowed_tools: ['Bash(npm test:*)']
    })
    const total = await wf.write('Args total', graph, {
      permission_mode: 'total',
      working_dir: tempDir()
    })

    const r1 = await wf.run(restricted)
    await waitRun(r1, 'ok')
    const a1 = callsOf(r1)[0].args as string[]
    const i = a1.indexOf('--allowedTools')
    expect(a1.slice(i + 1, i + 4)).toEqual(['mcp__pamis', 'Read', 'Bash(npm test:*)'])
    expect(a1).not.toContain('--dangerously-skip-permissions')

    const r2 = await wf.run(total)
    await waitRun(r2, 'ok')
    const a2 = callsOf(r2)[0].args as string[]
    expect(a2).toContain('--dangerously-skip-permissions')
    expect(a2).not.toContain('--allowedTools')
    for (const args of [a1, a2]) {
      expect(argAfter(args, '--permission-prompt-tool')).toBe('mcp__pamis__ask_permission')
      expect(JSON.parse(argAfter(args, '--settings')).hooks.PreToolUse).toHaveLength(1)
      expect(args).toContain('--strict-mcp-config')
      expect(args.join(' ')).not.toContain('eco')
    }
    expect(callsOf(r1)[0].prompt).toBe('eco')

    const dash = await fail('write_workflow', { workflow_id: restricted, allowed_tools: ['-rm'] })
    expect(['validation', 'invalid_params']).toContain(dash.code)
    expect(dash.message).toContain('não pode começar com "-"')
    const twice = await fail('write_workflow', {
      workflow_id: restricted,
      allowed_tools: ['Read', 'Read']
    })
    expect(['validation', 'invalid_params']).toContain(twice.code)
    expect(twice.message).toContain('Ferramenta permitida repetida.')
    expect((await allowedTools(restricted)).map((t) => t.rule)).toEqual(['Bash(npm test:*)'])
  })
})

describe('regra com curinga gravada no workflow', () => {
  it('libera o comando no processo vivo sem ir ao Feed, menos o destrutivo', async () => {
    const run = async (rules: string[], command: string): Promise<number> =>
      wf.run(
        await wf.write(`Curinga ${command}`, linear(`PERMISSAO_CMD ${command}`), {
          allowed_tools: rules
        })
      )

    const free = await run(['Bash(cd *)', 'Bash(git log *)'], 'cd src && git log -3')
    const done = await waitRun(free, 'ok')
    expect(decisionOf(stepOf(done, 'a').output)).toMatchObject({ behavior: 'allow' })
    const items = (await mcp('feed', { action: 'list', run_id: free })).items as Json[]
    expect(items.map((i) => i.kind)).toEqual(['informativo'])

    const partial = await run(['Bash(cd *)'], 'cd src && git log -3')
    expect((await question(partial)).permission_rule).toBe('Bash(cd src && git log -3)')

    const danger = await run(['Bash(*)'], 'git push --force')
    expect((await question(danger)).permission_rule).toBeNull()
  })
})

describe('pedido de permissão com o processo morto', () => {
  const graph = {
    nodes: [
      { id: 'inicio', type: 'inicio', position: at(0) },
      { id: 'a', type: 'instrucao', position: at(280), prompt: 'PERMISSAO DESISTIR' },
      { id: 'b', type: 'instrucao', position: at(560), prompt: 'depois' },
      { id: 'fim', type: 'fim', position: at(840) }
    ],
    edges: [edge('inicio', 'a'), edge('a', 'b'), edge('b', 'fim')]
  }

  async function askThenDie(workflowId: number): Promise<{ runId: number; item: Json }> {
    const runId = await wf.run(workflowId)
    const item = await question(runId)
    writeFileSync(join(dir, 'desistir'), '')
    try {
      await waitRun(runId, 'aguardando', (r) => r.cost_usd > 0)
    } finally {
      rmSync(join(dir, 'desistir'))
    }
    return { runId, item }
  }

  it('permitir relança o passo com a regra só nesse relançamento', async () => {
    const w = await wf.write('Desiste permitir', graph, { permission_mode: 'restrito' })
    const { runId, item } = await askThenDie(w)

    await answer(item.id, 'permitir')

    const done = await waitRun(runId, 'ok')
    expect(stepOf(done, 'a').output).toMatch(/^RETOMADA: /)
    expect(stepOf(done, 'a').output).toContain('O usuário permitiu')
    const [first, relaunch, next] = callsOf(runId)
    expect(relaunch.step).toBe(first.step)
    expect(relaunch.resumed).toBeTruthy()
    expect(relaunch.args).toContain('Bash(npm test)')
    expect(first.args).not.toContain('Bash(npm test)')
    expect(next.step).not.toBe(first.step)
    expect(next.args).not.toContain('Bash(npm test)')
    expect(await allowedTools(w)).toEqual([])
  })

  it('negar relança o passo sem a regra e dizendo que foi negado', async () => {
    const w = await wf.write('Desiste negar', graph, { permission_mode: 'restrito' })
    const { runId, item } = await askThenDie(w)

    await answer(item.id, 'negar')

    const done = await waitRun(runId, 'ok')
    expect(stepOf(done, 'a').output).toContain('O usuário negou')
    const [, relaunch] = callsOf(runId)
    expect(relaunch.resumed).toBeTruthy()
    expect(relaunch.args).not.toContain('Bash(npm test)')
  })
})

describe('chamada que cai com o processo vivo', () => {
  const leftWaiting = (runId: number): Promise<Json> =>
    until(`a execução #${runId} sair de aguardando`, async () => {
      const run = await getRun(runId)
      return ['ok', 'falhou'].includes(run.status) && run
    })

  it('[WF-01] resposta dada com o processo ainda vivo não deixa a run presa em aguardando', async () => {
    const w = await wf.write('Abandona vivo', ofMember(iterativeId), { team_id: teamId })
    const runId = await wf.run(w, 'PERGUNTAR texto Qual? ABANDONAR 5')
    const item = await question(runId)
    const { step } = await callOf(runId)
    await until('a chamada abandonada', async () =>
      existsSync(join(dir, `abandonou-${runId}-${step}`))
    )

    const { pid } = await callOf(runId)
    await answer(item.id, 'azul')
    await until('o processo terminar e a run ser lida pelo runner', async () => {
      const run = await getRun(runId)
      return !isAlive(pid) && (run.cost_usd > 0 || run.status !== 'aguardando') && run
    })

    const run = await getRun(runId)
    const open = await openQuestions(runId)
    expect({ status: run.status, perguntas_abertas: open.length }).not.toEqual({
      status: 'aguardando',
      perguntas_abertas: 0
    })
    await leftWaiting(runId)
  })

  it('resposta dada depois de o processo sair relança o passo e libera a faixa', async () => {
    const w = await wf.write('Abandona e sai', ofMember(iterativeId), { team_id: teamId })
    const runId = await wf.run(w, 'PERGUNTAR texto Qual? ABANDONAR 0')
    const item = await question(runId)
    const { pid } = await callOf(runId)
    await until(`o fim do processo ${pid}`, async () => !isAlive(pid))

    await answer(item.id, 'azul')

    await leftWaiting(runId)
    const next = await wf.run(w, 'eco')
    await waitRun(next, 'ok')
  })
})

describe('duas permissões no mesmo passo', () => {
  it('[WF-04] a primeira resposta não tira o passo de aguardando com a segunda aberta', async () => {
    const w = await wf.write('Dupla', linear('PERMISSAO_DUPLA'), { permission_mode: 'restrito' })
    const runId = await wf.run(w)
    const items = await until('as duas perguntas', async () => {
      const open = await openQuestions(runId)
      return open.length === 2 && open
    })
    const { step } = await callOf(runId)
    const first = items.find((i: Json) => i.permission_input === 'npm test')!

    await answer(first.id, 'permitir')
    await until('a primeira decisão no passo', async () =>
      existsSync(join(dir, `dupla1-${runId}-${step}`))
    )

    const run = await getRun(runId)
    expect(run.status).toBe('aguardando')
    expect(stepOf(run, 'a').status).toBe('aguardando')
    const rest = await openQuestions(runId)
    expect(rest).toHaveLength(1)

    await answer(rest[0].id, 'negar')
    const done = await waitRun(runId, 'ok')
    const both = JSON.parse(stepOf(done, 'a').output.replace(/^PERMISSAO_DUPLA /, ''))
    expect(both.map((d: Json) => d.behavior)).toEqual(['allow', 'deny'])
  })
})

describe('"Sempre permitir"', () => {
  it('pelo MCP, rules grava o curinga e get com times mostra a espera pelo usuário', async () => {
    const w = await wf.write('Curinga pelo MCP', linear('PERMISSAO_CMD git log -3'), {
      permission_mode: 'restrito'
    })
    const runId = await wf.run(w)
    const item = await question(runId)
    expect((await mcp('feed', { action: 'get', id: item.id })).suggested_rules).toEqual([
      'Bash(git log *)'
    ])
    await new Promise((resolve) => setTimeout(resolve, 2000))
    await mcp('feed', { action: 'answer', id: item.id, answer: 'sempre', rules: ['git log *'] })
    await waitRun(runId, 'ok')
    expect((await allowedTools(w)).map((t: Json) => t.rule)).toEqual(['Bash(git log *)'])

    const run = await mcp('workflow_runs', { action: 'get', run_id: runId, times: true })
    expect(run.time.user).toBeGreaterThanOrEqual(1)
  })

  async function always(cmd: string): Promise<{ item: Json; saved: Json; runId: number }> {
    const w = await wf.write(`Sempre ${cmd}`, linear(`PERMISSAO_CMD ${cmd}`), {
      permission_mode: 'restrito'
    })
    const runId = await wf.run(w)
    const item = await question(runId)
    await answer(item.id, 'sempre')
    await waitRun(runId, 'ok')
    const [saved] = await allowedTools(w)
    return { item, saved, runId }
  }

  it.each([
    ['python3 tool.py', 'tool.py', 'Bash(python3:*)'],
    ['bash build.sh', 'build.sh', 'Bash(bash:*)'],
    ['rm notas.txt', 'notas.txt', 'Bash(rm:*)']
  ])('[WF-05] %s grava a regra do comando, não a do interpretador', async (cmd, arg, broad) => {
    const { item, saved, runId } = await always(cmd)
    expect(saved.origin).toMatchObject({ run_id: runId, feed_item_id: item.id })
    for (const rule of [item.permission_rule, saved.rule]) {
      expect(rule).not.toBe(broad)
      expect(rule).toContain(arg)
    }
  })

  it('npx com pacote grava a regra do pacote, não a do npx', async () => {
    const { item, saved } = await always('npx cowsay oi')
    expect(saved.rule).toBe(item.permission_rule)
    expect(saved.rule).not.toBe('Bash(npx:*)')
    expect(saved.rule).toContain('cowsay')
  })
})

describe('guard de comando destrutivo (hook real do passo)', () => {
  async function hook(commands: string[]): Promise<Json[]> {
    const w = await wf.write(
      `Hook ${commands[0]}`,
      linear(commands.map((c) => `HOOK ${c}`).join('\n'))
    )
    const done = await waitRun(await wf.run(w), 'ok')
    return (done.output as string).split('\n').map((line) => JSON.parse(line.replace(/^HOOK /, '')))
  }
  const decision = (out: Json): string | null =>
    out.stdout ? JSON.parse(out.stdout).hookSpecificOutput.permissionDecision : null

  const DESTRUCTIVE = [
    'git push --force origin main',
    'git push origin :feat',
    'git push origin +main',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'git branch -D feat',
    'git checkout -- .',
    'git restore .',
    'git stash drop',
    'rm -rf build',
    'sudo rm -r /tmp/x',
    'env A=1 rm -rf x',
    'rtk git reset --hard',
    'git -C repo clean -f',
    'sh -c "rm -rf x"',
    'echo $(rm -rf x)',
    'npm test && git reset --hard'
  ]
  const HARMLESS = [
    'git status',
    'git push origin feat',
    'rm notas.txt',
    'npm test',
    'git stash',
    'echo "git reset --hard"'
  ]

  it('pede permissão para o que apaga e deixa passar o resto', async () => {
    const out = await hook([...DESTRUCTIVE, ...HARMLESS])
    expect(out).toHaveLength(DESTRUCTIVE.length + HARMLESS.length)
    out.forEach((o) => expect(o.code).toBe(0))
    expect(out.slice(0, DESTRUCTIVE.length).map(decision)).toEqual(DESTRUCTIVE.map(() => 'ask'))
    expect(out.slice(DESTRUCTIVE.length).map(decision)).toEqual(HARMLESS.map(() => null))
  })

  it('entrada inválida faz o hook sair com erro (onFailure block recusa)', async () => {
    const [out] = await hook([''])
    expect(out.code).not.toBe(0)
  })

  it.each([
    'for f in *; do rm -rf "$f"; done',
    'while read f; do git clean -fd; done',
    'if [ -d x ]; then rm -rf x; fi',
    'if true; then git reset --hard; fi',
    '! rm -rf x',
    'find . -name node_modules -exec rm -rf {} +',
    'find . -delete',
    'timeout -s KILL 5 rm -rf x',
    'git stash -q drop'
  ])('[WF-02] %s pede permissão', async (command) => {
    const [out] = await hook([command])
    expect(decision(out)).toBe('ask')
  })

  // Decisão do usuário: mandar texto para um shell por pipe pede permissão.
  it.each(['echo "rm -rf ." | sh', 'cat limpa.txt | bash', 'echo ls | zsh'])(
    '[WF-02] pipe para shell (%s) pede permissão',
    async (command) => {
      const [out] = await hook([command])
      expect(decision(out)).toBe('ask')
    }
  )

  it('[WF-02] comando que escapa do detector não ganha "Sempre permitir"', async () => {
    const w = await wf.write(
      'Escapa sempre',
      linear('PERMISSAO_CMD if true; then git reset --hard; fi'),
      { permission_mode: 'restrito' }
    )
    const runId = await wf.run(w)
    const item = await question(runId)
    expect(item.permission_rule).toBeNull()
    expect(item.body).toContain('apaga ou reescreve dados')

    await answer(item.id, 'sempre')
    await waitRun(runId, 'ok')
    expect(await allowedTools(w)).toEqual([])
  })

  it('em permissão total, negar volta deny; cancelar expira o pedido e mata o processo', async () => {
    const w = await wf.write('Destrutivo total', linear('COMANDO_DESTRUTIVO'), {
      permission_mode: 'total',
      working_dir: tempDir()
    })
    const denied = await wf.run(w)
    const item = await question(denied)
    expect(item).toMatchObject({ kind: 'permissao', permission_rule: null })
    await answer(item.id, 'negar')
    const done = await waitRun(denied, 'ok')
    expect(decisionOf(stepOf(done, 'a').output).behavior).toBe('deny')

    const cancelled = await wf.run(w)
    const open = await question(cancelled)
    const { pid } = await callOf(cancelled)
    await wf.cancel(cancelled)
    await waitRun(cancelled, 'cancelada')
    await until(`o fim do processo ${pid}`, async () => !isAlive(pid))
    expect((await mcp('feed', { action: 'get', id: open.id })).item.ask_state).toBe('expirada')
  })
})
