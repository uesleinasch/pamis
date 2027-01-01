import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { choose, setupPamis, type Json } from './app'
import { seedTask } from './seeds'

const pamis = setupPamis()
let repo = ''
let project = 0
let task = 0

const call = (method: string, ...args: unknown[]): Promise<Json> =>
  pamis.page.evaluate(
    ([name, params]) => (window as unknown as { api: Json }).api[name as string](...(params as [])),
    [method, args] as const
  )
const drawer = (name: string): Locator => pamis.page.getByRole('dialog', { name })
const button = (name: string): Locator => pamis.page.getByRole('button', { name, exact: true })
const field = (label: string): Locator => drawer('Novo fato').getByLabel(label, { exact: true })
const suggest = (text: string, extra: Json = {}): void => {
  pamis.sql(
    `INSERT INTO memory_suggestions (text, kind, origin, project_id, task_id, expires_at)
     VALUES (?, 'regra', ?, ?, ?, datetime('now', '+30 days'))`,
    text,
    extra.origin ?? 'achado',
    extra.project ?? project,
    extra.task ?? null
  )
}

test.beforeAll(async () => {
  repo = join(pamis.dir, 'repo')
  mkdirSync(repo)
  writeFileSync(join(repo, 'a.ts'), 'um')
  project = (await call('createProject', { name: 'Pamis E2E', working_dir: repo })).id
  task = await seedTask(pamis, 'Tarefa de origem')
})

test.beforeEach(async () => {
  await pamis.goto('/')
  pamis.sql('DELETE FROM memory_facts')
  pamis.sql('DELETE FROM memory_suggestions')
})

test('UI-MEM-01 cria pelo vazio, exige onde vale e recusa senha sem perder o texto', async () => {
  await pamis.goto('/memory', 'Memória')
  await button('Novo fato').click()
  const form = drawer('Novo fato')
  await button('Guardar fato').click()
  await expect(form).toContainText('Escreva o fato.')
  await expect(form).toContainText('Escolha onde o fato vale.')

  await field('Fato').fill('Para publicar, use o token: ghp_exemplo00000000')
  await expect(form).toContainText('Parece ter uma senha ou um token.')
  await field('Fato').fill('Release só sai quando o usuário pedir')
  await field('Também chamado de').fill('publicar')
  await field('Também chamado de').press('Enter')
  await choose(pamis.page, field('Vale para'), 'Pamis E2E')

  await pamis.failIpc('memory:create', 'disco cheio')
  await button('Guardar fato').click()
  await expect(pamis.page.getByText('Não deu para salvar o fato: disco cheio')).toBeVisible()
  await expect(field('Fato')).toHaveValue('Release só sai quando o usuário pedir')
  await pamis.restoreIpc('memory:create')
  await button('Guardar fato').click()
  await expect(form).toBeHidden()

  await pamis.page.getByRole('textbox', { name: 'Buscar na memória' }).fill('publicar')
  await expect(button('Release só sai quando o usuário pedir')).toBeVisible()
})

test('UI-MEM-02 fato parecido: troca o antigo e guarda o texto anterior', async () => {
  const old = 'Release só sai quando o usuário pedir e depois do merge'
  await call('createMemory', { text: old, project_id: null })
  await pamis.goto('/memory', 'Memória')
  await button('Novo fato').click()
  await field('Fato').fill('Release só sai quando o usuário pedir e depois dos testes')
  await choose(pamis.page, field('Vale para'), 'Pamis E2E')
  await button('Guardar fato').click()
  const similar = pamis.page.getByRole('group', { name: 'Fato parecido' })
  await expect(similar).toContainText(old)
  await similar.getByRole('button', { name: 'Trocar o antigo' }).click()

  await button('Release só sai quando o usuário pedir e depois dos testes').click()
  await expect(drawer('Fato')).toContainText('Todos os projetos')
  await expect(drawer('Fato')).toContainText('Antes deste')
  await expect(drawer('Fato')).toContainText(old)
})

test('UI-MEM-03 arquivo que mudou pede conferência e "Ainda vale" resolve', async () => {
  await call('createMemory', { text: 'O arquivo a manda', project_id: project, files: ['a.ts'] })
  writeFileSync(join(repo, 'a.ts'), 'dois')
  await pamis.goto('/memory', 'Memória')
  await expect(pamis.page.getByText('1 fato para conferir')).toBeVisible()
  await button('Conferir').click()
  await button('O arquivo a manda').press('Enter')
  await expect(drawer('Fato')).toContainText('Este fato ainda vale?')
  await button('Ainda vale').click()
  await expect(drawer('Fato')).not.toContainText('Este fato ainda vale?')
  await expect(drawer('Fato')).toContainText('igual')
})

test('UI-MEM-04 menu da linha fixa e apaga sem abrir o detalhe', async () => {
  await call('createMemory', { text: 'Fato do menu', project_id: null })
  await pamis.goto('/memory', 'Memória')
  await button('Mais ações: Fato do menu').click()
  await pamis.page.getByRole('menuitem', { name: 'Fixar' }).click()
  await expect(pamis.page.getByText('Fixados')).toBeVisible()
  await expect(drawer('Fato')).toBeHidden()
  await button('Mais ações: Fato do menu').click()
  await pamis.page.getByRole('menuitem', { name: 'Apagar…' }).click()
  await pamis.page
    .getByRole('dialog', { name: 'Apagar este fato?' })
    .getByRole('button', { name: 'Apagar' })
    .click()
  await expect(pamis.page.getByText('Guarde aqui o que os agentes precisam saber')).toBeVisible()
})

test('UI-MEM-05 Para revisar: contador, tarefa de origem, aceitar, editar e recusar', async () => {
  suggest('Primeira sugestão da fila', { task })
  suggest('Outro aprendizado qualquer', { origin: 'decisao' })
  suggest('Terceiro item descartável', { origin: 'correcao' })
  // O SQL direto não avisa a janela: a tarefa criada pelo MCP emite o tasks:refresh.
  await seedTask(pamis, 'Outra tarefa')
  await pamis.goto('/memory', 'Memória')
  const nav = pamis.page.getByRole('menuitem', { name: /^Memória/ })
  await expect(nav).toHaveAccessibleName(/3 sugestões para revisar/)
  await pamis.page.getByRole('tab', { name: /Para revisar/ }).click()
  const item = (name: string): Locator => pamis.page.getByRole('article', { name })

  const first = item('Primeira sugestão da fila')
  await expect(first.getByRole('link', { name: `#${task} Tarefa de origem` })).toBeVisible()
  await expect(first).toContainText('Expira em 30 dias')
  await expect(first).toContainText('Achado comprovado')
  await expect(item('Outro aprendizado qualquer')).toContainText('Decisão de um checkpoint')
  await expect(item('Terceiro item descartável')).toContainText('Correção sua')
  await first.getByRole('button', { name: 'Aceitar' }).click()
  await expect(first).toBeHidden()

  await item('Terceiro item descartável').getByRole('button', { name: 'Recusar' }).click()
  await item('Outro aprendizado qualquer').getByRole('button', { name: 'Editar' }).click()
  const form = drawer('Editar sugestão')
  await form.getByLabel('Fato', { exact: true }).fill('Aprendizado reescrito')
  await form.getByRole('button', { name: 'Guardar fato' }).click()
  await expect(pamis.page.getByText('Nada para revisar.')).toBeVisible()
  await expect(nav).toHaveAccessibleName('Memória')
  expect(pamis.sql('SELECT text FROM memory_facts ORDER BY id').map((row) => row.text)).toEqual([
    'Primeira sugestão da fila',
    'Aprendizado reescrito'
  ])
})

test('UI-MEM-06 janela estreita: só cards, e o texto não vaza', async () => {
  const text = `Caminho ${'src/muito/longo/'.repeat(8)}fim`
  await call('createMemory', { text, project_id: project, folder: 'src/'.repeat(30) + 'x' })
  try {
    await pamis.setSize(400, 700)
    await pamis.goto('/memory', 'Memória')
    await expect(button(text)).toBeVisible()
    await expect(pamis.page.getByRole('table')).toHaveCount(0)
    const overflow = await pamis.page.evaluate(() => {
      const main = document.querySelector('main[data-route] .overflow-y-auto') as HTMLElement
      return main.scrollWidth - main.clientWidth
    })
    expect(overflow).toBeLessThanOrEqual(0)
  } finally {
    await pamis.setSize(1440, 900)
  }
})

test('UI-MEM-07 fato esquecido: aviso, motivo no detalhe e "Ainda vale" renova', async () => {
  await call('createMemory', { text: 'Ninguém lembra deste', project_id: null })
  await call('createMemory', { text: 'Este é novo', project_id: null })
  await pamis.goto('/')
  pamis.sql(
    "UPDATE memory_facts SET updated_at = datetime('now', '-91 days') WHERE text = 'Ninguém lembra deste'"
  )
  await pamis.goto('/memory', 'Memória')
  const notice = pamis.page.getByText('1 fato para conferir')
  await expect(notice).toBeVisible()
  await button('Conferir').click()
  await expect(button('Este é novo')).toBeHidden()
  await button('Ninguém lembra deste').press('Enter')
  await expect(drawer('Fato')).toContainText('A conferir')
  await expect(drawer('Fato')).toContainText(
    'Nenhum agente achou este fato útil nos últimos 90 dias.'
  )
  await button('Ainda vale').click()
  await expect(drawer('Fato')).not.toContainText('Este fato ainda vale?')
  await pamis.goto('/')
  await pamis.goto('/memory', 'Memória')
  await expect(button('Este é novo')).toBeVisible()
  await expect(notice).toBeHidden()
})

test('UI-MEM-08 esquecido sem prova tem um aviso só, e o arquivo mudado explica primeiro', async () => {
  const text = 'Aprendizado antigo do agente'
  await pamis.goto('/')
  pamis.sql(
    `INSERT INTO memory_facts (text, kind, source, scope, project_id, files, updated_at)
     VALUES (?, 'regra', 'agente', 'projeto', ?, '[]', datetime('now', '-91 days'))`,
    text,
    project
  )
  try {
    await pamis.setSize(400, 700)
    await pamis.goto('/memory', 'Memória')
    await button(text).click()
    const detail = drawer('Fato')
    await expect(detail).toContainText('Nenhum agente achou este fato útil nos últimos 90 dias.')
    await expect(detail).not.toContainText('O agente gravou sem prova')
    const right = (): Promise<number> =>
      detail.evaluate((el) =>
        Math.max(...[...el.querySelectorAll('*')].map((n) => n.getBoundingClientRect().right))
      )
    await expect.poll(right).toBeLessThanOrEqual(400)
  } finally {
    await pamis.setSize(1440, 900)
  }

  await pamis.goto('/')
  pamis.sql('UPDATE memory_facts SET files = ?', JSON.stringify([{ path: 'a.ts', version: 'x' }]))
  await pamis.goto('/memory', 'Memória')
  await button(text).click()
  await expect(drawer('Fato')).toContainText(
    'Um arquivo citado mudou depois que o fato foi gravado.'
  )
  await expect(drawer('Fato')).not.toContainText('nos últimos 90 dias')
})
