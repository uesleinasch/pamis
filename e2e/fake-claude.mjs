import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { callTool, rpc } from './mcp.mjs'

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i < 0 ? null : args[i + 1]
}
// claude:status chama `--version` e `auth status` sem stdin; o arquivo `sem-login` simula a sessão vencida.
if (args[0] === '--version') {
  process.stdout.write('2.1.0 (Claude Code)\n')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  const loggedIn = !existsSync(join(process.env.PAMIS_E2E_DIR ?? '', 'sem-login'))
  process.stdout.write(`${JSON.stringify({ loggedIn, authMethod: 'claude.ai' })}\n`)
  process.exit(loggedIn ? 0 : 1)
}
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
let cost = 0.01
// Sai só depois de o stdout esvaziar (saída grande num pipe); quem chama espera para sempre.
const finish = (result, isError = false, subtype = 'error_during_execution') => {
  // Como o Claude Code real: no --resume, o total_cost_usd soma o que a sessão já gastou.
  const spentFile = join(dir, 'custos', sessionId)
  const total = (existsSync(spentFile) ? Number(readFileSync(spentFile, 'utf8')) : 0) + cost
  mkdirSync(join(dir, 'custos'), { recursive: true })
  writeFileSync(spentFile, String(total))
  process.stdout.write(
    `${JSON.stringify({
      type: 'result',
      subtype: isError ? subtype : 'success',
      is_error: isError,
      result,
      session_id: sessionId,
      total_cost_usd: total,
      num_turns: 1,
      usage: {
        input_tokens: 1200,
        output_tokens: 340,
        cache_read_input_tokens: 15000,
        cache_creation_input_tokens: 2000
      }
    })}\n`,
    () => process.exit(isError ? 1 : 0)
  )
  return new Promise(() => {})
}

const dir = process.env.PAMIS_E2E_DIR
const configPath = flag('--mcp-config') ?? ''
const [, run = '0', step = '0'] = /(\d+)[/\\](\d+)\.mcp\.json$/.exec(configPath) ?? []
const prompt = readFileSync(0, 'utf8')
const resumed = flag('--resume')
const sessionId = resumed ?? randomUUID()
const sessions = join(dir, 'sessions')
const stepFile = join(sessions, `passo-${run}-${step}`)
const server = existsSync(configPath)
  ? JSON.parse(readFileSync(configPath, 'utf8')).mcpServers.pamis
  : null
const env = Object.fromEntries(
  Object.entries(process.env).filter(([key]) => /^(CLAUDE_|MCP_|PATH$|PAMIS_STEP$)/.test(key))
)

appendFileSync(
  join(dir, 'calls.jsonl'),
  `${JSON.stringify({
    run: Number(run),
    step: Number(step),
    pid: process.pid,
    resumed,
    args,
    prompt,
    cwd: process.cwd(),
    env,
    mcp: server ? { url: server.url, authorization: server.headers.Authorization } : null
  })}\n`
)
emit({ type: 'system', subtype: 'init', session_id: sessionId, model: 'fake' })

// Relançar o passo retoma a sessão dele; o passo seguinte de uma sessão única retoma a do anterior.
const own = existsSync(stepFile) ? readFileSync(stepFile, 'utf8') : null
if (resumed && (own ? own !== resumed : !existsSync(join(sessions, resumed)))) {
  await finish(
    `--resume ${resumed} não é a sessão deste passo (${own}) nem uma emitida antes`,
    true
  )
}
if (resumed && own) await finish(`RETOMADA: ${prompt}`)
mkdirSync(sessions, { recursive: true })
writeFileSync(join(sessions, sessionId), `${run}-${step}`)
writeFileSync(stepFile, sessionId)

const tool = (name, input, signal) =>
  callTool(server.url, server.headers.Authorization, name, input, signal)
const marker = (name) => join(dir, `${name}-${run}-${step}`)

/** Espera o arquivo `desistir` (DESISTIR) ou a pergunta do passo no Feed (ABANDONAR) e aborta a chamada. */
function abandonable(mode) {
  const giveUp = new AbortController()
  if (!mode) return giveUp
  void (async () => {
    if (mode.kind === 'DESISTIR') {
      while (!existsSync(join(dir, 'desistir'))) await sleep(100)
    } else {
      for (;;) {
        const { items } = await tool('feed', { action: 'list', state: 'aguardando' })
        if (items.some((item) => item.run_id === Number(run))) break
        await sleep(100)
      }
    }
    giveUp.abort()
  })()
  return giveUp
}

/** Pergunta (ask_user/ask_permission); com DESISTIR sai na hora, com ABANDONAR <s> segue vivo s segundos. */
async function asking(prefix, call, mode) {
  const giveUp = abandonable(mode)
  try {
    return `${prefix} ${JSON.stringify(await call(giveUp.signal))}`
  } catch (error) {
    if (!giveUp.signal.aborted) throw error
    if (mode.kind === 'DESISTIR') await finish('DESISTIU')
    // Folga maior que o POLL_MS (1 s) do runner para o servidor notar a conexão fechada.
    await sleep(1500)
    writeFileSync(marker('abandonou'), '')
    await sleep(mode.seconds * 1000)
    await finish(`ECO: ${prompt}`)
  }
}

const giveUpMode = (rest) => {
  const m = / (DESISTIR|ABANDONAR (\d+(?:\.\d+)?))$/.exec(rest)
  if (!m) return { text: rest, mode: null }
  return {
    text: rest.slice(0, m.index),
    mode: { kind: m[2] ? 'ABANDONAR' : 'DESISTIR', seconds: Number(m[2] ?? 0) }
  }
}

const permission = (command, toolUseId, signal) =>
  tool('ask_permission', { tool_name: 'Bash', input: { command }, tool_use_id: toolUseId }, signal)

function runHook(command) {
  const settings = JSON.parse(flag('--settings'))
  const hook = settings.hooks.PreToolUse[0].hooks[0].command
  const input = command ? JSON.stringify({ tool_name: 'Bash', tool_input: { command } }) : ''
  const r = spawnSync('sh', ['-c', hook], { input, encoding: 'utf8' })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr.slice(0, 500) }
}

// Um comando por linha, a partir da primeira palavra-chave da linha; o resto da linha é o argumento.
const COMMANDS = {
  async RODAR_WORKFLOW(rest) {
    const [, id, input] = /^(\d+) (\S+)/.exec(rest)
    const sub = await tool('run_workflow', { workflow_id: Number(id), input })
    return `SUB ${sub.status}: ${sub.output}`
  },
  async CHAMAR(rest) {
    const [, name, json] = /^(\S+)\s*(.*)$/.exec(rest)
    try {
      const reply = await rpc(server.url, server.headers.Authorization, 'tools/call', {
        name,
        arguments: json ? JSON.parse(json) : {}
      })
      const text = reply.content?.find((c) => c.type === 'text')?.text ?? '{}'
      let payload
      try {
        payload = JSON.parse(text)
      } catch {
        payload = { message: text }
      }
      return `${reply.isError ? 'ERRO' : 'TOOL'} ${JSON.stringify(payload)}`
    } catch (error) {
      return `ERRO ${JSON.stringify({ code: 'rpc', message: error.message })}`
    }
  },
  async CHAMAR_JUNTOS(rest) {
    const calls = JSON.parse(rest)
    const lines = calls.map(([name, args]) => COMMANDS.CHAMAR(`${name} ${JSON.stringify(args)}`))
    return (await Promise.all(lines)).join('\n')
  },
  async PERGUNTAR(rest) {
    const { text, mode } = giveUpMode(rest)
    const [, kind, question] = /^(confirmar|texto) (.+)$/.exec(text)
    return asking('RESPOSTA', (signal) => tool('ask_user', { kind, question }, signal), mode)
  },
  async COMANDO_DESTRUTIVO() {
    const decision = await permission('git push --force origin main', 'toolu_e2e')
    return `PERMISSAO ${JSON.stringify(decision)}`
  },
  async PERMISSAO(rest) {
    const { mode } = giveUpMode(rest ? ` ${rest}` : '')
    return asking('PERMISSAO', (signal) => permission('npm test', 'toolu_e2e', signal), mode)
  },
  async PERMISSAO_CMD(rest) {
    const { text, mode } = giveUpMode(rest)
    return asking('PERMISSAO', (signal) => permission(text, 'toolu_e2e', signal), mode)
  },
  async PERMISSAO_DUPLA() {
    const both = await Promise.all(
      ['npm test', 'npm run lint'].map(async (command, i) => {
        const decision = await permission(command, `toolu_e2e_${i + 1}`)
        writeFileSync(marker(`dupla${i + 1}`), '')
        return decision
      })
    )
    return `PERMISSAO_DUPLA ${JSON.stringify(both)}`
  },
  // Desiste da chamada com `desistir-<run>` e segue vivo até `sair-<run>`.
  async PERMISSAO_VIVA() {
    const giveUp = new AbortController()
    void (async () => {
      while (!existsSync(join(dir, `desistir-${run}`))) await sleep(100)
      giveUp.abort()
    })()
    await permission('npm test', 'toolu_e2e', giveUp.signal).catch(() => null)
    writeFileSync(join(dir, `desistiu-${run}`), '')
    while (!existsSync(join(dir, `sair-${run}`))) await sleep(100)
    return 'DESISTIU E SEGUIU'
  },
  async DUAS_PERMISSOES() {
    const both = await Promise.all([
      permission('npm test', 'toolu_a'),
      permission('npm run lint', 'toolu_b')
    ])
    return `PERMISSOES ${JSON.stringify(both)}`
  },
  async HOOK(rest) {
    return `HOOK ${JSON.stringify(runHook(rest))}`
  },
  async LISTAR_TOOLS(rest) {
    const { tools } = await rpc(server.url, server.headers.Authorization, 'tools/list', {})
    if (rest === 'esquema') return `TOOLS_ESQUEMA ${JSON.stringify(tools)}`
    return `TOOLS ${tools.map((t) => t.name).join(',')}`
  },
  async CODE_MODE() {
    const res = await fetch(`${server.url}/code`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: server.headers.Authorization
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
    })
    return `CODE_MODE ${res.status}`
  },
  async CUSTO(rest) {
    cost = Number(rest)
  },
  async DORMIR(rest) {
    await sleep((/^\d+(\.\d+)?$/.test(rest) ? Number(rest) : 60) * 1000)
  },
  async FUNDO() {
    const child = spawn('sleep', ['300'], { stdio: 'ignore' })
    child.unref()
    writeFileSync(marker('fundo'), String(child.pid))
    return `FUNDO ${child.pid}`
  },
  // Emite n chamadas iguais de ferramenta, cada uma com o resultado.
  async REPETIR_TOOL(rest) {
    for (let i = 0; i < Number(rest); i++) {
      const id = `toolu_rep_${i}`
      const input = { command: 'npm test' }
      emit({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input }] }
      })
      emit({
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: id, content: '1 failed' }]
        }
      })
    }
    return `REPETIU ${rest}`
  },
  // Como o Claude Code real: sem o campo `result`.
  async LIMITE_DE_TURNOS() {
    await finish(undefined, true, 'error_max_turns')
  },
  async FALHAR(rest) {
    await finish(rest || 'FALHOU', true)
  }
}

const keyword = new RegExp(`\\b(${Object.keys(COMMANDS).join('|')})\\b ?(.*)$`)
const outputs = []
for (const line of prompt.split('\n')) {
  const m = keyword.exec(line)
  if (!m) continue
  const out = await COMMANDS[m[1]](m[2].trim())
  if (out !== undefined) outputs.push(out)
}
await finish(outputs.length ? outputs.join('\n') : `ECO: ${prompt}`)
