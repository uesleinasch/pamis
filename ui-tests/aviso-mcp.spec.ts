import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { setupPamis, type Json } from './app'
import { createTask } from './mcp-extra'

const TITLE = 'O MCP da Pamis não está instalado'
const LEGACY_TITLE = 'O Claude Code ainda usa o nome antigo da Pamis'

/** `claude mcp get|add|remove` sobre o ~/.claude.json do HOME temporário; com o arquivo `mcp-falha`, `add` recusa. */
const FAKE_MCP = `
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const [home, action, name] = process.argv.slice(2)
const file = join(home, '.claude.json')
const config = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
const servers = (config.mcpServers ??= {})
if (action === 'get') process.exit(servers[name] ? 0 : 1)
if (action === 'add') {
  if (existsSync(join(home, 'mcp-falha'))) {
    console.error('sem permissão para gravar')
    process.exit(1)
  }
  servers[name] = { command: 'pamis' }
}
if (action === 'remove') {
  if (existsSync(join(home, 'mcp-falha-remover'))) {
    console.error('registro preso')
    process.exit(1)
  }
  delete servers[name]
}
writeFileSync(file, JSON.stringify(config))
`

/** O claude da máquina fica fora do PATH: nenhum teste daqui pode chamar `mcp add` nele. */
const PATH = (process.env.PATH ?? '')
  .split(':')
  .filter((d) => d && !existsSync(join(d, 'claude')))
  .join(':')

const servers = (home: string): string[] =>
  Object.keys(JSON.parse(readFileSync(join(home, '.claude.json'), 'utf8')).mcpServers)

test.describe('com o Claude Code na máquina', () => {
  let home = ''
  const pamis = setupPamis({
    env: { PATH },
    beforeStart: (dir) => {
      home = join(dir, 'home')
      const claude = join(home, '.local', 'bin', 'claude')
      const script = join(dir, 'fake-mcp.cjs')
      writeFileSync(script, FAKE_MCP)
      const [shebang, exec] = readFileSync(claude, 'utf8').split('\n')
      writeFileSync(
        claude,
        `${shebang}\nif [ "$1" = mcp ]; then shift; exec "${process.execPath}" "${script}" "${home}" "$@"; fi\n${exec}\n`
      )
    }
  })
  test.beforeEach(async () => {
    const status = await pamis.page.evaluate(() =>
      (window as unknown as { api: { getClaudeStatus: () => Promise<Json> } }).api.getClaudeStatus()
    )
    expect(status.binary).toBe(join(home, '.local', 'bin', 'claude'))
  })
  const notice = (title: string): Locator =>
    pamis.page.getByRole('alert').filter({ hasText: title })
  const pamisRow = (): Locator =>
    pamis.page
      .getByRole('list', { name: 'Ferramentas recomendadas' })
      .getByRole('listitem')
      .filter({ has: pamis.page.getByText('pamis', { exact: true }) })

  test('a tarefa avisa, a falha diz o motivo e o comando, e instalar tira o aviso', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Trocar o óleo')
    writeFileSync(join(home, 'mcp-falha'), '')
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await page.getByText('Detalhes', { exact: true }).first().click()
    await expect(pamisRow().getByText('Não está instalada')).toBeVisible()
    await notice(TITLE).getByRole('button', { name: 'Instalar' }).click()
    await expect(notice(TITLE).getByText(/sem permissão para gravar/)).toBeVisible()
    await expect(notice(TITLE).getByText(/^claude mcp add pamis --scope user/)).toBeVisible()
    expect(existsSync(join(home, '.claude.json'))).toBe(false)

    rmSync(join(home, 'mcp-falha'))
    await notice(TITLE).getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(page.getByText('MCP da Pamis instalado')).toBeVisible()
    await expect(notice(TITLE)).toHaveCount(0)
    await expect(pamisRow().getByText('Não está instalada')).toHaveCount(0)
    expect(servers(home)).toEqual(['pamis'])
  })

  test('instalar liga o servidor da Pamis quando ele está desligado', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Calibrar os pneus')
    rmSync(join(home, '.claude.json'), { force: true })
    const running = (enabled?: boolean): Promise<boolean> =>
      page.evaluate(async (on) => {
        const { api } = window as unknown as { api: Record<string, (v?: boolean) => Promise<Json>> }
        return (await (on === undefined ? api.mcpGetStatus() : api.mcpSetEnabled(on))).running
      }, enabled)
    expect(await running(false)).toBe(false)
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await page.getByText('Detalhes', { exact: true }).first().click()
    await notice(TITLE).getByRole('button', { name: 'Instalar' }).click()
    await expect(notice(TITLE)).toHaveCount(0)
    expect(await running()).toBe(true)
    expect(servers(home)).toEqual(['pamis'])
  })

  test('o projeto não avisa com o pamis registrado e, com o nome antigo, oferece migrar', async () => {
    const { page } = pamis
    const register = (name: string): void =>
      writeFileSync(
        join(home, '.claude.json'),
        JSON.stringify({ mcpServers: { [name]: { command: 'x' } } })
      )
    register('pamis')
    const project = (
      await pamis.mcp('manage_structure', { entity: 'project', action: 'create', name: 'Oficina' })
    ).created.id as number
    await pamis.goto(`/project/${project}`, 'Projeto')
    await page.getByRole('button', { name: 'Adicionar ferramentas' }).click()
    await expect(page.getByRole('checkbox', { name: 'pamis' })).toBeVisible()
    await expect(notice(TITLE)).toHaveCount(0)

    register('crafytask')
    await pamis.goto('/projects', 'Projetos')
    await pamis.goto(`/project/${project}`, 'Projeto')
    await expect(notice(LEGACY_TITLE)).toBeVisible()
    await expect(notice(TITLE)).toHaveCount(0)
    await expect(pamisRow().getByText('Não está instalada')).toHaveCount(0)
    writeFileSync(join(home, 'mcp-falha-remover'), '')
    await notice(LEGACY_TITLE).getByRole('button', { name: 'Migrar para pamis' }).click()
    await expect(notice(LEGACY_TITLE).getByText(/registro preso/)).toBeVisible()
    await expect(
      notice(LEGACY_TITLE).getByText(/^claude mcp remove crafytask --scope user; /)
    ).toBeVisible()
    rmSync(join(home, 'mcp-falha-remover'))
    await notice(LEGACY_TITLE).getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(notice(LEGACY_TITLE)).toHaveCount(0)
    expect(servers(home)).toEqual(['pamis'])
  })
})

test.describe('sem o Claude Code na máquina', () => {
  const pamis = setupPamis({
    env: { PATH },
    beforeStart: (dir) => rmSync(join(dir, 'home', '.local', 'bin', 'claude'))
  })

  test('o aviso diz que o Claude Code não foi encontrado e não oferece instalar', async () => {
    const { page } = pamis
    const id = await createTask(pamis, 'Trocar o óleo')
    await pamis.goto(`/task/${id}`, 'Tarefa')
    await page.getByText('Detalhes', { exact: true }).first().click()
    const notice = page.getByRole('alert').filter({ hasText: TITLE })
    await expect(notice.getByText('O Claude Code não foi encontrado nesta máquina.')).toBeVisible()
    await expect(notice.getByRole('button', { name: 'Instalar' })).toHaveCount(0)
    await notice.getByRole('button', { name: 'Ver em Workflows' }).click()
    await expect(
      page.getByRole('alert').filter({ hasText: 'Claude Code não encontrado' })
    ).toBeVisible()
  })
})
