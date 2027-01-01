import { parentPort, workerData } from 'node:worker_threads'
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle
} from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-singlefile-cjs-release-sync'
import type { ScriptError } from './sandbox'

export interface WorkerInput {
  code: string
  names: string[]
  limits: {
    memoryBytes: number
    stackBytes: number
    maxStackLines: number
    sliceCpuMs: number
    totalCpuMs: number
  }
}

export type WorkerOutcome =
  | { ok: true; json: string }
  | { ok: false; error: ScriptError }
  | { ok: false; cpu: true }

export type WorkerMessage =
  | { type: 'slice'; busy: boolean; cpuMs: number }
  | { type: 'call'; id: number; tool: string; args: string }
  | { type: 'log'; level: string; text: string }
  | { type: 'done'; outcome: WorkerOutcome }

export interface WorkerReply {
  id: number
  reply: string
}

const FILENAME = 'script.js'

const WASM_PAGE_BYTES = 64 * 1024
// O bundle do QuickJS exige começar com 16 MB, que guardam a pilha e os dados do motor.
const WASM_INITIAL_BYTES = 16 * 1024 * 1024

// Roda dentro do QuickJS. Só texto cruza a fronteira: call e log são funções do host, presas no
// fechamento e nunca expostas como global.
const PRELUDE = `(function (call, log, names) {
  const fmt = (v) => {
    if (typeof v === 'string') return v
    try { const s = JSON.stringify(v); return s === undefined ? String(v) : s } catch { return String(v) }
  }
  const out = (level) => (...args) => { log(level, args.map(fmt).join(' ')) }
  globalThis.console = Object.freeze({ log: out('log'), info: out('info'), warn: out('warn'), error: out('error') })
  class PamisError extends Error {
    constructor(e) { super(e.message); this.name = 'PamisError'; this.code = e.code; this.data = e.data }
  }
  const pamis = {}
  for (const name of JSON.parse(names)) {
    pamis[name] = async (args) => {
      const reply = JSON.parse(await call(name, args === undefined ? '{}' : JSON.stringify(args)))
      if (reply.ok) return reply.value
      throw new PamisError(reply.error)
    }
  }
  globalThis.pamis = Object.freeze(pamis)
})`

function wrap(code: string): string {
  return `(async () => {${code}\n})().then((v) => { const s = JSON.stringify(v); return s === undefined ? 'null' : s })`
}

// Exceção do host saindo do wasm (a recursão do parser e do JSON usa a pilha nativa e pode estourar
// antes do setMaxStackSize) deixa o motor inconsistente: a execução acaba ali.
function engineFault(e: unknown): ScriptError {
  if (e instanceof RangeError)
    return { code: 'script_error', name: 'InternalError', message: 'stack overflow' }
  return {
    code: 'script_error',
    name: 'EngineError',
    message: `Falha no motor: ${e instanceof Error ? e.message : String(e)}`
  }
}

function dumpProp(context: QuickJSContext, handle: QuickJSHandle, key: string): unknown {
  try {
    return context.getProp(handle, key).consume((value) => context.dump(value))
  } catch {
    return undefined
  }
}

// O dump de um Error só traz name, message e stack: o code e o data da tool são lidos à parte.
function toolFault(
  context: QuickJSContext,
  handle: QuickJSHandle
): { code?: string; data?: Record<string, unknown> } {
  const code = dumpProp(context, handle, 'code')
  const data = dumpProp(context, handle, 'data')
  return {
    ...(typeof code === 'string' && code ? { code } : {}),
    ...(data && typeof data === 'object' && !Array.isArray(data)
      ? { data: data as Record<string, unknown> }
      : {})
  }
}

function toScriptError(
  context: QuickJSContext,
  handle: QuickJSHandle,
  maxStackLines: number
): ScriptError {
  let raw: unknown
  try {
    raw = context.dump(handle)
  } catch {
    raw = { message: 'erro ilegível' }
  }
  const { name, message, stack } = (raw && typeof raw === 'object' ? raw : { message: raw }) as {
    name?: unknown
    message?: unknown
    stack?: unknown
  }
  const text = String(message ?? '')
  const stackLines =
    typeof stack === 'string' ? stack.split('\n').filter(Boolean).slice(0, maxStackLines) : []
  const at = stackLines.join('\n').match(new RegExp(`${FILENAME}:(\\d+)(?::(\\d+))?`))
  const tool = name === 'PamisError' ? toolFault(context, handle) : {}
  return {
    code: /out of memory/i.test(text) ? 'limit' : 'script_error',
    ...tool,
    name: String(name ?? 'Error'),
    message: text,
    ...(at ? { line: Number(at[1]), ...(at[2] ? { column: Number(at[2]) } : {}) } : {}),
    ...(stackLines.length ? { stack: stackLines.join('\n') } : {})
  }
}

function threadCpuMs(): number {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}

// Tempo, CPU, chamadas e logs são contados no main, que encerra o worker no prazo. O que vive até o
// fim não é liberado: o worker é descartado inteiro ao fim de cada execução.
async function run(input: WorkerInput, post: (m: WorkerMessage) => void): Promise<WorkerOutcome> {
  // No Emscripten o setMemoryLimit só barra o bloco que sozinho passa do limite: o QuickJS não sabe
  // o tamanho dos anteriores e não os soma. Quem limita o total é o teto da memória do wasm.
  const wasmMemory = new WebAssembly.Memory({
    initial: WASM_INITIAL_BYTES / WASM_PAGE_BYTES,
    maximum: (WASM_INITIAL_BYTES + input.limits.memoryBytes) / WASM_PAGE_BYTES
  })
  const module = await newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory }))
  const rt = module.newRuntime()
  const ctx = rt.newContext()
  rt.setMemoryLimit(input.limits.memoryBytes)
  rt.setMaxStackSize(input.limits.stackBytes)

  const { sliceCpuMs, totalCpuMs } = input.limits
  let cpuMs = 0
  let sliceStart: number | undefined
  let interrupted = false
  rt.setInterruptHandler(() => {
    if (sliceStart === undefined) return false
    const used = threadCpuMs() - sliceStart
    interrupted = used > sliceCpuMs || cpuMs + used > totalCpuMs
    return interrupted
  })

  let fault: ScriptError | undefined
  const slice = <T>(fn: () => T): T | undefined => {
    const start = (sliceStart = threadCpuMs())
    post({ type: 'slice', busy: true, cpuMs: start })
    try {
      return fn()
    } catch (e) {
      fault = engineFault(e)
      return undefined
    } finally {
      sliceStart = undefined
      const end = threadCpuMs()
      cpuMs += end - start
      post({ type: 'slice', busy: false, cpuMs: end })
    }
  }
  const cpuOut: WorkerOutcome = { ok: false, cpu: true }

  const pending = new Map<number, ReturnType<QuickJSContext['newPromise']>>()
  let nextId = 0
  let wake: () => void = () => {}
  parentPort?.on('message', ({ id, reply }: WorkerReply) => {
    const deferred = pending.get(id)
    if (!deferred) return
    pending.delete(id)
    const text = ctx.newString(reply)
    deferred.resolve(text)
    text.dispose()
    deferred.dispose()
    wake()
  })

  const callFn = ctx.newFunction('call', (nameHandle, argsHandle) => {
    const id = nextId++
    const deferred = ctx.newPromise()
    pending.set(id, deferred)
    post({ type: 'call', id, tool: ctx.getString(nameHandle), args: ctx.getString(argsHandle) })
    return deferred.handle
  })
  const logFn = ctx.newFunction('log', (levelHandle, textHandle) => {
    post({ type: 'log', level: ctx.getString(levelHandle), text: ctx.getString(textHandle) })
  })
  const prelude = ctx.unwrapResult(ctx.evalCode(PRELUDE, 'prelude.js'))
  ctx.unwrapResult(
    ctx.callFunction(
      prelude,
      ctx.undefined,
      callFn,
      logFn,
      ctx.newString(JSON.stringify(input.names))
    )
  )

  const evaluated = slice(() => ctx.evalCode(wrap(input.code), FILENAME))
  if (fault || !evaluated) return { ok: false, error: fault ?? engineFault(undefined) }
  if (interrupted) return cpuOut
  if (evaluated.error)
    return { ok: false, error: toScriptError(ctx, evaluated.error, input.limits.maxStackLines) }
  const promise = evaluated.value
  for (;;) {
    slice(() => rt.executePendingJobs())?.error?.dispose()
    if (fault) return { ok: false, error: fault }
    if (interrupted) return cpuOut
    const state = ctx.getPromiseState(promise)
    if (state.type === 'fulfilled') return { ok: true, json: ctx.getString(state.value) }
    if (state.type === 'rejected')
      return { ok: false, error: toScriptError(ctx, state.error, input.limits.maxStackLines) }
    if (pending.size === 0) {
      return {
        ok: false,
        error: {
          code: 'script_error',
          name: 'Error',
          message: 'O script espera uma promise que nunca resolve.'
        }
      }
    }
    await new Promise<void>((resolve) => (wake = resolve))
  }
}

if (parentPort) {
  const port = parentPort
  const post = (m: WorkerMessage): void => port.postMessage(m)
  run(workerData as WorkerInput, post).then(
    (outcome) => post({ type: 'done', outcome }),
    (e: unknown) => post({ type: 'done', outcome: { ok: false, error: engineFault(e) } })
  )
}
