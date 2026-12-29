import { expect, test, type Locator, type Page } from '@playwright/test'
import { setupPamis, until, type Pamis } from './app'

type CaptureApi = { api: { openQuickCapture: () => Promise<void> } }

const FIELD = 'O que precisa ser feito?'
const DRAFT_KEY = 'pamis:quickCaptureDraft'

const captureOpen = (pamis: Pamis): Promise<boolean> =>
  pamis.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some((w) => w.webContents.getURL().includes('#/quick-capture'))
  )

async function openCapture(pamis: Pamis): Promise<Page> {
  await pamis.page.evaluate(() => (window as unknown as CaptureApi).api.openQuickCapture())
  const page = await until('a janela da captura rápida', async () =>
    pamis.app.windows().find((p) => p.url().includes('#/quick-capture') && !p.isClosed())
  )
  await expect(page.getByRole('textbox', { name: FIELD })).toBeFocused()
  return page
}

async function loseFocus(pamis: Pamis): Promise<void> {
  await pamis.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('#/quick-capture'))
      ?.emit('blur')
  })
  await until('a captura fechada', async () => !(await captureOpen(pamis)))
}

const draftNotice = (page: Page): Locator =>
  page.getByRole('status').filter({ hasText: 'Rascunho guardado' })

async function caretAtEnd(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page
        .getByRole('textbox', { name: FIELD })
        .evaluate(
          (el: HTMLInputElement) =>
            el.selectionStart === el.value.length && el.selectionEnd === el.value.length
        )
    )
    .toBe(true)
}

const footerHeight = async (page: Page): Promise<number | undefined> =>
  (await page.getByRole('button', { name: 'Capturar' }).locator('..').boundingBox())?.height

test.describe('captura rápida: rascunho', () => {
  const pamis = setupPamis()

  test.afterEach(async () => {
    if (await captureOpen(pamis)) await loseFocus(pamis)
    await pamis.page.evaluate((key) => window.localStorage.removeItem(key), DRAFT_KEY)
  })

  test('perder o foco guarda o texto; reabrir traz de volta com o cursor no fim e o aviso no lugar das teclas, sem mudar a altura', async () => {
    let page = await openCapture(pamis)
    const empty = await footerHeight(page)
    await expect(page.getByText('captura · ')).toBeVisible()
    await page.getByRole('textbox', { name: FIELD }).fill('Revisar o contrato do aluguel')
    await expect(draftNotice(page)).toHaveCount(0)
    await loseFocus(pamis)

    page = await openCapture(pamis)
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue(
      'Revisar o contrato do aluguel'
    )
    await caretAtEnd(page)
    await expect(draftNotice(page)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Descartar' })).toBeVisible()
    await expect(page.getByText('captura · ')).toHaveCount(0)
    expect(await footerHeight(page)).toBe(empty)
  })

  test('Esc fecha e guarda o rascunho', async () => {
    let page = await openCapture(pamis)
    await page.getByRole('textbox', { name: FIELD }).fill('Ligar para o contador')
    const closed = page.waitForEvent('close')
    // A janela fecha no keydown e o keyup do press não tem mais para onde ir.
    await page.keyboard.down('Escape').catch(() => undefined)
    await closed
    await until('a captura fechada', async () => !(await captureOpen(pamis)))

    page = await openCapture(pamis)
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue('Ligar para o contador')
    await expect(draftNotice(page)).toBeVisible()
  })

  test('o rascunho sobrevive ao app fechar e abrir de novo', async () => {
    const page = await openCapture(pamis)
    await page.getByRole('textbox', { name: FIELD }).fill('Mandar o orçamento para a gráfica')
    await pamis.restart()

    const again = await openCapture(pamis)
    await expect(again.getByRole('textbox', { name: FIELD })).toHaveValue(
      'Mandar o orçamento para a gráfica'
    )
    await expect(draftNotice(again)).toBeVisible()
  })

  test('Descartar limpa o campo e apaga o rascunho', async () => {
    let page = await openCapture(pamis)
    await page.getByRole('textbox', { name: FIELD }).fill('Ideia solta')
    await loseFocus(pamis)

    page = await openCapture(pamis)
    await page.getByRole('button', { name: 'Descartar' }).click()
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue('')
    await expect(page.getByRole('textbox', { name: FIELD })).toBeFocused()
    await expect(draftNotice(page)).toHaveCount(0)
    await expect(page.getByText('captura · ')).toBeVisible()
    await page.getByRole('textbox', { name: FIELD }).fill('Outra coisa')
    await expect(draftNotice(page)).toHaveCount(0)
    await page.getByRole('textbox', { name: FIELD }).fill('')
    await loseFocus(pamis)

    page = await openCapture(pamis)
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue('')
    await expect(draftNotice(page)).toHaveCount(0)
  })

  test('Capturar cria a tarefa e apaga o rascunho', async () => {
    let page = await openCapture(pamis)
    await page.getByRole('textbox', { name: FIELD }).fill('Comprar cartucho de tinta')
    await loseFocus(pamis)

    page = await openCapture(pamis)
    await page.keyboard.press('Enter')
    await expect(page.getByText('Capturado no Inbox')).toBeVisible()
    await until('a captura fechada', async () => !(await captureOpen(pamis)))
    expect(pamis.sql("SELECT status FROM tasks WHERE name = 'Comprar cartucho de tinta'")).toEqual([
      { status: 'inbox' }
    ])

    page = await openCapture(pamis)
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue('')
    await expect(draftNotice(page)).toHaveCount(0)
  })

  test('campo vazio ou só com espaços não guarda rascunho', async () => {
    let page = await openCapture(pamis)
    await page.getByRole('textbox', { name: FIELD }).fill('   ')
    expect(await page.evaluate((key) => window.localStorage.getItem(key), DRAFT_KEY)).toBeNull()
    await loseFocus(pamis)

    page = await openCapture(pamis)
    await expect(page.getByRole('textbox', { name: FIELD })).toHaveValue('')
    await expect(draftNotice(page)).toHaveCount(0)
  })
})
