import type { ClaudeStreamEvent } from './claudeStream'

export const LOOP_REPEAT = 5
export const LOOP_DENIALS = 4

/** Repetir estas é o jeito normal de esperar. */
export const LOOP_IGNORED = ['mcp__pamis__feed', 'mcp__pamis__workflow_runs']

export interface LoopSignal {
  kind: 'repeat' | 'denials'
  count: number
  tool: string
  input: unknown
}

// "Exit code" é a saída do comando (grep, cat), que pode trazer estas palavras sem ter sido negada.
const DENIED =
  /^(?!Exit code)[\s\S]{0,300}?(permission|denied|requires? approval|doesn't want to proceed|permiss[ãa]o|não permitid|neg(ou|ad[oa])|pedido expirou)/i

const stableJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v
  ) ?? ''

export function createLoopDetector({
  repeat = LOOP_REPEAT,
  denials = LOOP_DENIALS
}: { repeat?: number; denials?: number } = {}): {
  push: (event: ClaudeStreamEvent) => LoopSignal | null
} {
  const open = new Map<string, { tool: string; input: unknown }>()
  const fired = new Set<LoopSignal['kind']>()
  let lastCall = ''
  let repeated = 0
  let denied = 0

  const signal = (
    kind: LoopSignal['kind'],
    count: number,
    call: { tool: string; input: unknown }
  ): LoopSignal | null => {
    if (fired.has(kind)) return null
    fired.add(kind)
    return { kind, count, ...call }
  }

  return {
    push(event) {
      if (event.type === 'tool_use') {
        const call = { tool: event.name, input: event.input }
        open.set(event.id, call)
        const key = `${event.name} ${stableJson(event.input)}`
        repeated = key === lastCall ? repeated + 1 : 1
        lastCall = key
        if (repeated < repeat || LOOP_IGNORED.includes(event.name)) return null
        return signal('repeat', repeated, call)
      }
      if (event.type === 'tool_result') {
        const call = open.get(event.toolUseId) ?? { tool: 'Ferramenta', input: null }
        open.delete(event.toolUseId)
        denied = event.isError && DENIED.test(event.text) ? denied + 1 : 0
        return denied < denials ? null : signal('denials', denied, call)
      }
      return null
    }
  }
}
