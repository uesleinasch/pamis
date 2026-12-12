import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { LIMITS, clampTimeout, newLogBuffer, pushLog, truncateResult } from './limits'
import type { WorkerInput, WorkerMessage, WorkerReply } from './worker'
import workerPath from './worker?modulePath'

export type ScriptApi = Record<string, (args: unknown) => Promise<unknown>>

export interface RunOptions {
  api: ScriptApi
  timeoutMs?: number
}

export interface CallRecord {
  tool: string
  ok: boolean
  code?: string
  ms?: number
  pending?: boolean
}

export type ScriptErrorCode = 'timeout' | 'limit' | 'script_error' | 'app_state'

export interface ScriptError {
  // ScriptErrorCode, ou o code da tool cujo erro o script não capturou (ex.: needs_confirmation).
  code: string
  data?: Record<string, unknown>
  name: string
  message: string
  line?: number
  column?: number
  stack?: string
}

interface RunBase {
  logs: string[]
  calls: CallRecord[]
  truncated: boolean
}

export type RunResult =
  | (RunBase & { ok: true; result: unknown })
  | (RunBase & { ok: false; error: ScriptError })

let running = 0
let workerSource: string | undefined

// O worker_threads do Electron não lê o app.asar: o main lê o arquivo (dependências embutidas no
// bundle, sem require relativo) e o worker roda o texto.
function startWorker(input: WorkerInput): Worker {
  workerSource ??= readFileSync(workerPath, 'utf8')
  return new Worker(workerSource, { eval: true, workerData: input })
}

function hostError(e: unknown): { message: string; code?: unknown; data?: unknown } {
  if (e && typeof e === 'object') {
    const { message, code, data } = e as { message?: unknown; code?: unknown; data?: unknown }
    return { message: String(message ?? e), code, data }
  }
  return { message: String(e) }
}

// O QuickJS roda num worker: uma operação nativa pesada não confere o corte de CPU do motor, então
// quem corta é o main, que encerra o worker e nunca fica preso.
export async function runScript(code: string, options: RunOptions): Promise<RunResult> {
  const logs = newLogBuffer()
  const calls: CallRecord[] = []
  const done = (
    r: { ok: true; result: unknown } | { ok: false; error: ScriptError },
    truncated = false
  ): RunResult => ({
    ...r,
    logs: logs.lines,
    calls,
    truncated: truncated || logs.truncated
  })
  const fail = (code: ScriptErrorCode, name: string, message: string): RunResult =>
    done({ ok: false, error: { code, name, message } })

  if (running >= LIMITS.maxConcurrent)
    return fail('app_state', 'Busy', 'Execuções demais ao mesmo tempo; tente de novo.')
  const timeoutMs = clampTimeout(options.timeoutMs)
  const worker = startWorker({
    code,
    names: Object.keys(options.api),
    limits: {
      memoryBytes: LIMITS.memoryBytes,
      stackBytes: LIMITS.stackBytes,
      maxStackLines: LIMITS.maxStackLines,
      sliceCpuMs: LIMITS.sliceCpuMs,
      totalCpuMs: LIMITS.totalCpuMs
    }
  })
  running++
  let closed = false
  let cpuMs = 0
  let sliceStart: number | undefined
  let cpuTimer: NodeJS.Timeout | undefined
  let clock: NodeJS.Timeout | undefined

  try {
    return await new Promise<RunResult>((resolve) => {
      const finish = (r: RunResult): void => {
        closed = true
        resolve(r)
      }
      const cpuOut = (): void =>
        finish(fail('timeout', 'TimeoutError', 'CPU esgotada: laço sem await?'))
      clock = setTimeout(
        () => finish(fail('timeout', 'TimeoutError', `Tempo esgotado (${timeoutMs / 1000} s).`)),
        timeoutMs
      )
      // O prazo do timer é de relógio, mas o corte confere a CPU do worker: sob carga a fatia leva mais
      // tempo de parede sem gastar mais CPU.
      const watchCpu = (start: number, budget: number, wait: number): void => {
        cpuTimer = setTimeout(() => {
          worker.cpuUsage().then(
            ({ user, system }) => {
              if (closed || start !== sliceStart) return
              const used = (user + system) / 1000 - start
              if (used >= budget) cpuOut()
              else watchCpu(start, budget, budget - used)
            },
            () => undefined
          )
        }, wait)
      }
      const reply = (id: number, value: unknown): void => {
        if (!closed) worker.postMessage({ id, reply: JSON.stringify(value) } satisfies WorkerReply)
      }
      const call = (id: number, tool: string, args: string): void => {
        if (calls.length >= LIMITS.maxCalls) {
          calls.push({ tool, ok: false, code: 'limit', ms: 0 })
          reply(id, {
            ok: false,
            error: { message: `Limite de ${LIMITS.maxCalls} chamadas por execução.`, code: 'limit' }
          })
          return
        }
        const record: CallRecord = { tool, ok: false, pending: true }
        calls.push(record)
        const started = Date.now()
        Promise.resolve()
          .then(() => options.api[tool](JSON.parse(args)))
          .then(
            (value) => {
              if (closed) return
              delete record.pending
              Object.assign(record, { ok: true, ms: Date.now() - started })
              reply(id, { ok: true, value })
            },
            (e: unknown) => {
              if (closed) return
              const error = hostError(e)
              delete record.pending
              Object.assign(record, {
                ok: false,
                ms: Date.now() - started,
                ...(typeof error.code === 'string' ? { code: error.code } : {})
              })
              reply(id, { ok: false, error })
            }
          )
      }
      worker.on('message', (m: WorkerMessage) => {
        if (closed) return
        if (m.type === 'slice' && m.busy) {
          sliceStart = m.cpuMs
          const budget = Math.min(LIMITS.sliceCpuMs, LIMITS.totalCpuMs - cpuMs) + LIMITS.cpuGraceMs
          watchCpu(m.cpuMs, budget, budget)
        } else if (m.type === 'slice') {
          clearTimeout(cpuTimer)
          cpuMs += m.cpuMs - (sliceStart ?? m.cpuMs)
          sliceStart = undefined
        } else if (m.type === 'call') call(m.id, m.tool, m.args)
        else if (m.type === 'log')
          pushLog(logs, m.level === 'log' ? m.text : `[${m.level}] ${m.text}`)
        else if ('cpu' in m.outcome) cpuOut()
        else if (!m.outcome.ok) finish(done({ ok: false, error: m.outcome.error }))
        else {
          const { text, truncated } = truncateResult(m.outcome.json)
          finish(done({ ok: true, result: truncated ? text : JSON.parse(text) }, truncated))
        }
      })
      worker.on('error', (e) =>
        finish(fail('script_error', 'EngineError', `Falha no motor: ${hostError(e).message}`))
      )
      worker.on('exit', () =>
        finish(fail('script_error', 'EngineError', 'Falha no motor: o worker saiu antes do fim.'))
      )
    })
  } finally {
    clearTimeout(cpuTimer)
    clearTimeout(clock)
    running--
    void worker.terminate()
  }
}
