import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis } from './app'
import { createTask } from './mcp-extra'
import { addSession, createStructure, daysAgo } from './sessoes'

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

async function pickProject(page: Page, name: string): Promise<void> {
  await page.getByRole('combobox', { name: 'Projeto' }).click()
  await page.locator('.ant-select-item-option', { hasText: name }).click()
}

const tile = (page: Page, label: string): Locator =>
  page.locator('.ant-card', { hasText: label }).locator('.ct-tile-figure')

test.describe('dashboard', () => {
  const pamis = setupPamis()
  const ids = { pesquisa: 0, site: 0, leitura: 0 }

  test.beforeAll(async () => {
    const area = await createStructure(pamis, 'area', 'Carreira')
    ids.pesquisa = await createStructure(pamis, 'project', 'Pesquisa', {
      area_id: area,
      color: '#3b82f6'
    })
    ids.site = await createStructure(pamis, 'project', 'Site')
    await createStructure(pamis, 'project', 'Vazio')
    await createStructure(pamis, 'context', 'computador')

    ids.leitura = await createTask(pamis, 'Ler artigos de agentes', {
      project: 'Pesquisa',
      category: 'prioridade',
      energy: 'alto',
      contexts: ['computador'],
      status: 'proximas'
    })
    await addSession(pamis, ids.leitura, daysAgo(2, 9), 120)
    await addSession(pamis, ids.leitura, daysAgo(40, 10), 60)

    const css = await createTask(pamis, 'Ajustar CSS do rodapé', {
      project: 'Site',
      category: 'time_leak',
      energy: 'baixo',
      status: 'proximas'
    })
    await addSession(pamis, css, daysAgo(3, 14), 30)
    await pamis.mcp('update_task', { id: css, status: 'aguardando', waiting_for: 'Designer' })

    const post = await createTask(pamis, 'Publicar post', {
      project: 'Pesquisa',
      status: 'proximas'
    })
    await pamis.mcp('update_task', { id: post, status: 'finalizada' })
    const old = await createTask(pamis, 'Relatório antigo', { status: 'proximas' })
    await pamis.mcp('update_task', { id: old, status: 'finalizada' })
    pamis.sql("UPDATE tasks SET status_changed_at = datetime('now', '-45 days') WHERE id = ?", old)

    await createTask(pamis, 'Ideia solta A', { status: 'inbox' })
    await createTask(pamis, 'Ideia solta B', { status: 'inbox' })
    await createTask(pamis, 'Aprender piano', { status: 'someday' })
  })

  test('30 dias: tempo, sessões e concluídas comparados com os 30 dias anteriores', async () => {
    const { page } = pamis
    await pamis.goto('/dashboard', 'Dashboard')

    await expect(page.locator('.ct-hero-figure')).toHaveText('2h 30min')
    await expect(page.getByText('+1h 30min vs 30 dias anteriores')).toBeVisible()
    await expect(tile(page, 'Sessões de foco')).toHaveText('2')
    await expect(tile(page, 'Média por sessão')).toHaveText('1h 15min')
    await expect(page.getByText('+15 min vs 30 dias anteriores')).toBeVisible()
    // Uma concluída agora e uma há 45 dias: empate com o período anterior.
    await expect(tile(page, 'Tarefas concluídas')).toHaveText('1')
    await expect(page.getByText('0 vs 30 dias anteriores')).toBeVisible()
    await expect(page.getByText('2 de 30 dias com sessão de foco.')).toBeVisible()
  })

  test('para onde foi o tempo por projeto, área e contexto, e a tabela acessível', async () => {
    const { page } = pamis
    await pamis.goto('/dashboard', 'Dashboard')

    await expect(page.getByRole('button', { name: 'Pesquisa: 2h, 80%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Site: 30 min, 20%' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Ler artigos de agentes: 2h, 80%' })
    ).toBeVisible()

    const groupBy = page.getByLabel('Agrupar por')
    await groupBy.getByText('Área', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'Carreira: 2h, 80%' })).toBeVisible()
    // "Sem área" não leva a lugar nenhum.
    await expect(page.getByRole('button', { name: 'Sem área: 30 min, 20%' })).toBeDisabled()

    await groupBy.getByText('Contexto', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'computador: 2h, 80%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sem contexto: 30 min, 20%' })).toBeDisabled()

    await groupBy.getByText('Projeto', { exact: true }).click()
    const card = page.locator('.ant-card', { hasText: 'Para onde foi o tempo' })
    await card.getByRole('button', { name: 'Ver como tabela' }).click()
    await expect(card.getByRole('row', { name: 'Pesquisa 2h 80%' })).toBeVisible()
    await expect(card.getByRole('row', { name: 'Site 30 min 20%' })).toBeVisible()
    await card.getByRole('button', { name: 'Ver gráfico' }).click()

    await page.getByRole('button', { name: 'Pesquisa: 2h, 80%' }).click()
    await expect(page).toHaveURL(new RegExp(`#/project/${ids.pesquisa}$`))
  })

  test('categoria, energia e mapa de calor por dia da semana e hora', async () => {
    const { page } = pamis
    await pamis.goto('/dashboard', 'Dashboard')

    await expect(page.getByRole('button', { name: 'Prioridade: 2h, 80%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Time leak: 30 min, 20%' })).toBeVisible()
    await expect(page.getByText(/^Time leak é tempo que escapou do plano/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Energia alta: 2h, 80%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Energia baixa: 30 min, 20%' })).toBeVisible()

    const reading = WEEKDAYS[daysAgo(2, 9).getDay()]
    const css = WEEKDAYS[daysAgo(3, 14).getDay()]
    await expect(
      page.getByRole('gridcell', { name: `${reading} 9h: 1h`, exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('gridcell', { name: `${reading} 10h: 1h`, exact: true })
    ).toBeVisible()
    await expect(page.getByRole('gridcell', { name: `${reading} 11h: 0 min` })).toBeVisible()
    await expect(page.getByRole('gridcell', { name: `${css} 14h: 30 min` })).toBeVisible()

    await page.getByRole('button', { name: 'Time leak: 30 min, 20%' }).click()
    await expect(page).toHaveURL(/#\/\?categoria=time_leak$/)
  })

  test('filtro de projeto, período de 7 dias e o vazio que volta para todos', async () => {
    const { page } = pamis
    await pamis.goto('/dashboard', 'Dashboard')
    await expect(page.locator('.ct-hero-figure')).toHaveText('2h 30min')

    await pickProject(page, 'Site')
    await expect(page.getByText('30 dias · Site')).toBeVisible()
    await expect(page.locator('.ct-hero-figure')).toHaveText('30 min')
    const hero = page.locator('.ant-card', { hasText: 'Tempo focado' })
    await expect(hero.getByText('+30 min vs 30 dias anteriores')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Pesquisa:/ })).toHaveCount(0)

    await pickProject(page, 'Vazio')
    await expect(page.getByText('Nenhuma sessão de tempo neste período.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Exportar PDF' })).toBeDisabled()
    await page.getByRole('button', { name: 'Todos os projetos' }).click()
    await expect(page.locator('.ct-hero-figure')).toHaveText('2h 30min')

    // A sessão de 40 dias atrás não entra no período anterior de 7 dias.
    await page.getByLabel('Período', { exact: true }).getByText('7 dias', { exact: true }).click()
    await expect(page.getByText('+2h 30min vs 7 dias anteriores')).toBeVisible()
    await expect(page.getByText('+1 vs 7 dias anteriores').first()).toBeVisible()
    await expect(page.getByText('2 de 7 dias com sessão de foco.')).toBeVisible()
  })

  test('falha ao ler o período derruba só a seção No período; tentar de novo recupera', async () => {
    const { page } = pamis
    await pamis.goto('/horizons', 'Horizontes')
    await pamis.failIpc('stats:period')
    try {
      await pamis.goto('/dashboard', 'Dashboard')
      await expect(page.getByText('Esta área falhou: No período')).toBeVisible()
      await expect(page.getByRole('button', { name: /^Inbox: \d+ tarefas?, / })).toBeVisible()
    } finally {
      await pamis.restoreIpc('stats:period')
    }
    await page.getByRole('button', { name: 'Tentar de novo' }).click()
    await expect(page.locator('.ct-hero-figure')).toHaveText('2h 30min')
  })

  test('agora: tarefas abertas por status e saúde do sistema abrem a lista filtrada', async () => {
    const { page } = pamis
    await pamis.goto('/dashboard', 'Dashboard')

    await expect(page.getByRole('button', { name: 'Inbox: 2 tarefas, 40%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Próximas: 1 tarefa, 20%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Executando: 0 tarefas, 0%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Aguardando: 1 tarefa, 20%' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Someday: 1 tarefa, 20%' })).toBeVisible()

    await createTask(pamis, 'Ideia que chegou agora', { status: 'inbox' })
    await expect(page.getByRole('button', { name: 'Inbox: 3 tarefas, 50%' })).toBeVisible()

    await page.getByRole('button', { name: /^Inbox para processar: 3\b/ }).click()
    await expect(page).toHaveURL(/#\/\?status=inbox$/)
    await pamis.goto('/dashboard', 'Dashboard')
    await page.getByRole('button', { name: 'Aguardando: 1 tarefa, 17%' }).click()
    await expect(page).toHaveURL(/#\/\?status=aguardando$/)
  })
})
