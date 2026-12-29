import { post } from './connection'
import { HOOK_ROUTE } from './protocol'

const DEADLINE_MS = 1_800

export interface HookConfig {
  enabled: boolean
  port: number
  token: string
}

async function answer(readConfig: () => HookConfig | null): Promise<string | null> {
  let raw = ''
  for await (const chunk of process.stdin.setEncoding('utf-8')) raw += chunk
  const { hook_event_name, session_id, cwd, source, agent_id, agent_type } = JSON.parse(raw)
  const config = readConfig()
  if (!config?.enabled) return null
  const reply = await post(
    { port: config.port, token: config.token, clientName: null, route: HOOK_ROUTE },
    JSON.stringify({ hook_event_name, session_id, cwd, source, agent_id, agent_type })
  )
  const text = reply.status === 200 ? JSON.parse(reply.body).text : ''
  if (!text) return null
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: hook_event_name, additionalContext: text }
  })
}

// Um hook que falha, demora ou escreve no stderr aparece para o usuário do Claude Code: aqui toda
// falha é silêncio com exit 0, e a Pamis fechada continua fechada.
export async function runHook(readConfig: () => HookConfig | null): Promise<void> {
  const quit = (): never => process.exit(0)
  if (process.env.PAMIS_STEP) quit()
  process.on('uncaughtException', quit)
  setTimeout(quit, DEADLINE_MS)
  const output = await answer(readConfig).catch(() => null)
  if (output) process.stdout.write(output, quit)
  else quit()
}
