import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { setupPamis, type Json } from './app'
import type { PreloadApi } from './mcp-extra'

const pamis = setupPamis()

type Method = keyof PreloadApi
const api = (method: Method, ...args: unknown[]): Promise<Json> =>
  pamis.page.evaluate(
    ([m, a]) =>
      (
        (window as unknown as { api: Record<string, (...x: unknown[]) => Promise<Json>> }).api[
          m as string
        ] as (...x: unknown[]) => Promise<Json>
      )(...(a as unknown[])),
    [method, args] as const
  )

const registered = (accelerator: string): Promise<boolean> =>
  pamis.app.evaluate(({ globalShortcut }, a) => globalShortcut.isRegistered(a), accelerator)

async function mcpStatusCode(port: number, token: string): Promise<number> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  })
  await res.text()
  return res.status
}

test('atalho da captura: inválido é recusado; o novo troca o registro e fica salvo', async () => {
  const before = await api('getAppPrefs')
  expect(before).toMatchObject({
    captureShortcut: 'CommandOrControl+Shift+Space',
    captureShortcutActive: true
  })

  await expect(api('setCaptureShortcut', 'K')).rejects.toThrow(/Atalho inválido/)
  await expect(api('setCaptureShortcut', 'Shift+CommandOrControl+K')).rejects.toThrow(
    /Atalho inválido/
  )
  expect(await registered('CommandOrControl+Shift+Space')).toBe(true)

  const changed = await api('setCaptureShortcut', 'CommandOrControl+Shift+K')
  expect(changed).toMatchObject({
    captureShortcut: 'CommandOrControl+Shift+K',
    captureShortcutActive: true
  })
  expect(await registered('CommandOrControl+Shift+Space')).toBe(false)
  expect(await registered('CommandOrControl+Shift+K')).toBe(true)
  expect((await api('getAppPrefs')).captureShortcut).toBe('CommandOrControl+Shift+K')
})

test('MCP: desligar fecha a porta, religar abre, e o token regenerado recusa o antigo', async () => {
  const config = JSON.parse(readFileSync(join(pamis.userData, 'mcp-config.json'), 'utf8'))
  expect(await mcpStatusCode(config.port, config.token)).toBe(200)

  expect(await api('mcpSetEnabled', false)).toMatchObject({ enabled: false, running: false })
  await expect(mcpStatusCode(config.port, config.token)).rejects.toThrow()

  expect(await api('mcpSetEnabled', true)).toMatchObject({ enabled: true, running: true })
  expect(await mcpStatusCode(config.port, config.token)).toBe(200)

  const regenerated = await api('mcpRegenerateToken')
  expect(regenerated).toMatchObject({ enabled: true, running: true, port: config.port })
  expect(regenerated.token).not.toBe(config.token)
  expect(await mcpStatusCode(config.port, config.token)).toBe(401)
  expect(await mcpStatusCode(config.port, regenerated.token)).toBe(200)
  expect(JSON.parse(readFileSync(join(pamis.userData, 'mcp-config.json'), 'utf8')).token).toBe(
    regenerated.token
  )
})
