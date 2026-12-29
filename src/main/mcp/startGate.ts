export const MCP_START_RETRY_DELAYS_MS = [1_000, 3_000, 10_000]

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Resolve quando a subida do MCP terminou (ou falhou depois das novas tentativas); nunca rejeita. */
export function mcpStartSettled(
  enabled: boolean,
  start: () => Promise<void>,
  onError: (error: unknown) => void,
  retryDelaysMs: readonly number[] = MCP_START_RETRY_DELAYS_MS,
  wait: (ms: number) => Promise<void> = sleep
): Promise<void> {
  if (!enabled) return Promise.resolve()
  return (async () => {
    for (const delayMs of retryDelaysMs) {
      try {
        return await start()
      } catch {
        await wait(delayMs)
      }
    }
    await start()
  })().catch(onError)
}
