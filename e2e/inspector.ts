import { afterAll, beforeAll } from 'vitest'
import { freePort } from './freePort'
import { e2eApp, until, type Json } from './harness'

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

type Api = <T = Json>(call: string) => Promise<T>

/** App isolado com o inspetor do main ligado: dá para chamar `window.api` e trocar os diálogos. */
export function inspectedApp(): ReturnType<typeof e2eApp> & {
  api: Api
  main: () => MainInspector
} {
  let port = 0
  let main: MainInspector
  // Registrado antes do e2eApp: a porta precisa existir quando o app sobe.
  beforeAll(async () => {
    port = await freePort()
  })
  const app = e2eApp({ env: () => ({ NODE_OPTIONS: `--inspect=127.0.0.1:${port}` }) })
  const api: Api = (call) =>
    main.evaluate(
      `require('electron').BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(`window.api.${call}`)})`
    )
  const connect = async (): Promise<void> => {
    main = await connectInspector(port)
    await until('a janela principal com o preload', () => api('listTeams()'))
  }
  beforeAll(connect)
  afterAll(() => main?.close())
  return {
    ...app,
    api,
    main: () => main,
    async restart(signal) {
      main.close()
      await app.restart(signal)
      await connect()
    }
  }
}
