import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import electronPath from 'electron'
import { describe, expect, it } from 'vitest'
import { e2eApp, isAlive, until } from './harness'

const ROOT = resolve(__dirname, '..')
const app = e2eApp()
const configFile = (): string => join(app.userData, 'mcp-config.json')
const serverInfo = { name: 'server_info', arguments: {} }
const initialize = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'claude-code', version: '1.0.0' }
}

describe('Ponte stdio do MCP', () => {
  it('lê a configuração a cada chamada: desligado, token trocado e arquivo ilegível viram erro claro', async () => {
    const original = readFileSync(configFile(), 'utf8')
    const config = JSON.parse(original)
    const bridge = app.bridge()
    const message = async (): Promise<string> =>
      (await bridge.request('tools/call', serverInfo)).error?.message ?? ''
    try {
      await bridge.initialize('claude-code')

      writeFileSync(configFile(), JSON.stringify({ ...config, enabled: false }))
      expect(await message()).toContain('Servidor MCP desligado')

      writeFileSync(configFile(), JSON.stringify({ ...config, token: 'f'.repeat(64) }))
      expect(await message()).toContain('Token do MCP recusado')

      writeFileSync(configFile(), '{')
      expect(await message()).toContain('Configuração do MCP da Pamis não encontrada')

      writeFileSync(configFile(), original)
      const answered = await bridge.request('tools/call', serverInfo)
      expect(answered.result?.isError).toBeFalsy()
    } finally {
      writeFileSync(configFile(), original)
      bridge.close()
    }
  })

  it('fechar o stdin com uma chamada em voo ainda entrega a resposta', async () => {
    const bridge = app.bridge()
    await bridge.initialize('claude-code')
    const pending = bridge.request('tools/call', serverInfo)
    bridge.close()
    expect((await pending).result?.isError).toBeFalsy()
  })

  it('com a Pamis fechada, a ponte abre o app na mesma pasta de dados e repete a chamada', async () => {
    const task = (await app.mcp('create_task', { name: 'Criada antes de fechar' })).created
    await app.stop()

    const pidFile = join(app.dir, 'aberta-pela-ponte.pid')
    const launcher = join(app.dir, 'Pamis.AppImage')
    writeFileSync(
      launcher,
      `#!/bin/sh\necho $$ > "${pidFile}"\nexec "${electronPath}" "${ROOT}" "$@" --no-sandbox\n`
    )
    chmodSync(launcher, 0o755)

    const bridge = app.bridge({ APPIMAGE: launcher })
    let pid = 0
    try {
      const init = await bridge.request('initialize', initialize, 45_000)
      expect(init.result?.serverInfo?.name).toBe('pamis')
      pid = Number(readFileSync(pidFile, 'utf8'))
      expect(isAlive(pid)).toBe(true)

      const read = await bridge.request('tools/call', { name: 'get_task', arguments: { id: task } })
      expect(JSON.parse(read.result.content[0].text).task.name).toBe('Criada antes de fechar')
    } finally {
      bridge.close()
      if (pid) {
        process.kill(pid, 'SIGTERM')
        await until('o app aberto pela ponte fechar', async () => !isAlive(pid), 20_000).catch(() =>
          process.kill(pid, 'SIGKILL')
        )
      }
    }
  }, 90_000)
})
