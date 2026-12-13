import { expect, test } from '@playwright/test'
import { setupPamis, until } from './app'
import { confirmed, createTask } from './mcp-extra'

const pamis = setupPamis()

const today = (): string => {
  const d = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const planNames = (): Promise<string[]> =>
  pamis.page.locator('.ant-card').first().locator('a[href^="#/task/"]').allInnerTexts()

test('sem nada agendado, o plano diz o que fazer e leva à lista de tarefas', async () => {
  const { page } = pamis
  await pamis.goto('/today', 'Hoje')
  await expect(page.getByText('Nada planejado para hoje.')).toBeVisible()
  await expect(page.getByLabel('Carga planejada: 0h de 8h', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Ir para Tarefas' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Tarefas' })).toBeVisible()
})

test('o plano ordena pelo horário e depois pela ordem do dia; a carga soma os blocos de hoje', async () => {
  const { page } = pamis
  const ligar = await createTask(pamis, 'Ligar para o banco', { status: 'proximas' })
  const almoco = await createTask(pamis, 'Almoço com o cliente', { status: 'proximas' })
  const daily = await createTask(pamis, 'Daily do time', { status: 'proximas' })
  const emails = await createTask(pamis, 'Responder os e-mails', { status: 'proximas' })
  await pamis.goto('/today', 'Hoje')

  await confirmed(pamis, 'plan_day', {
    schedule: [
      { task_id: ligar, date: today(), order: 1 },
      { task_id: almoco, date: today(), start_time: '12:00', end_time: '13:30' },
      { task_id: daily, date: today(), start_time: '09:00', end_time: '09:15' },
      { task_id: emails, date: today(), order: 0 }
    ],
    create_blocks: [
      { task_id: emails, date: today(), start_time: '10:00', end_time: '11:00' },
      { task_id: ligar, date: today(), start_time: '14:00', end_time: '14:30' }
    ]
  })

  await until(
    'a ordem do plano',
    async () =>
      JSON.stringify(await planNames()) ===
      JSON.stringify([
        'Daily do time',
        'Almoço com o cliente',
        'Responder os e-mails',
        'Ligar para o banco'
      ])
  )
  await expect(page.getByText('12:00–13:30')).toBeVisible()
  await expect(page.getByLabel('Carga planejada: 1,5h de 8h', { exact: true })).toBeVisible()

  const weekday = await page
    .getByRole('progressbar', { name: /: 1,5h planejadas$/ })
    .getAttribute('aria-label')
  expect(weekday).toMatch(/^\S+: 1,5h planejadas$/)

  await page.getByRole('link', { name: 'Almoço com o cliente' }).click()
  await expect(page).toHaveURL(new RegExp(`#/task/${almoco}$`))
})
