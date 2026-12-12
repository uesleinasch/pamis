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
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)
const finish = (result, isError = false) => {
  emit({
    type: 'result',
    subtype: isError ? 'error_during_execution' : 'success',
    is_error: isError,
    result,
    session_id: sessionId,
    total_cost_usd: 0.01,
    num_turns: 1
  })
  process.exit(isError ? 1 : 0)
}

const dir = process.env.PAMIS_E2E_DIR
const configPath = flag('--mcp-config') ?? ''
const [, run = '0', step = '0'] = /(\d+)[/\\](\d+)\.mcp\.json$/.exec(configPath) ?? []
const prompt = readFileSync(0, 'utf8')
const resumed = flag('--resume')
const sessionId = resumed ?? randomUUID()
const sessions = join(dir, 'sessions')
const stepFile = join(sessions, `passo-${run}-${step}`)

appendFileSync(
  join(dir, 'calls.jsonl'),
  `${JSON.stringify({ run: Number(run), step: Number(step), pid: process.pid, resumed, args, prompt })}\n`
)
emit({ type: 'system', subtype: 'init', session_id: sessionId, model: 'fake' })

// Relançar o passo retoma a sessão dele; o passo seguinte de uma sessão única retoma a do anterior.
const own = existsSync(stepFile) ? readFileSync(stepFile, 'utf8') : null
if (resumed && (own ? own !== resumed : !existsSync(join(sessions, resumed)))) {
  finish(`--resume ${resumed} não é a sessão deste passo (${own}) nem uma emitida antes`, true)
}
if (resumed && own) finish(`RETOMADA: ${prompt}`)
mkdirSync(sessions, { recursive: true })
writeFileSync(join(sessions, sessionId), `${run}-${step}`)
writeFileSync(stepFile, sessionId)

const server = existsSync(configPath)
  ? JSON.parse(readFileSync(configPath, 'utf8')).mcpServers.pamis
  : null
const tool = (name, input, signal) =>
  callTool(server.url, server.headers.Authorization, name, input, signal)

const subRun = /RODAR_WORKFLOW (\d+) (\S+)/.exec(prompt)
if (subRun) {
  const sub = await tool('run_workflow', { workflow_id: Number(subRun[1]), input: subRun[2] })
  finish(`SUB ${sub.status}: ${sub.output}`)
}

const ask = /PERGUNTAR (confirmar|texto) ([^\n]+?)( DESISTIR)?$/m.exec(prompt)
if (ask) {
  const giveUp = new AbortController()
  if (ask[3]) {
    void (async () => {
      while (!existsSync(join(dir, 'desistir'))) await sleep(100)
      giveUp.abort()
    })()
  }
  try {
    const reply = await tool('ask_user', { kind: ask[1], question: ask[2] }, giveUp.signal)
    finish(`RESPOSTA ${JSON.stringify(reply)}`)
  } catch (error) {
    if (giveUp.signal.aborted) finish('DESISTIU')
    throw error
  }
}

if (prompt.includes('PERMISSAO')) {
  const decision = await tool('ask_permission', {
    tool_name: 'Bash',
    input: { command: 'npm test' },
    tool_use_id: 'toolu_e2e'
  })
  finish(`PERMISSAO ${JSON.stringify(decision)}`)
}

if (prompt.includes('LISTAR_TOOLS')) {
  const { tools } = await rpc(server.url, server.headers.Authorization, 'tools/list', {})
  finish(`TOOLS ${tools.map((t) => t.name).join(',')}`)
}

if (prompt.includes('CODE_MODE')) {
  const res = await fetch(`${server.url}/code`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: server.headers.Authorization
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  })
  finish(`CODE_MODE ${res.status}`)
}

if (prompt.includes('DORMIR')) await sleep(60_000)
finish(`ECO: ${prompt}`)
