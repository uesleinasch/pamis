export const LIMITS = {
  maxCodeChars: 20_000,
  defaultTimeoutMs: 120_000,
  maxTimeoutMs: 600_000,
  sliceCpuMs: 1_000,
  totalCpuMs: 5_000,
  // O motor corta a CPU sozinho, mas só confere a cada ~10 000 passos; o main encerra o worker
  // depois desta folga, que também cobre o caminho lento do estouro de memória (~1 s).
  cpuGraceMs: 1_000,
  memoryBytes: 64 * 1024 * 1024,
  // Os frames do wasm rodam na pilha nativa do V8 (~1 MB): acima de ~256 KB aqui, ela estoura antes.
  stackBytes: 128 * 1024,
  maxCalls: 50,
  maxResultChars: 24_000,
  maxImages: 3,
  maxLogChars: 4_000,
  maxLogLines: 200,
  maxStackLines: 10,
  maxConcurrent: 4
} as const

export const TRUNCATION_MARK = '--- TRUNCADO ---'
const RESULT_HINT = `${TRUNCATION_MARK} filtre no script e devolva só o que precisa`

export function clampTimeout(ms?: number): number {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return LIMITS.defaultTimeoutMs
  return Math.min(ms, LIMITS.maxTimeoutMs)
}

export function truncateResult(json: string): { text: string; truncated: boolean } {
  if (json.length <= LIMITS.maxResultChars) return { text: json, truncated: false }
  return { text: `${json.slice(0, LIMITS.maxResultChars)}\n${RESULT_HINT}`, truncated: true }
}

export interface LogBuffer {
  lines: string[]
  chars: number
  truncated: boolean
}

export function newLogBuffer(): LogBuffer {
  return { lines: [], chars: 0, truncated: false }
}

export function pushLog(buffer: LogBuffer, line: string): void {
  if (buffer.truncated) return
  const room = LIMITS.maxLogChars - buffer.chars
  if (buffer.lines.length >= LIMITS.maxLogLines || line.length > room) {
    if (room > 0 && buffer.lines.length < LIMITS.maxLogLines) buffer.lines.push(line.slice(0, room))
    buffer.lines.push(TRUNCATION_MARK)
    buffer.truncated = true
    return
  }
  buffer.lines.push(line)
  buffer.chars += line.length
}
