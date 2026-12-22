import { until } from './harness'

export interface MainInspector {
  /** Avalia no processo principal; `require` está disponível e o resultado volta por valor. */
  evaluate: <T>(expression: string) => Promise<T>
  close: () => void
}

/** Liga no inspetor do Node do app, aberto por NODE_OPTIONS=--inspect=<porta>. */
export async function connectInspector(port: number): Promise<MainInspector> {
  const url = await until('o inspetor do app', async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
      webSocketDebuggerUrl: string
    }[]
    return targets[0]?.webSocketDebuggerUrl
  })
  const socket = new WebSocket(url)
  await new Promise((done, fail) => {
    socket.onopen = done
    socket.onerror = fail
  })
  let lastId = 0
  return {
    evaluate: <T>(expression: string) =>
      new Promise<T>((done, fail) => {
        const id = ++lastId
        const onMessage = ({ data }: MessageEvent): void => {
          const frame = JSON.parse(String(data))
          if (frame.id !== id) return
          socket.removeEventListener('message', onMessage)
          const { result, exceptionDetails } = frame.result ?? {}
          if (frame.error || exceptionDetails) {
            fail(new Error(JSON.stringify(frame.error ?? exceptionDetails)))
          } else done(result.value as T)
        }
        socket.addEventListener('message', onMessage)
        socket.send(
          JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: {
              expression,
              awaitPromise: true,
              returnByValue: true,
              includeCommandLineAPI: true
            }
          })
        )
      }),
    close: () => socket.close()
  }
}
