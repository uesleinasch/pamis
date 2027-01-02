export type ClaudeFailure = 'login' | 'budget' | 'turns' | 'error'

export const STEP_NOTES = [
  'asked',
  'permission',
  'answered',
  'denied',
  'expired',
  'resumed'
] as const
export type StepNoteKind = (typeof STEP_NOTES)[number]

export type ClaudeStreamEvent =
  | { type: 'init'; sessionId: string; model: string | null }
  | { type: 'note'; note: StepNoteKind; text: string }
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; isError: boolean; text: string }
  | { type: 'login_error'; message: string }
  | {
      type: 'result'
      ok: boolean
      failure: ClaudeFailure | null
      sessionId: string | null
      text: string | null
      costUsd: number
      numTurns: number
      subtype: string | null
      terminalReason: string | null
      credentialExpiresAt: string | null
    }

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function blocks(e: Json): Json[] {
  const content = isObject(e.message) ? e.message.content : null
  return Array.isArray(content) ? content.filter(isObject) : []
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(isObject)
    .map((c) => str(c.text) ?? '')
    .filter(Boolean)
    .join('\n')
}

function parseJson(line: string): Json | null {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

export function parseClaudeEvent(e: Json, loginFailed = false): ClaudeStreamEvent[] {
  switch (e.type) {
    case 'system':
      return e.subtype === 'init' && str(e.session_id)
        ? [{ type: 'init', sessionId: e.session_id as string, model: str(e.model) }]
        : []
    case 'assistant': {
      if (e.error === 'authentication_failed') {
        return [{ type: 'login_error', message: contentText(blocks(e)) }]
      }
      const out: ClaudeStreamEvent[] = []
      for (const b of blocks(e)) {
        if (b.type === 'text' && str(b.text)) out.push({ type: 'text', text: b.text as string })
        if (b.type === 'tool_use' && str(b.id) && str(b.name)) {
          out.push({ type: 'tool_use', id: b.id as string, name: b.name as string, input: b.input })
        }
      }
      return out
    }
    case 'user':
      return blocks(e)
        .filter((b) => b.type === 'tool_result' && str(b.tool_use_id))
        .map((b) => ({
          type: 'tool_result',
          toolUseId: b.tool_use_id as string,
          isError: b.is_error === true,
          text: contentText(b.content)
        }))
    case 'result': {
      const ok = e.is_error === false
      const failure: ClaudeFailure | null = ok
        ? null
        : loginFailed
          ? 'login'
          : e.subtype === 'error_max_budget_usd'
            ? 'budget'
            : e.subtype === 'error_max_turns'
              ? 'turns'
              : 'error'
      return [
        {
          type: 'result',
          ok,
          failure,
          sessionId: str(e.session_id),
          text: str(e.result),
          costUsd: typeof e.total_cost_usd === 'number' ? e.total_cost_usd : 0,
          numTurns: typeof e.num_turns === 'number' ? e.num_turns : 0,
          subtype: str(e.subtype),
          terminalReason: str(e.terminal_reason),
          credentialExpiresAt: str(e.credential_expires_at)
        }
      ]
    }
    case 'pamis':
      return STEP_NOTES.includes(e.note as StepNoteKind) && str(e.text)
        ? [{ type: 'note', note: e.note as StepNoteKind, text: e.text as string }]
        : []
    default:
      return []
  }
}

export function createClaudeStreamParser(): {
  push: (chunk: string) => ClaudeStreamEvent[]
  end: () => ClaudeStreamEvent[]
} {
  let buffer = ''
  let loginFailed = false

  const parseLine = (line: string): ClaudeStreamEvent[] => {
    const json = parseJson(line.trim())
    if (!json) return []
    const events = parseClaudeEvent(json, loginFailed)
    if (events.some((ev) => ev.type === 'login_error')) loginFailed = true
    return events
  }

  return {
    push(chunk) {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      return lines.flatMap(parseLine)
    },
    end() {
      const rest = buffer
      buffer = ''
      return parseLine(rest)
    }
  }
}
