import { post } from './connection'
import { FILE_TOOLS, HOOK_ROUTE } from './protocol'

const DEADLINE_MS = 1_800
/** Roda a cada leitura e edição: conta desde o início do processo. */
const TOOL_DEADLINE_MS = 500

export interface HookConfig {
  enabled: boolean
  port: number
  token: string
}

export interface HookEvent {
  payload: Record<string, unknown>
  deadlineMs: number
}

/** O que vai para a Pamis: nunca o conteúdo do arquivo nem o texto da edição. */
export function hookEvent(raw: string): HookEvent | null {
  const input = JSON.parse(raw)
  const { hook_event_name, session_id, cwd, source, agent_id, agent_type, tool_name } = input
  const payload = { hook_event_name, session_id, cwd, source, agent_id, agent_type }
  if (hook_event_name !== 'PostToolUse') return { payload, deadlineMs: DEADLINE_MS }
  if (!FILE_TOOLS.includes(tool_name)) return null
  const file_path = input.tool_input?.file_path ?? input.tool_input?.notebook_path
  return { payload: { ...payload, tool_name, file_path }, deadlineMs: TOOL_DEADLINE_MS }
}

async function answer(
  readConfig: () => HookConfig | null,
  quit: () => void
): Promise<string | null> {
  let raw = ''
  for await (const chunk of process.stdin.setEncoding('utf-8')) raw += chunk
  const event = hookEvent(raw)
  if (!event) return null
  const { payload, deadlineMs } = event
  const left = deadlineMs - performance.now()
  if (left <= 0) return null
  setTimeout(quit, left)
  const config = readConfig()
  if (!config?.enabled) return null
  const reply = await post(
    { port: config.port, token: config.token, clientName: null, route: HOOK_ROUTE },
    JSON.stringify({ ...payload, expires_at: Date.now() + left })
  )
  const text = reply.status === 200 ? JSON.parse(reply.body).text : ''
  if (!text) return null
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: payload.hook_event_name, additionalContext: text }
  })
}

// Um hook que falha, demora ou escreve no stderr aparece para o usuário do Claude Code: aqui toda
// falha é silêncio com exit 0, e a Pamis fechada continua fechada.
export async function runHook(readConfig: () => HookConfig | null): Promise<void> {
  const quit = (): never => process.exit(0)
  if (process.env.PAMIS_STEP) quit()
  process.on('uncaughtException', quit)
  setTimeout(quit, DEADLINE_MS)
  const output = await answer(readConfig, quit).catch(() => null)
  if (output) process.stdout.write(output, quit)
  else quit()
}
