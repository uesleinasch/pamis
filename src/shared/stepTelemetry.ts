import { stepTime } from './stepTime'

export interface StepTelemetry {
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens: number
  num_turns: number
  tool_calls: Record<string, number>
  bash_seconds: number
  other_tool_seconds: number
  actual_model: string | null
  /** Contexto com que o passo começou: entrada mais cache da primeira resposta do agente principal. */
  first_turn_tokens: number
  /** Chamadas de Bash que começam por `pamis-check` ou `pamis-diff`. */
  toolset_calls: number
}

type Json = Record<string, unknown>

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

const isToolset = (command: unknown): boolean =>
  typeof command === 'string' && /^\s*pamis-(check|diff)(\s|$)/.test(command)

function parse(line: string): Json | null {
  try {
    const value: unknown = JSON.parse(line)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/**
 * Tokens, turnos e ferramentas do log inteiro do passo. O `usage` e o `num_turns` de cada `result`
 * são só daquela rodada (o `--resume` não traz os da sessão, ao contrário do custo), por isso somam.
 */
export function stepTelemetry(raw: string): StepTelemetry {
  const time = stepTime(raw)
  const t: StepTelemetry = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    num_turns: 0,
    tool_calls: {},
    bash_seconds: time.bash / 1000,
    other_tool_seconds: (time.parts.tools - time.bash) / 1000,
    actual_model: time.model,
    first_turn_tokens: 0,
    toolset_calls: 0
  }
  for (const line of raw.split('\n')) {
    const e = parse(line)
    if (!e || e.parent_tool_use_id) continue
    if (e.type === 'result') {
      const usage = isObject(e.usage) ? e.usage : {}
      t.input_tokens += count(usage.input_tokens)
      t.output_tokens += count(usage.output_tokens)
      t.cache_read_tokens += count(usage.cache_read_input_tokens)
      t.cache_creation_tokens += count(usage.cache_creation_input_tokens)
      t.num_turns += count(e.num_turns)
    } else if (e.type === 'assistant' && isObject(e.message)) {
      if (!t.first_turn_tokens && isObject(e.message.usage)) {
        const usage = e.message.usage
        t.first_turn_tokens =
          count(usage.input_tokens) +
          count(usage.cache_read_input_tokens) +
          count(usage.cache_creation_input_tokens)
      }
      if (!Array.isArray(e.message.content)) continue
      for (const block of e.message.content.filter(isObject)) {
        if (block.type !== 'tool_use' || typeof block.name !== 'string') continue
        t.tool_calls[block.name] = (t.tool_calls[block.name] ?? 0) + 1
        if (block.name === 'Bash' && isObject(block.input) && isToolset(block.input.command)) {
          t.toolset_calls++
        }
      }
    }
  }
  return t
}
