import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fakeServer, type FakeServer } from '../e2e/fakeHttp'
import { setupPamis, until } from './app'
import { createTask } from './mcp-extra'

const env: Record<string, string> = {}
let notion: FakeServer
const emptyList = { object: 'list', results: [], has_more: false, next_cursor: null }
const notionPage = { object: 'page', id: 'pagina-ui', properties: {} }

test.beforeAll(async () => {
  notion = await fakeServer((req) => {
    if (req.path.endsWith('/query')) return { body: { ...emptyList, results: [notionPage] } }
    if (req.path.startsWith('/v1/databases/'))
      return { body: { object: 'database', id: 'db-ui', properties: {} } }
    if (req.path.startsWith('/v1/pages')) return { body: notionPage }
    return { body: emptyList }
  })
  env.PAMIS_E2E_NOTION_URL = notion.url
})
test.afterAll(() => notion.close())

const pamis = setupPamis({
  env,
  beforeStart: (dir) =>
    writeFileSync(
      join(dir, 'user-data', 'notion-config.json'),
      JSON.stringify({ apiKey: 'secret_ui', databaseId: 'db-ui', autoSync: false })
    )
})

async function typeInNotes(text: string): Promise<void> {
  await pamis.page.locator('.notes-editor-content').click()
  await pamis.page.keyboard.press('Control+End')
  await pamis.page.keyboard.type(text)
}

test('[APP-13] notas editadas logo antes de sair da tarefa chegam ao Notion', async () => {
  const id = await createTask(pamis, 'Renovar contrato do escritório')
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await typeInNotes('Levar o contrato assinado')
  await pamis.goto('/')

  await until('o corpo novo no Notion', async () =>
    notion.requests.some((r) => JSON.stringify(r.body ?? '').includes('Levar o contrato assinado'))
  )
})

test('[APP-12] falha ao salvar as notas aparece na tela', async () => {
  const id = await createTask(pamis, 'Revisar orçamento')
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await pamis.failIpc('task:updateNotes', 'disco cheio')
  try {
    await typeInNotes('Cortar 10% em viagens')
    await expect(pamis.page.getByText('As notas não foram salvas: disco cheio')).toBeVisible()
  } finally {
    await pamis.restoreIpc('task:updateNotes')
  }
})

test('[APP-01] página de caderno aberta mostra o que o agente gravou', async () => {
  const notebook = await pamis.mcp('manage_notebooks', {
    entity: 'notebook',
    action: 'create',
    name: 'Estudos'
  })
  const section = await pamis.mcp('manage_notebooks', {
    entity: 'section',
    action: 'create',
    notebook_id: notebook.created,
    name: 'Rust'
  })
  const page = await pamis.mcp('create_page', {
    section_id: section.created,
    title: 'Ownership',
    markdown: '## Regras\nCada valor tem um dono.'
  })
  await pamis.goto(`/notebooks?page=${page.page_id}`)
  await expect(pamis.page.getByText('Cada valor tem um dono.')).toBeVisible()

  await pamis.mcp('write_page', {
    page_id: page.page_id,
    mode: 'append',
    markdown: 'O dono sai de escopo e o valor é liberado.'
  })
  await expect(pamis.page.getByText('O dono sai de escopo e o valor é liberado.')).toBeVisible()
})

test('envio ao Google Drive que falha antes de sair deixa tentar de novo', async () => {
  const id = await createTask(pamis, 'Montar proposta')
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await pamis.failIpc('gcal:getStatus', 'sem resposta do Google')
  try {
    const button = pamis.page.getByRole('button', { name: 'Enviar ao Google Drive' })
    await button.click()
    await expect(pamis.page.getByText('sem resposta do Google')).toHaveCount(1)
    await button.hover()
    await expect(
      pamis.page.getByRole('tooltip', { name: 'Enviar ao Google Drive, na pasta Pamis' })
    ).toBeVisible()
    await button.click()
    await expect(pamis.page.getByText('sem resposta do Google')).toHaveCount(2)
  } finally {
    await pamis.restoreIpc('gcal:getStatus')
  }
})
