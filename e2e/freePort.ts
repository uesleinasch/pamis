import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'

const LOWEST = 10_000

function ephemeralStart(): number {
  try {
    return Number(readFileSync('/proc/sys/net/ipv4/ip_local_port_range', 'utf8').split(/\s+/)[0])
  } catch {
    return 32_768
  }
}

function canListen(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })
}

// Porta para o MCP do app. Fica abaixo da faixa efêmera do kernel: de lá saem a porta 0 (o
// --inspect=0 e o --remote-debugging-port=0 que o Playwright passa ao Electron) e as conexões de
// saída, que tomariam a porta entre a escolha e o bind do app.
export async function freePort(): Promise<number> {
  const top = ephemeralStart()
  if (!(top > LOWEST)) throw new Error(`faixa efêmera inesperada: começa em ${top}`)
  for (let i = 0; i < 50; i++) {
    const port = LOWEST + Math.floor(Math.random() * (top - LOWEST))
    if (await canListen(port)) return port
  }
  throw new Error(`nenhuma porta livre entre ${LOWEST} e ${top}`)
}
