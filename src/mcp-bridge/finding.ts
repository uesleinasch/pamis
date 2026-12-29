import { parseArgs } from 'util'
import { post } from './connection'
import type { HookConfig } from './hook'
import { CLASSIC_ROUTE, extractPayload } from './protocol'

const DEADLINE_MS = 5_000

export const FINDING_USAGE = `Grava um achado na task pai da Pamis.
Uso: mcp-bridge.js finding --task <id> --agent <nome> --file <arquivo> "<uma frase>"
--file repete até 5 vezes. Opcionais: --symbol <nome> (repete), --snippet <trecho>, --session <id>.`

/** Os argumentos de task_findings; lança com o motivo quando falta algo. */
export function findingArguments(argv: string[]): Record<string, unknown> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      task: { type: 'string' },
      agent: { type: 'string' },
      file: { type: 'string', multiple: true },
      symbol: { type: 'string', multiple: true },
      snippet: { type: 'string' },
      session: { type: 'string' }
    }
  })
  if (!/^[1-9]\d*$/.test(values.task ?? '')) throw new Error('--task precisa ser o id da task.')
  if (!values.agent) throw new Error('Falta --agent.')
  if (!values.file) throw new Error('Falta --file.')
  if (positionals.length !== 1) throw new Error('Passe a frase uma vez só, entre aspas.')
  return {
    action: 'add',
    task_id: Number(values.task),
    agent: values.agent,
    text: positionals[0],
    files: values.file,
    symbols: values.symbol,
    snippet: values.snippet,
    session_id: values.session
  }
}

/** A linha de sucesso; lança com a mensagem da Pamis quando ela recusa. */
export function findingReply(status: number, contentType: string, body: string): string {
  if (status === 401) throw new Error('a Pamis recusou o token do MCP.')
  const payload = extractPayload(contentType, body)
  if (status !== 200 || !payload) throw new Error(`a Pamis respondeu HTTP ${status}.`)
  const { result, error } = JSON.parse(payload)
  if (error) throw new Error(error.message)
  const text: string = result.content[0].text
  if (result.isError) {
    let message = text
    try {
      message = JSON.parse(text).message
    } catch {
      // A recusa do schema vem em texto puro.
    }
    throw new Error(message)
  }
  const saved = JSON.parse(text)
  return saved.created
    ? `Achado #${saved.id} gravado na task #${saved.task_id}.`
    : `Já existe um achado igual: #${saved.id} (${saved.status}).`
}

async function save(argv: string[], readConfig: () => HookConfig | null): Promise<string> {
  if (process.env.PAMIS_STEP) {
    throw new Error('passo de workflow não grava por este comando; use task_findings do MCP dele.')
  }
  let args: Record<string, unknown>
  try {
    args = findingArguments(argv)
  } catch (error) {
    throw new Error(`${(error as Error).message}\n${FINDING_USAGE}`)
  }
  const config = readConfig()
  if (!config) throw new Error('configuração do MCP da Pamis não encontrada.')
  if (!config.enabled) throw new Error('servidor MCP desligado; ative-o em Configurações na Pamis.')
  const reply = await post(
    { port: config.port, token: config.token, clientName: null, route: CLASSIC_ROUTE },
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'task_findings', arguments: args }
    })
  ).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ECONNREFUSED' ? new Error('a Pamis está fechada.') : error
  })
  return findingReply(reply.status, reply.contentType, reply.body)
}

export async function runFinding(
  argv: string[],
  readConfig: () => HookConfig | null
): Promise<void> {
  const fail = (message: string): void => {
    process.stderr.write(`Achado não gravado: ${message}\n`, () => process.exit(1))
  }
  setTimeout(() => fail('a Pamis não respondeu a tempo; tente de novo.'), DEADLINE_MS)
  try {
    const line = await save(argv, readConfig)
    process.stdout.write(`${line}\n`, () => process.exit(0))
  } catch (error) {
    fail((error as Error).message)
  }
}
