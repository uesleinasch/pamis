import type { DrawingRenderPayload, DrawingRenderResult } from '@shared/drawingRender'

export const DRAWING_RENDER_TIMEOUT_MS = 20_000
export const WINDOW_READY_WAIT_MS = 10_000

export async function waitFor<T>(
  probe: () => T | null,
  timeoutMs: number,
  intervalMs = 100
): Promise<T | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = probe()
    if (value !== null || Date.now() >= deadline) return value
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
}

export interface DrawingRenderBridge {
  request: (payload: DrawingRenderPayload) => Promise<DrawingRenderResult>
  resolve: (requestId: string, result: DrawingRenderResult) => void
}

type Send = (requestId: string, payload: DrawingRenderPayload) => boolean | Promise<boolean>

export function createDrawingRenderBridge(
  send: Send,
  timeoutMs = DRAWING_RENDER_TIMEOUT_MS
): DrawingRenderBridge {
  const pending = new Map<string, (result: DrawingRenderResult) => void>()
  let counter = 0

  return {
    request(payload) {
      const requestId = `draw-${Date.now()}-${++counter}`
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          pending.delete(requestId)
          resolve({ ok: false, error: 'A janela da Pamis não respondeu a tempo.' })
        }, timeoutMs)
        pending.set(requestId, (result) => {
          clearTimeout(timer)
          pending.delete(requestId)
          resolve(result)
        })
        const unavailable = (): void =>
          pending.get(requestId)?.({
            ok: false,
            error: 'A janela principal da Pamis não está disponível para gerar o desenho.'
          })
        Promise.resolve(send(requestId, payload)).then((sent) => sent || unavailable(), unavailable)
      })
    },
    resolve(requestId, result) {
      pending.get(requestId)?.(result)
    }
  }
}
