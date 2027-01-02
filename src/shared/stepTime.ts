export const TIME_KINDS = ['model', 'tools', 'team', 'user'] as const
export type TimeKind = (typeof TIME_KINDS)[number]
export type TimeParts = Record<TimeKind, number>

export interface StepActivity {
  kind: TimeKind
  tool: string | null
  command: string | null
  since: number
}

export interface StepTime {
  parts: TimeParts
  /** Parte de `parts.tools` com o Bash aberto na frente. */
  bash: number
  model: string | null
  now: StepActivity | null
}

type Json = Record<string, unknown>

const USER_TOOLS = ['ask_user']
const TEAM_TOOLS = ['delegate_to_member', 'run_workflow']

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

export const noTime = (): TimeParts => ({ model: 0, tools: 0, team: 0, user: 0 })

export const sumTime = (list: TimeParts[]): TimeParts =>
  list.reduce((sum, parts) => {
    for (const kind of TIME_KINDS) sum[kind] += parts[kind]
    return sum
  }, noTime())

function parse(line: string): Json | null {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

const mcpName = (tool: string): string => tool.replace(/^mcp__[^_]+__/, '')

/** Reparte o relógio do passo pelo que estava aberto em cada intervalo do stream-json (milissegundos). */
export function stepTime(raw: string, until?: number): StepTime {
  const parts = noTime()
  const open = new Map<string, { tool: string; command: string | null }>()
  let waiting = 0
  // Depois do result o processo acabou: até o próximo init, o passo espera a equipe (delegação
  // estacionada, sub-execução) ou o usuário.
  let ended = false
  let bash = 0
  let model: string | null = null
  let last: number | null = null
  let since = 0

  const current = (): Omit<StepActivity, 'since'> => {
    const tools = [...open.values()]
    const find = (names: string[]): (typeof tools)[number] | undefined =>
      tools.find((t) => names.includes(mcpName(t.tool)))
    if (waiting > 0 || find(USER_TOOLS)) return { kind: 'user', tool: null, command: null }
    if (ended || find(TEAM_TOOLS)) return { kind: 'team', tool: null, command: null }
    const first = tools[0]
    return first ? { kind: 'tools', ...first } : { kind: 'model', tool: null, command: null }
  }
  const advance = (at: number): void => {
    if (last !== null && at > last) {
      const now = current()
      parts[now.kind] += at - last
      if (now.tool === 'Bash') bash += at - last
    }
    last = Math.max(last ?? at, at)
  }

  for (const line of raw.split('\n')) {
    const e = parse(line)
    if (!e || e.parent_tool_use_id) continue
    if (e.type === 'result') {
      ended = true
      continue
    }
    const init = e.type === 'system' && e.subtype === 'init'
    if (!init && e.type !== 'assistant' && e.type !== 'user' && e.type !== 'pamis') continue
    const at = Date.parse(String(e.timestamp ?? e.written_at ?? ''))
    if (Number.isNaN(at)) continue
    // O passo parou no limite de turnos e só voltou quando o usuário retomou: esse tempo não é dele.
    if (e.type === 'pamis' && e.note === 'resumed') {
      last = at
      ended = false
      continue
    }
    advance(at)
    const before = JSON.stringify(current())
    if (e.type !== 'pamis') ended = false
    if (init) {
      open.clear()
      waiting = 0
      if (typeof e.model === 'string') model = e.model
    } else if (e.type === 'pamis') {
      waiting = Math.max(0, waiting + (e.note === 'asked' || e.note === 'permission' ? 1 : -1))
    } else {
      const content = isObject(e.message) ? e.message.content : null
      for (const block of Array.isArray(content) ? content.filter(isObject) : []) {
        if (block.type === 'tool_use') {
          const input = isObject(block.input) ? block.input : {}
          open.set(String(block.id), {
            tool: String(block.name),
            command: typeof input.command === 'string' ? input.command : null
          })
        } else if (block.type === 'tool_result') open.delete(String(block.tool_use_id))
      }
    }
    if (!since || before !== JSON.stringify(current())) since = at
  }
  if (last !== null && until !== undefined) advance(until)
  return { parts, bash, model, now: last === null ? null : { ...current(), since } }
}
