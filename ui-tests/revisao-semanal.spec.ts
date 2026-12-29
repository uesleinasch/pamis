import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis, type Pamis } from './app'
import { createTask } from './mcp-extra'
import { addSession, createStructure, daysAgo } from './sessoes'

const row = (page: Page, name: string): Locator =>
  page.locator('.ct-rvrow').filter({ hasText: name })

const act = (page: Page, name: string, action: string): Promise<void> =>
  row(page, name).getByRole('button', { name: action, exact: true }).click()

async function nextStep(page: Page, n: number): Promise<void> {
  await page.getByRole('button', { name: 'Concluir passo' }).click()
  await expect(page.getByText(new RegExp(`passo ${n} de 10$`))).toBeVisible()
}

function stale(pamis: Pamis, id: number, days: number): void {
  pamis.sql(
    "UPDATE tasks SET status_changed_at = datetime('now', ?) WHERE id = ?",
    `-${days} days`,
    id
  )
}

const statusOf = (pamis: Pamis, name: string): string | undefined =>
  pamis.sql('SELECT status FROM tasks WHERE name = ?', name)[0]?.status

test.describe('revisão semanal', () => {
  const pamis = setupPamis()

  test.beforeAll(async () => {
    stale(pamis, await createTask(pamis, 'Ligar para o contador', { status: 'inbox' }), 5)
    stale(pamis, await createTask(pamis, 'Comprar cabo HDMI', { status: 'inbox' }), 2)
    stale(pamis, await createTask(pamis, 'Revisar contrato', { status: 'proximas' }), 20)
    const bulb = await createTask(pamis, 'Trocar lâmpada', { status: 'proximas' })
    await addSession(pamis, bulb, daysAgo(1, 8), 45)
    const due = new Date()
    due.setDate(due.getDate() + 3)
    const dueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`
    await createTask(pamis, 'Entregar IR', { status: 'proximas', due_date: dueDate })

    await createStructure(pamis, 'project', 'Reforma')
    const quote = await createTask(pamis, 'Orçamento da obra', {
      status: 'aguardando',
      waiting_for: 'Carlos',
      project: 'Reforma'
    })
    stale(pamis, quote, 10)
    stale(pamis, await createTask(pamis, 'Resposta do RH', { status: 'aguardando' }), 1)

    await createStructure(pamis, 'project', 'Viagem ao Japão', { status: 'someday' })
    await createTask(pamis, 'Aprender violão', { status: 'someday' })
  })

  test('[UI-701] os dez passos listam, movem e contam o que o usuário resolve; com tudo feito ou pulado, concluir não pergunta', async () => {
    test.setTimeout(180_000)
    const { page } = pamis
    await pamis.goto('/review', 'Revisão semanal')

    await expect(page.getByText('Nenhuma revisão ainda')).toBeVisible()
    await expect(page.getByRole('button', { name: /^Inbox para processar: 2\b/ })).toBeVisible()
    await page.getByRole('button', { name: 'Começar revisão' }).click()
    await expect(page.getByText(/passo 1 de 10$/)).toBeVisible()

    await test.step('coletar cria no Inbox; pausar e retomar volta ao mesmo passo', async () => {
      const capture = page.getByLabel('Anotar no Inbox')
      await capture.fill('Marcar dentista')
      await capture.press('Enter')
      await expect(page.getByText('No Inbox nesta revisão · 1')).toBeVisible()
      await expect.poll(() => statusOf(pamis, 'Marcar dentista')).toBe('inbox')
      await nextStep(page, 2)

      await page.getByRole('button', { name: 'Pausar' }).click()
      await expect(
        page.getByText('1 de 10 passos · próximo: processar o inbox', { exact: false })
      ).toBeVisible()
      await expect(page.getByRole('button', { name: 'Começar revisão' })).toHaveCount(0)
      await page.getByRole('button', { name: 'Retomar' }).click()
      await expect(page.getByText(/passo 2 de 10$/)).toBeVisible()
    })

    const side = page.locator('.ant-card', { hasText: 'Sistema nesta revisão' })

    await test.step('processar o Inbox do mais antigo ao mais novo até o Inbox zero', async () => {
      await expect(page.getByText('3 itens · comece pelo mais antigo')).toBeVisible()
      await expect(page.locator('.ct-rvrow a')).toHaveText([
        'Ligar para o contador',
        'Comprar cabo HDMI',
        'Marcar dentista'
      ])
      await expect(side.getByRole('img', { name: 'Em dia' })).toHaveCount(0)

      await act(page, 'Ligar para o contador', 'Próxima')
      await expect(row(page, 'Ligar para o contador')).toHaveCount(0)
      await act(page, 'Comprar cabo HDMI', 'Feito (< 2 min)')
      await expect(row(page, 'Comprar cabo HDMI')).toHaveCount(0)
      await act(page, 'Marcar dentista', 'Excluir')
      const confirm = page.getByRole('dialog', { name: 'Excluir "Marcar dentista"?' })
      await confirm.getByRole('button', { name: 'Excluir' }).click()

      await expect(page.getByText('Inbox zero', { exact: true })).toBeVisible()
      await expect(side.getByRole('img', { name: 'Em dia' })).toHaveCount(1)
      expect(statusOf(pamis, 'Ligar para o contador')).toBe('proximas')
      expect(statusOf(pamis, 'Comprar cabo HDMI')).toBe('finalizada')
      expect(statusOf(pamis, 'Marcar dentista')).toBeUndefined()
      await nextStep(page, 3)
    })

    await test.step('esvaziar a cabeça pulado; próximas da mais parada para a menos', async () => {
      await page.getByRole('button', { name: 'Pular' }).click()
      await expect(page.getByText(/passo 4 de 10$/)).toBeVisible()

      await expect(page.locator('.ct-rvrow a').first()).toHaveText('Revisar contrato')
      await expect(row(page, 'Revisar contrato')).toContainText('parada há 20 dias')
      await act(page, 'Revisar contrato', 'Someday')
      await expect(row(page, 'Revisar contrato')).toHaveCount(0)
      await act(page, 'Trocar lâmpada', 'Concluir')
      await expect(row(page, 'Trocar lâmpada')).toHaveCount(0)
      await expect(side.getByRole('img', { name: 'Em dia' })).toHaveCount(2)
      expect(statusOf(pamis, 'Revisar contrato')).toBe('someday')
      expect(statusOf(pamis, 'Trocar lâmpada')).toBe('finalizada')
      await nextStep(page, 5)
    })

    await test.step('semana que passou e próximas duas semanas', async () => {
      const session = page
        .locator('.ct-rvday')
        .filter({ has: page.getByRole('img', { name: 'sessão' }) })
      await expect(session).toContainText('Trocar lâmpada')
      await expect(session).toContainText('45 min')
      const done = page.locator('.ct-rvday', { has: page.getByRole('img', { name: 'concluída' }) })
      await expect(done).toContainText('Comprar cabo HDMI')
      await expect(done).toContainText('Trocar lâmpada')
      await nextStep(page, 6)

      await expect(page.getByRole('link', { name: 'Entregar IR' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Ligar para o contador' })).toHaveCount(0)
      await nextStep(page, 7)
    })

    await test.step('aguardando: cobrar cria a ação no Inbox e recebi volta a Próximas', async () => {
      await expect(page.locator('.ct-rvrow a')).toHaveText(['Orçamento da obra', 'Resposta do RH'])
      await expect(row(page, 'Orçamento da obra')).toContainText('Carlos')
      await expect(row(page, 'Orçamento da obra')).toContainText('parada há 10 dias')
      await expect(row(page, 'Resposta do RH')).toContainText('sem responsável')

      await act(page, 'Orçamento da obra', 'Cobrar')
      await expect(page.getByText('Ação "Cobrar" criada no Inbox')).toBeVisible()
      await act(page, 'Resposta do RH', 'Recebi')
      await expect(row(page, 'Resposta do RH')).toHaveCount(0)
      expect(statusOf(pamis, 'Cobrar Carlos: Orçamento da obra')).toBe('inbox')
      expect(statusOf(pamis, 'Resposta do RH')).toBe('proximas')
      await nextStep(page, 8)
    })

    await test.step('projetos: definir a próxima ação do projeto que não tem', async () => {
      await expect(row(page, 'Reforma')).toContainText('Sem próxima ação')
      await page.getByRole('combobox', { name: 'Próxima ação de Reforma' }).click()
      await page.locator('.ant-select-item-option', { hasText: 'Orçamento da obra' }).click()
      await expect(row(page, 'Reforma')).not.toContainText('Sem próxima ação')
      await expect(row(page, 'Reforma')).toContainText('Orçamento da obra')
      const [project] = pamis.sql(
        "SELECT t.name FROM projects p JOIN tasks t ON t.id = p.next_task_id WHERE p.name = 'Reforma'"
      )
      expect(project.name).toBe('Orçamento da obra')
      await nextStep(page, 9)
    })

    await test.step('someday: ativar projeto e excluir tarefa', async () => {
      await expect(row(page, 'Viagem ao Japão')).toContainText('projeto')
      await expect(row(page, 'Revisar contrato')).toBeVisible()
      await act(page, 'Viagem ao Japão', 'Ativar')
      await expect(row(page, 'Viagem ao Japão')).toHaveCount(0)
      await act(page, 'Aprender violão', 'Excluir')
      await page
        .getByRole('dialog', { name: 'Excluir "Aprender violão"?' })
        .getByRole('button', { name: 'Excluir' })
        .click()
      await expect(row(page, 'Aprender violão')).toHaveCount(0)
      const [trip] = pamis.sql("SELECT status FROM projects WHERE name = 'Viagem ao Japão'")
      expect(trip.status).toBe('active')
      await nextStep(page, 10)
    })

    await test.step('pensar adiante: uma ideia por linha vai ao Inbox', async () => {
      const send = page.getByRole('button', { name: 'Mandar para o Inbox' })
      await expect(send).toBeDisabled()
      await page.getByLabel('Ideias').fill('Curso de liderança\n\n  Escrever um livro  ')
      await send.click()
      await expect(page.getByText('2 ideias foram para o Inbox')).toBeVisible()
      await expect(page.getByLabel('Ideias')).toHaveValue('')
      expect(statusOf(pamis, 'Escrever um livro')).toBe('inbox')
    })

    await test.step('fechar: o resumo conta o que foi feito e a revisão vai ao histórico', async () => {
      await page.getByRole('button', { name: 'Concluir passo' }).click()
      await expect(page.getByText('Fechar a revisão', { exact: true }).last()).toBeVisible()
      const figure = (label: string): Locator =>
        page.getByText(label, { exact: true }).locator('..')
      // Inbox no começo → agora: as duas ideias e a cobrança entraram, as três antigas saíram.
      await expect(page.getByText('2 → 3', { exact: true })).toBeVisible()
      await expect(figure('Coletados')).toHaveText('4Coletados')
      await expect(figure('Itens processados')).toHaveText('3Itens processados')
      await expect(figure('Projetos com próxima ação nova')).toHaveText(
        '1Projetos com próxima ação nova'
      )
      await expect(figure('Cobranças criadas')).toHaveText('1Cobranças criadas')
      await expect(figure('Tarefas tiradas das listas')).toHaveText('2Tarefas tiradas das listas')
      // O aviso lembra o passo pulado; como nada ficou pendente (10/10), concluir não confirma.
      await expect(page.getByText('1 passo sem marcar: esvaziar a cabeça.')).toBeVisible()
      await page.getByRole('button', { name: 'Concluir revisão' }).click()
      await expect(page.getByRole('dialog', { name: /sem marcar\?$/ })).toHaveCount(0)

      await expect(page.getByText('Em dia: a última foi hoje')).toBeVisible()
      const { reviews } = await pamis.mcp('weekly_review', { action: 'list' })
      expect(reviews).toHaveLength(1)
      expect(reviews[0].steps).toMatchObject({ mind: 'skipped', creative: 'done' })

      await page.getByRole('row', { name: /^Abrir revisão de / }).click()
      const drawer = page.getByRole('dialog', { name: /^Revisão de / })
      await expect(drawer).toContainText('Esvaziar a cabeça · pulado')
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()
    })
  })

  test('descartar a revisão em andamento apaga só a revisão', async () => {
    const { page } = pamis
    await pamis.goto('/review', 'Revisão semanal')
    await page.getByRole('button', { name: 'Começar revisão' }).click()
    const capture = page.getByLabel('Anotar no Inbox')
    await capture.fill('Pagar boleto')
    await capture.press('Enter')
    await expect(page.getByText('No Inbox nesta revisão · 1')).toBeVisible()
    await page.getByRole('button', { name: 'Pausar' }).click()

    await page.getByRole('button', { name: 'Descartar' }).click()
    await page
      .getByRole('dialog', { name: 'Descartar a revisão em andamento?' })
      .getByRole('button', { name: 'Descartar' })
      .click()
    await expect(page.getByRole('button', { name: 'Começar revisão' })).toBeVisible()
    expect((await pamis.mcp('weekly_review', { action: 'status' })).open).toBeNull()
    expect(statusOf(pamis, 'Pagar boleto')).toBe('inbox')
    const { reviews } = await pamis.mcp('weekly_review', { action: 'list' })
    expect(reviews).toHaveLength(1)
  })

  test('concluir com passos pendentes confirma e grava os pendentes como pulados', async () => {
    const { page } = pamis
    await pamis.goto('/review', 'Revisão semanal')
    await page.getByRole('button', { name: 'Começar revisão' }).click()
    await expect(page.getByText(/passo 1 de 10$/)).toBeVisible()
    await page.getByRole('button', { name: 'Concluir passo' }).click()
    await expect(page.getByText(/passo 2 de 10$/)).toBeVisible()
    await page.getByRole('button', { name: 'Pular' }).click()
    await expect(page.getByText(/passo 3 de 10$/)).toBeVisible()

    await page.getByRole('button', { name: 'Fechar a revisão' }).click()
    await expect(
      page.getByText(
        '9 passos sem marcar: processar o inbox, esvaziar a cabeça, revisar próximas ações, olhar a semana que passou, olhar as próximas duas semanas, revisar aguardando, revisar projetos, revisar someday, pensar adiante.'
      )
    ).toBeVisible()
    await page.getByRole('button', { name: 'Concluir revisão' }).click()
    const confirm = page.getByRole('dialog', { name: 'Concluir com 8 passos sem marcar?' })
    await expect(confirm).toContainText('Eles ficam registrados como pulados.')
    await confirm.getByRole('button', { name: 'Concluir assim' }).click()
    await expect(page.getByRole('button', { name: 'Começar revisão' })).toBeVisible()

    const { reviews } = await pamis.mcp('weekly_review', { action: 'list' })
    expect(reviews).toHaveLength(2)
    const steps = reviews.find(
      (r: { steps: Record<string, string> }) =>
        r.steps.inbox === 'skipped' && r.steps.collect === 'done'
    )?.steps
    expect(steps).toMatchObject({
      collect: 'done',
      inbox: 'skipped',
      mind: 'skipped',
      creative: 'skipped'
    })
    await expect(page.getByText('2 revisões')).toBeVisible()
  })
})
