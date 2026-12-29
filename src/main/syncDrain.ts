const inFlight = new Set<Promise<unknown>>()

export function trackSync<T>(job: Promise<T>): Promise<T> {
  inFlight.add(job)
  const forget = (): void => {
    inFlight.delete(job)
  }
  job.then(forget, forget)
  return job
}

export function pendingSyncs(): number {
  return inFlight.size
}

// Um envio que termina pode enfileirar o próximo (fila por chave), por isso a volta até esvaziar.
export async function drainSyncs(timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (inFlight.size > 0) {
    const left = deadline - Date.now()
    if (left <= 0) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      Promise.allSettled([...inFlight]),
      new Promise((done) => (timer = setTimeout(done, left)))
    ])
    clearTimeout(timer)
  }
  return true
}
