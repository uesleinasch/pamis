import { expect, test } from '@playwright/test'
import { setupPamis, until, type Json } from './app'
import { createTask } from './mcp-extra'

const pamis = setupPamis()

const today = (): string => {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const workflowPrefs = (): Json => {
  const [row] = pamis.sql("SELECT value FROM app_prefs WHERE key = 'workflow'")
  return row ? JSON.parse(row.value) : {}
}

const openSection = async (label: string): Promise<void> => {
  await pamis.goto('/settings', 'Configurações')
  await pamis.page.getByRole('main').getByRole('menuitem', { name: label, exact: true }).click()
  await expect(pamis.page.getByRole('heading', { name: label, exact: true })).toBeVisible()
}

test('jornada e início da semana mudam a carga e a semana de Hoje e continuam depois de reabrir', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Escrever o relatório anual', { status: 'proximas' })
  await pamis.mcp('plan_day', {
    schedule: [{ task_id: id, date: today() }],
    create_blocks: [{ task_id: id, date: today(), start_time: '09:00', end_time: '12:00' }]
  })
  await pamis.goto('/today', 'Hoje')
  await expect(page.getByLabel('Carga planejada: 3h de 8h', { exact: true })).toBeVisible()
  await expect(page.getByLabel(/^Seg: /)).toBeVisible()

  await openSection('Fluxo de trabalho')
  const jornada = page.getByRole('spinbutton', { name: 'Jornada diária' })
  await jornada.fill('2')
  await jornada.press('Enter')
  await until('a jornada gravada', async () => workflowPrefs().workdayHours === 2)
  await page.getByRole('radiogroup', { name: 'Semana começa em' }).getByText('Domingo').click()
  await until('a semana gravada', async () => workflowPrefs().weekStart === 'sunday')

  await pamis.goto('/today', 'Hoje')
  await expect(
    page.getByLabel('Carga planejada: 3h de 2h, passa da jornada', { exact: true })
  ).toBeVisible()
  const first = await page
    .getByRole('progressbar', { name: /planejadas$/ })
    .first()
    .getAttribute('aria-label')
  expect(first).toMatch(/^Dom: /)

  await pamis.restart()
  await openSection('Fluxo de trabalho')
  await expect(pamis.page.getByRole('spinbutton', { name: 'Jornada diária' })).toHaveValue('2.0')
})

test('desligar a aba Arquivos tira a aba do detalhe da tarefa; religar devolve', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Organizar o repositório', { status: 'proximas' })
  await openSection('Arquivos')
  const toggle = pamis.page.getByRole('switch', { name: 'Mostrar a aba Arquivos nas tarefas' })
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(pamis.page.getByText('A aba Arquivos saiu das tarefas.')).toBeVisible()
  await expect(
    page.getByText('A aba Arquivos não aparece. A aba Git continua na tarefa.')
  ).toBeVisible()
  expect(workflowPrefs().showFilesTab).toBe(false)

  await pamis.goto(`/task/${id}`, 'Tarefa')
  await expect(page.getByRole('tab', { name: /^Git/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: /^Arquivos/ })).toHaveCount(0)

  await openSection('Arquivos')
  await toggle.click()
  await expect(page.getByText('A aba Arquivos voltou às tarefas.')).toBeVisible()
  await pamis.goto(`/task/${id}`, 'Tarefa')
  await expect(page.getByRole('tab', { name: /^Arquivos/ })).toBeVisible()
})

test('Feed: desligar uma origem grava a preferência e o atalho leva aos avisos de prazo', async () => {
  const { page } = pamis
  await openSection('Feed')
  const prazo = page.getByRole('switch', { name: 'Notificação do sistema: Prazo' })
  await expect(prazo).toBeChecked()
  await prazo.click()
  await until('a origem desligada', async () => workflowPrefs().feedSystemNotices?.prazo === false)
  expect(workflowPrefs().feedSystemNotices.workflow).toBe(true)

  await page.getByRole('button', { name: 'Abrir Fluxo de trabalho' }).click()
  await expect(page.getByRole('heading', { name: 'Fluxo de trabalho', exact: true })).toBeVisible()
  await page.getByRole('switch', { name: 'Aviso de prazo: Na véspera' }).click()
  await until('o aviso de véspera desligado', async () => workflowPrefs().dueNotices?.eve === false)
})

test('tema escuro vale para o sistema e volta depois de reabrir; a busca filtra as seções', async () => {
  const { page } = pamis
  await openSection('Aparência')
  const theme = page.getByRole('group', { name: 'Tema' })
  await theme.getByRole('button', { name: 'Escuro' }).click()
  await expect(theme.getByRole('button', { name: 'Escuro' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  const source = (): Promise<string> =>
    pamis.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)
  await until('o tema do sistema', async () => (await source()) === 'dark')

  await pamis.restart()
  await until('o tema escuro depois de reabrir', async () => (await source()) === 'dark')
  await openSection('Aparência')
  await expect(
    pamis.page.getByRole('group', { name: 'Tema' }).getByRole('button', { name: 'Escuro' })
  ).toHaveAttribute('aria-pressed', 'true')
  await pamis.page
    .getByRole('group', { name: 'Tema' })
    .getByRole('button', { name: 'Seguir o sistema' })
    .click()
  await until('o tema do sistema de volta', async () => (await source()) === 'system')

  await pamis.page.getByRole('textbox', { name: 'Buscar configuração' }).fill('worklog')
  await expect(pamis.page.getByRole('menuitem', { name: /^Jira/ })).toBeVisible()
  await expect(pamis.page.getByRole('menuitem', { name: 'Aparência', exact: true })).toBeHidden()
})
