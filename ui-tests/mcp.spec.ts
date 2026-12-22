import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { setupPamis } from './app'
import { rawTool } from './mcp-extra'

const pamis = setupPamis({
  beforeStart: (dir) => {
    const file = join(dir, 'user-data', 'mcp-config.json')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    writeFileSync(
      file,
      JSON.stringify({ ...config, codeMode: true, codeModePermission: 'perguntar' })
    )
  }
})

const createByScript = (name: string): ReturnType<typeof rawTool> =>
  rawTool(
    pamis,
    'execute',
    { code: `return await pamis.create_task({ name: '${name}' })` },
    '/mcp/code'
  )

test('E2E-MCP-06 trocar para Automático na tela vale na requisição seguinte e preserva a config', async () => {
  const { page } = pamis
  const before = JSON.parse(readFileSync(join(pamis.userData, 'mcp-config.json'), 'utf8'))

  const refused = await createByScript('Comprar passagem')
  expect(refused.isError).toBe(true)
  expect(refused.body.code).toBe('forbidden')

  await pamis.goto('/settings?section=mcp', 'Configurações')
  const group = page.getByRole('radiogroup', { name: 'Mudanças feitas pelo assistente' })
  await expect(group.getByRole('radio', { name: /Pedir aprovação/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await group.getByRole('radio', { name: /Automático/ }).click()
  await expect(group.getByRole('radio', { name: /Automático/ })).toHaveAttribute(
    'aria-checked',
    'true'
  )

  const created = await createByScript('Comprar passagem')
  expect(created.isError).toBe(false)
  expect((await pamis.mcp('search_tasks', { search: 'Comprar passagem' })).tasks).toHaveLength(1)

  const after = JSON.parse(readFileSync(join(pamis.userData, 'mcp-config.json'), 'utf8'))
  expect(after).toMatchObject({
    codeModePermission: 'automatico',
    codeMode: true,
    token: before.token,
    port: before.port
  })
})
