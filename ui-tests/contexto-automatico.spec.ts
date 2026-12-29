import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis } from './app'

const ORIGINAL = `${JSON.stringify({ model: 'opus', hooks: { Stop: [] } }, null, 2)}\n`
const ERROR =
  'Não foi possível ligar: o arquivo de configurações do Claude Code está com erro. Corrija o arquivo e ligue de novo.'

let file = ''
const pamis = setupPamis({
  beforeStart: (dir) => {
    mkdirSync(join(dir, 'home', '.claude'))
    file = join(dir, 'home', '.claude', 'settings.json')
    writeFileSync(file, ORIGINAL)
  }
})
const text = (): string => readFileSync(file, 'utf8')

async function openSection(): Promise<Locator> {
  await pamis.goto('/')
  await pamis.goto('/settings?section=mcp', 'Configurações')
  return pamis.page.getByRole('switch', { name: 'Contexto automático' })
}

test('Contexto automático liga e desliga no settings.json, e a tela mostra o que está no arquivo', async () => {
  const { page } = pamis
  let toggle = await openSection()
  await expect(toggle).not.toBeChecked()

  await toggle.click()
  await expect(
    page.getByText('Contexto automático ligado. Vale na próxima sessão do Claude Code.')
  ).toBeVisible()
  await expect(toggle).toBeChecked()
  const active = text()
  expect(Object.keys(JSON.parse(active).hooks)).toEqual([
    'Stop',
    'SessionStart',
    'SubagentStart',
    'PostToolUse'
  ])

  await toggle.click()
  await expect(
    page.getByText('Contexto automático desligado. Vale na próxima sessão do Claude Code.')
  ).toBeVisible()
  await expect(toggle).not.toBeChecked()
  expect(text()).toBe(ORIGINAL)

  writeFileSync(file, active)
  toggle = await openSection()
  await expect(toggle).toBeChecked()
  writeFileSync(file, ORIGINAL)
  toggle = await openSection()
  await expect(toggle).not.toBeChecked()
})

test('arquivo com erro: avisa junto do Switch, não grava nada, e o aviso some quando dá certo', async () => {
  const { page } = pamis
  const broken = '{ "model": "opus", }'
  writeFileSync(file, broken)
  const toggle = await openSection()

  await toggle.click()
  await expect(page.getByRole('alert').filter({ hasText: ERROR })).toBeVisible()
  await expect(toggle).toHaveAccessibleDescription(ERROR)
  await expect(toggle).not.toBeChecked()
  expect(text()).toBe(broken)

  writeFileSync(file, ORIGINAL)
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(page.getByText(ERROR)).toHaveCount(0)

  writeFileSync(file, broken)
  await toggle.click()
  await expect(
    page.getByText(
      'Não foi possível desligar: o arquivo de configurações do Claude Code está com erro.'
    )
  ).toBeVisible()
  expect(text()).toBe(broken)
})
