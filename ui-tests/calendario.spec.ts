import { expect, test } from '@playwright/test'
import { choose, setupPamis, until } from './app'
import { createTask } from './mcp-extra'

const WEEK = '/calendar?visao=semana&semana=2031-03-12'

const pamis = setupPamis()

const blocksOf = (taskId: number): { date: string; start_time: string; end_time: string }[] =>
  pamis.sql(
    'SELECT date, start_time, end_time FROM time_blocks WHERE task_id = ? ORDER BY id',
    taskId
  ) as never

test('Novo bloco grava o bloco e ele aparece na Agenda da semana', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Preparar a apresentação do trimestre', {
    status: 'proximas'
  })
  await pamis.goto('/calendar?visao=agenda&semana=2031-03-10', 'Calendário')
  await expect(page.getByText('Nada nas próximas duas semanas.')).toBeVisible()

  await page.getByRole('button', { name: 'Novo bloco' }).click()
  const modal = page.getByRole('dialog', { name: 'Novo bloco de tempo' })
  await expect(modal.getByRole('button', { name: 'Reservar' })).toBeDisabled()
  await choose(
    page,
    modal.getByRole('combobox', { name: 'Tarefa' }),
    'Preparar a apresentação do trimestre'
  )
  await modal.getByRole('button', { name: 'Reservar' }).click()

  await expect(page.getByText('Bloco reservado')).toBeVisible()
  await expect(modal).toBeHidden()
  expect(blocksOf(id)).toEqual([{ date: '2031-03-10', start_time: '09:00', end_time: '10:00' }])
  await expect(
    page.getByRole('button', {
      name: '09:00 a 10:00, Preparar a apresentação do trimestre, bloco de tempo'
    })
  ).toBeVisible()
})

test('A agendar lista a próxima ação sem bloco; o + reserva 1h às 09:00 e ela sai da lista', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Revisar o orçamento da obra', { status: 'proximas' })
  await createTask(pamis, 'Ideia para depois', { status: 'someday' })
  await pamis.goto(WEEK, 'Calendário')

  const filter = page.getByRole('textbox', { name: 'Filtrar tarefas a agendar' })
  await filter.fill('orçamento')
  await expect(page.getByText('Revisar o orçamento da obra')).toBeVisible()
  await expect(page.getByText('Ideia para depois')).toBeHidden()

  await page
    .getByRole('button', { name: 'Reservar tempo para Revisar o orçamento da obra' })
    .click()
  await page.getByRole('menuitem', { name: /12\/03/ }).click()
  await expect(page.getByText('Bloco de 1h para Revisar o orçamento da obra')).toBeVisible()
  expect(blocksOf(id)).toEqual([{ date: '2031-03-12', start_time: '09:00', end_time: '10:00' }])

  await expect(page.getByText('Nenhuma tarefa com esse filtro.')).toBeVisible()
  await expect(page.getByText(/já com bloco nestes dias/)).toBeVisible()
  await expect(
    page.getByRole('button', {
      name: 'Revisar o orçamento da obra, 09:00 a 10:00, bloco de tempo'
    })
  ).toBeVisible()
})

test('arrastar o bloco na grade move o horário; Delete exclui e Desfazer recria', async () => {
  const { page } = pamis
  const id = await createTask(pamis, 'Escrever o capítulo 3', { status: 'proximas' })
  await pamis.mcp('plan_day', {
    create_blocks: [{ task_id: id, date: '2031-03-12', start_time: '14:00', end_time: '15:00' }]
  })
  await pamis.goto(WEEK, 'Calendário')

  const block = page.getByRole('button', {
    name: 'Escrever o capítulo 3, 14:00 a 15:00, bloco de tempo'
  })
  await block.scrollIntoViewIfNeeded()
  const box = await block.boundingBox()
  if (!box) throw new Error('bloco sem caixa')
  const x = box.x + box.width / 2
  const y = box.y + 8
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + box.height / 2, { steps: 4 })
  await page.mouse.move(x, y + box.height, { steps: 4 })
  await page.mouse.up()

  await expect(page.getByText(/Movido para .*15:00/)).toBeVisible()
  expect(blocksOf(id)).toEqual([{ date: '2031-03-12', start_time: '15:00', end_time: '16:00' }])
  const moved = page.getByRole('button', {
    name: 'Escrever o capítulo 3, 15:00 a 16:00, bloco de tempo'
  })
  await expect(moved).toBeVisible()

  await moved.focus()
  await page.keyboard.press('Delete')
  await expect(page.getByText('Bloco excluído')).toBeVisible()
  expect(blocksOf(id)).toEqual([])
  await page
    .locator('.ant-message-notice')
    .filter({ hasText: 'Bloco excluído' })
    .getByRole('button', { name: 'Desfazer' })
    .click()
  await until('o bloco recriado', async () => blocksOf(id).length === 1)
  expect(blocksOf(id)).toEqual([{ date: '2031-03-12', start_time: '15:00', end_time: '16:00' }])
  await expect(moved).toBeVisible()
})

test('Mês mostra agendada e prazo no dia; o número do dia abre a visão Dia', async () => {
  const { page } = pamis
  await createTask(pamis, 'Renovar o seguro do carro', {
    status: 'proximas',
    scheduled_date: '2031-03-18'
  })
  await createTask(pamis, 'Entregar a declaração do IR', {
    status: 'proximas',
    due_date: '2031-03-20'
  })
  await pamis.goto('/calendar?visao=mes&semana=2031-03-12', 'Calendário')
  const month = page.getByRole('group', { name: /março de 2031/ })
  const seguro = page.getByRole('button', { name: 'Agendada: Renovar o seguro do carro' })
  const ir = page.getByRole('button', { name: 'Prazo: Entregar a declaração do IR' })
  await expect(
    month.getByRole('button', { name: 'Agendada: Renovar o seguro do carro' })
  ).toBeVisible()
  await expect(
    month.getByRole('button', { name: 'Prazo: Entregar a declaração do IR' })
  ).toBeVisible()

  await month.getByRole('button', { name: /Ver terça-feira, 18 de março/ }).click()
  await expect(
    page.getByRole('radiogroup', { name: 'Visão' }).getByRole('radio', { name: 'Dia', exact: true })
  ).toBeChecked()
  await expect(seguro).toBeVisible()
  await expect(ir).toBeHidden()
})
