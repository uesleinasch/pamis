import { trackSync } from './syncDrain'

export interface DebouncedSerialQueue {
  /** Agenda `run` para daqui a `delayMs`; um novo agendamento da mesma chave substitui o anterior. */
  schedule: (key: string, run: () => Promise<void>, delayMs?: number) => void
  /** Cancela o pendente da chave e enfileira já. */
  now: (key: string, run: () => Promise<void>) => Promise<void>
  /** Enfileira já tudo o que esperava o atraso. */
  flush: () => void
}

/**
 * Tudo roda em fila única, um por vez: duas páginas novas na mesma seção nova criariam a seção duas
 * vezes no Notion se rodassem em paralelo.
 */
export function createDebouncedSerialQueue(defaultDelayMs: number): DebouncedSerialQueue {
  const pending = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }
  >()
  let chain: Promise<void> = Promise.resolve()

  const enqueue = (run: () => Promise<void>): Promise<void> => {
    const job = trackSync(chain.then(run))
    chain = job.catch(() => undefined)
    return job
  }

  const cancel = (key: string): void => {
    clearTimeout(pending.get(key)?.timer)
    pending.delete(key)
  }

  return {
    schedule(key, run, delayMs = defaultDelayMs) {
      cancel(key)
      pending.set(key, {
        run,
        timer: setTimeout(() => {
          pending.delete(key)
          enqueue(run).catch(() => undefined)
        }, delayMs)
      })
    },
    now(key, run) {
      cancel(key)
      return enqueue(run)
    },
    flush() {
      for (const [key, { run }] of [...pending]) {
        cancel(key)
        enqueue(run).catch(() => undefined)
      }
    }
  }
}

export function createKeyedSerial<K>(): <T>(key: K, run: () => Promise<T>) => Promise<T> {
  const tails = new Map<K, Promise<unknown>>()
  return (key, run) => {
    const job = trackSync((tails.get(key) ?? Promise.resolve()).then(run))
    const tail = job.catch(() => undefined)
    tails.set(key, tail)
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
    return job
  }
}
